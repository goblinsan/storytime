/**
 * The public site fetches a picture link only under the safe-fetch rules
 * (server/safeFetch.js): https on 443, public addresses only, checked at the
 * resolver the socket uses, redirects checked again.
 */
import { describe, expect, it } from 'vitest';
import { RefusedFetch, checkUrl, isPublicAddress, publicLookup, safeFetch } from '../safeFetch.js';

const answering = (addresses) => (_host, _options, callback) => callback(null, addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
const lookupOf = (addresses) => new Promise((resolve, reject) => {
  publicLookup(answering(addresses))('pictures.example', {}, (error, address) => (error ? reject(error) : resolve(address)));
});

describe('safe fetch', () => {
  it('knows the home network, loopback and the other reserved ranges from the internet', () => {
    for (const address of ['10.1.2.3', '192.168.0.10', '172.20.0.1', '127.0.0.1', '169.254.169.254', '100.64.1.1',
      '0.0.0.0', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.0.10', '::ffff:127.0.0.1', '64:ff9b::a00:1']) {
      expect(isPublicAddress(address), address).toBe(false);
    }
    for (const address of ['93.184.216.34', '1.1.1.1', '2606:4700:4700::1111', '::ffff:1.1.1.1']) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });

  it('refuses anything but https on the standard port, and addresses with credentials', () => {
    for (const raw of ['http://pictures.example/a.png', 'https://pictures.example:8443/a.png', 'ftp://pictures.example/a.png',
      'https://user:pass@pictures.example/a.png', 'file:///etc/passwd', 'not a url', 'https://127.0.0.1/a.png',
      'https://[::1]/a.png', 'https://10.0.0.5/a.png']) {
      expect(() => checkUrl(raw), raw).toThrow(RefusedFetch);
    }
    expect(checkUrl('https://pictures.example/a.png').hostname).toBe('pictures.example');
    expect(checkUrl('https://pictures.example:443/a.png').hostname).toBe('pictures.example');
  });

  it('hands the socket only a checked public address', async () => {
    await expect(lookupOf(['93.184.216.34'])).resolves.toBe('93.184.216.34');
    await expect(lookupOf(['192.168.0.20'])).rejects.toThrow(/not on the public internet/);
    // One public and one private answer is refused, not raced.
    await expect(lookupOf(['93.184.216.34', '10.0.0.1'])).rejects.toThrow(/not on the public internet/);
    await expect(lookupOf([])).rejects.toThrow(/no address/);
  });

  it('refuses a name that resolves to the home network before any connection is made', async () => {
    // The refusal comes from the resolver the socket itself uses, so there is
    // no connection to a checked name's second answer.
    const resolve = answering(['192.168.0.20']);
    await expect(safeFetch('https://looks-public.example/picture.png', { resolve, timeoutMs: 5_000 }))
      .rejects.toThrow(/not on the public internet/);
  });

  it('refuses the address forms before resolving anything', async () => {
    let resolved = false;
    const resolve = (host, options, callback) => { resolved = true; answering(['93.184.216.34'])(host, options, callback); };
    await expect(safeFetch('http://pictures.example/a.png', { resolve })).rejects.toThrow(/only https/);
    await expect(safeFetch('https://169.254.169.254/latest/meta-data', { resolve })).rejects.toThrow(/public internet/);
    expect(resolved).toBe(false);
  });
});
