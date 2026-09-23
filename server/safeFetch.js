import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';

/**
 * Fetching a picture somebody on the public site pointed at.
 *
 * The server fetches it, so without rules a link is a way to make the server
 * reach anything it can: the machines on the operator's home network, the
 * media store, the database's host. These are the rules (opening-contesora.md,
 * phase 2, "safe-fetch"):
 *
 * - https on port 443 only, and no user name or password in the address;
 * - every address the name resolves to must be public. The connection goes to
 *   the address that was checked (the check is the resolver the socket uses),
 *   so a name cannot answer one address to the check and another to the
 *   connection;
 * - redirects are followed by hand, at most three, each one checked again;
 * - a size cap, and a time limit on the whole fetch.
 *
 * The operator's own instance does not use this: it keeps pictures from the
 * image generators on its own network, which is exactly what this refuses.
 */

const BLOCKED = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) BLOCKED.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23],
  ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
]) BLOCKED.addSubnet(address, prefix, 'ipv6');

export class RefusedFetch extends Error {}

/** True when an address is one the public site may connect to. */
export function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !BLOCKED.check(address, 'ipv4');
  if (family !== 6) return false;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isPublicAddress(mapped[1]);
  if (/^::ffff:/i.test(address)) return false;
  return !BLOCKED.check(address, 'ipv6');
}

/** The address rules, before anything is resolved. */
export function checkUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new RefusedFetch('that is not a web address');
  }
  if (url.protocol !== 'https:') throw new RefusedFetch('only https addresses can be fetched');
  if (url.port && url.port !== '443') throw new RefusedFetch('only the standard https port can be fetched');
  if (url.username || url.password) throw new RefusedFetch('an address with a user name or password cannot be fetched');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && !isPublicAddress(host)) throw new RefusedFetch('that address is not on the public internet');
  return url;
}

/**
 * A resolver for the socket that only ever hands it a checked address. Every
 * address the name has must be public, so a name that mixes one public and one
 * private answer is refused rather than raced.
 */
export function publicLookup(resolve = dns.lookup) {
  return (hostname, options, callback) => {
    resolve(hostname, { ...options, all: true, verbatim: true }, (error, addresses) => {
      if (error) return callback(error);
      const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: net.isIP(addresses) }];
      if (!list.length) return callback(new RefusedFetch(`${hostname} has no address`));
      const blocked = list.find((a) => !isPublicAddress(a.address));
      if (blocked) return callback(new RefusedFetch(`${hostname} is not on the public internet`));
      if (options?.all) return callback(null, list);
      return callback(null, list[0].address, list[0].family);
    });
  };
}

function getOnce(url, { lookup, maxBytes, signal }) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { lookup, signal, headers: { accept: 'image/*', 'user-agent': 'Contesora/1.0 (+https://contesora.com)' }, agent: false }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        return resolve({ redirect: new URL(res.headers.location, url).toString() });
      }
      const declared = Number(res.headers['content-length'] ?? 0);
      if (declared > maxBytes) {
        res.destroy();
        return reject(new RefusedFetch('that picture is too large'));
      }
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          res.destroy();
          reject(new RefusedFetch('that picture is too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({
        status,
        contentType: String(res.headers['content-type'] ?? '').split(';')[0].trim(),
        bytes: Buffer.concat(chunks),
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

/**
 * Fetches a picture under the rules above. Resolves to
 * `{ status, contentType, bytes }`; throws RefusedFetch for anything the rules
 * refuse, and an ordinary error for a network failure.
 */
export async function safeFetch(raw, {
  maxBytes = 32 * 1024 * 1024, timeoutMs = 30_000, maxRedirects = 3, resolve = dns.lookup,
} = {}) {
  const lookup = publicLookup(resolve);
  const signal = AbortSignal.timeout(timeoutMs);
  let url = checkUrl(raw);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const answer = await getOnce(url, { lookup, maxBytes, signal });
    if (!answer.redirect) return answer;
    url = checkUrl(answer.redirect);
  }
  throw new RefusedFetch('that address redirects too many times');
}
