import { AwsClient } from 'aws4fetch';
import { env } from './env.js';

/**
 * Kept pictures in Cloudflare R2, beside the copy on the storage node.
 *
 * R2 speaks the S3 API. A picture's object key is `media/<name>`, where
 * `<name>` is the same content hash the media store uses, so one picture is one
 * object and the two copies can always be told apart only by where they are.
 *
 *   CONTESORA_R2_ACCOUNT_ID       the Cloudflare account the bucket is in
 *   CONTESORA_R2_BUCKET           the bucket
 *   CONTESORA_R2_ACCESS_KEY_ID    an R2 API token's access key, Object Read & Write on that bucket
 *   CONTESORA_R2_SECRET_ACCESS_KEY  and its secret
 *
 * All four or none: with none, nothing here runs and pictures live on the
 * storage node alone, as before. CONTESORA_R2_ENDPOINT overrides the account's
 * S3 endpoint: any S3-compatible storage (Amazon S3, Supabase Storage, a local
 * stand-in in tests), for which the account id is not needed, and
 * CONTESORA_R2_REGION names its region (R2 itself takes `auto`, the default).
 */

export function r2Config() {
  const accountId = env('R2_ACCOUNT_ID');
  const bucket = env('R2_BUCKET');
  const accessKeyId = env('R2_ACCESS_KEY_ID');
  const secretAccessKey = env('R2_SECRET_ACCESS_KEY');
  const given = env('R2_ENDPOINT');
  if ((!accountId && !given) || !bucket || !accessKeyId || !secretAccessKey) return null;
  const endpoint = (given ?? `https://${accountId}.r2.cloudflarestorage.com`).replace(/\/+$/, '');
  const region = env('R2_REGION') || 'auto';
  return { accountId: accountId ?? null, bucket, accessKeyId, secretAccessKey, endpoint, region };
}

export const r2Enabled = () => r2Config() !== null;

const clients = new Map();
function client(config) {
  const key = `${config.accessKeyId}:${config.endpoint}:${config.region ?? 'auto'}`;
  if (!clients.has(key)) {
    clients.set(key, new AwsClient({
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      service: 's3',
      region: config.region ?? 'auto',
    }));
  }
  return clients.get(key);
}

const objectUrl = (config, name) =>
  `${config.endpoint}/${encodeURIComponent(config.bucket)}/media/${encodeURIComponent(name)}`;

/** Whether R2 holds the picture. */
export async function r2Has(name, config = r2Config()) {
  const response = await client(config).fetch(objectUrl(config, name), { method: 'HEAD', signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`R2 answered ${response.status}`);
  return true;
}

/**
 * Puts a picture in R2, unless it is already there: named by its content, the
 * same name is always the same bytes, and a look is cheaper than a write.
 */
export async function r2Put(name, bytes, contentType, config = r2Config()) {
  if (await r2Has(name, config)) return { created: false };
  const response = await client(config).fetch(objectUrl(config, name), {
    method: 'PUT',
    body: bytes,
    headers: {
      'content-type': contentType,
      'cache-control': 'private, max-age=31536000, immutable',
    },
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`R2 refused the picture (${response.status})`);
  return { created: true };
}

/** A picture's bytes from R2, or null when R2 does not have it. */
export async function r2Get(name, config = r2Config()) {
  const response = await client(config).fetch(objectUrl(config, name), { signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`R2 answered ${response.status}`);
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get('content-type') ?? 'application/octet-stream',
  };
}

/** The raw response for a picture, for streaming it on without holding it. */
export function r2Stream(name, method = 'GET', config = r2Config()) {
  return client(config).fetch(objectUrl(config, name), { method, signal: AbortSignal.timeout(30_000) });
}

/**
 * A link that lets a browser read one picture straight from R2 for a while,
 * without any key. Signed here, after the membership check, so the link is
 * the permission.
 */
export async function r2SignedUrl(name, { seconds = 3600, config = r2Config() } = {}) {
  const url = new URL(objectUrl(config, name));
  url.searchParams.set('X-Amz-Expires', String(seconds));
  const signed = await client(config).sign(url.toString(), { method: 'GET', aws: { signQuery: true } });
  return signed.url;
}
