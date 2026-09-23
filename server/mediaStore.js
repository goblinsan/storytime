import { dimensionsOf } from './imageSize.js';
/**
 * Keeping a picture, rather than pointing at where it was made.
 *
 * A generated preview lives in ComfyUI's output folder. That is fine for
 * something nobody has chosen yet -- most previews are thrown away -- but the
 * moment one becomes a character's reference image it is canon, and canon
 * should not depend on a scratch directory on the machine that renders things.
 * ComfyUI's output folder gets cleared, and its filenames count from one and
 * start again when it is, so the URL that worked this morning can be a
 * different picture this afternoon.
 *
 * So keeping one copies the bytes onto the storage volume and records a URL
 * that serves them from there.
 *
 * WHERE THAT IS
 * CONTESORA_MEDIA_DIR, which is expected to be a mount of the large network
 * volume, never local disk on the machine running the app. It is deliberately
 * not CONTESORA_REFERENCE_DIR: that one is a read path with a default (the
 * repo's own import/ folder), and a write path must never have a default that
 * quietly puts project images inside a checkout.
 *
 * Or, and this is how it is deployed, CONTESORA_MEDIA_ORIGIN: the media store
 * on the storage node (homeops/contesora-media-store), an authenticated HTTP
 * service beside the volume, with CONTESORA_MEDIA_KEY. Nothing is mounted on
 * the machine running the app, so there is no mount that can silently be the
 * wrong disk; the store refuses writes itself when its volume is missing. The
 * origin wins when both are set.
 *
 * When neither is configured, keeping still works -- the asset simply keeps the
 * URL it came with, and says so. A missing volume must not throw away the
 * picture somebody just chose.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { env } from './env.js';
import { isPublic } from './profile.js';
import { safeFetch } from './safeFetch.js';

/**
 * A file that only exists on the storage volume itself.
 *
 * The container binds a host directory that is an NFS mount, and that mount is
 * `nofail`: if the storage node is down when the host boots, the directory is
 * still there and still writable -- it is simply the host's own disk with
 * nothing in it. A bind mount cannot tell you that. So the volume carries a
 * marker, and its absence means "this is not the storage volume", which is a
 * different thing from "there is no storage" and a much more dangerous one.
 *
 * Without this, an outage turns into project images quietly accumulating on the
 * machine that hosts the app, which is the one place they must never be.
 */
const MARKER = '.contesora-volume';

/** The media store's address, when pictures are kept through it. */
export const mediaOrigin = () => (env('MEDIA_ORIGIN') ?? '').trim().replace(/\/+$/, '') || null;
const mediaKey = () => (env('MEDIA_KEY') ?? '').trim();

/** Where kept media lands, or null when there is nowhere yet. No default. */
export const mediaDir = () => (env('MEDIA_DIR') ? path.resolve(env('MEDIA_DIR')) : null);

/**
 * The configured directory, if it is really the storage volume.
 *
 * Returns a reason rather than throwing, because every caller has something
 * better to do with one: the route says it, and the read path answers with it.
 */
export function checkedMediaDir() {
  const dir = mediaDir();
  if (!dir) {
    return {
      dir: null,
      why: 'No storage is configured (CONTESORA_MEDIA_DIR), so this still points at '
        + 'the machine that generated it.',
    };
  }
  if (!existsSync(path.join(dir, MARKER))) {
    return {
      dir: null,
      why: `The storage volume is not mounted: ${dir} carries no ${MARKER}. `
        + 'Nothing was written, because writing there would put the picture on this '
        + "machine's own disk.",
    };
  }
  return { dir, why: null };
}

/** The path kept media is served back from. */
export const MEDIA_ROUTE = '/media-files';

/**
 * A kept picture's bytes, read back for something built on the server: an
 * EPUB. From the media store when there is one, else from the directory.
 * Null when it is not a kept picture or cannot be read.
 */
export async function readKept(name) {
  if (!KEPT_NAME.test(name)) return null;
  if (mediaOrigin()) {
    try {
      const upstream = await fetch(`${mediaOrigin()}/files/${name}`, {
        headers: { 'x-api-key': mediaKey() }, redirect: 'error', signal: AbortSignal.timeout(30_000),
      });
      if (!upstream.ok) return null;
      return { bytes: Buffer.from(await upstream.arrayBuffer()), contentType: upstream.headers.get('content-type') ?? 'image/png' };
    } catch { return null; }
  }
  const { dir } = checkedMediaDir();
  if (!dir) return null;
  try {
    const bytes = await readFile(path.join(dir, name));
    const type = Object.entries(EXTENSIONS).find(([, ext]) => name.endsWith(ext))?.[0] ?? 'image/png';
    return { bytes, contentType: type };
  } catch { return null; }
}

const EXTENSIONS = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

/**
 * A name from the bytes, not from where they came.
 *
 * `contesora_00001_.png` is not a name, it is a position in a folder somebody
 * else empties. Hashing the content means the same picture kept twice is one
 * file rather than two, and a name never collides with a different image.
 */
export const nameFor = (bytes, contentType) => {
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  return `${digest}${EXTENSIONS[contentType] ?? '.png'}`;
};

/** Bigger than any portrait this asks for, and small enough to refuse a surprise. */
const MAX_BYTES = 32 * 1024 * 1024;

/**
 * Fetch a picture and put it somewhere it will still be tomorrow.
 *
 * Returns the URL to record. When there is nowhere to put it, that is the URL
 * it came with and `stored` is false, so a caller can say what really happened
 * rather than imply a copy that never took place.
 */
export async function keepImage(sourceUrl) {
  if (!mediaOrigin()) {
    const { dir, why } = checkedMediaDir();
    if (!dir) return { stored: false, url: sourceUrl, detail: why };
  }

  // On the public site a link is fetched under the safe-fetch rules
  // (server/safeFetch.js); the operator's instance keeps pictures from the
  // image generators on its own network, which those rules would refuse.
  const response = isPublic()
    ? await safeFetch(sourceUrl)
    : await fetch(sourceUrl, { signal: AbortSignal.timeout(30_000) }).then(async (r) => ({
      status: r.status,
      contentType: (r.headers.get('content-type') ?? '').split(';')[0].trim(),
      bytes: r.ok ? Buffer.from(await r.arrayBuffer()) : Buffer.alloc(0),
    }));
  if (response.status < 200 || response.status >= 300) throw new Error(`could not read the image (${response.status})`);
  const { contentType } = response;
  if (!contentType.startsWith('image/')) {
    throw new Error(`that URL answered with ${contentType || 'no content type'}, not an image`);
  }

  const bytes = response.bytes;
  if (!bytes.length) throw new Error('the image was empty');
  if (bytes.length > MAX_BYTES) throw new Error(`the image is ${bytes.length} bytes, which is more than this keeps`);

  const kept = { ...(await keepBytes(bytes, contentType)), ...(dimensionsOf(bytes) ?? {}) };
  // Storage that is there but not working leaves the picture where it was,
  // exactly as storage that is not configured does.
  return kept.stored ? kept : { ...kept, url: sourceUrl };
}

/** Kept names are exactly what nameFor makes; nothing else reaches the store. */
const KEPT_NAME = /^[0-9a-f]{16}\.(png|jpg|webp|gif)$/;

/**
 * Keep bytes through the media store.
 *
 * The store names the file (the same hash nameFor makes) and refuses when its
 * volume is not mounted. Unreachable and refused both come back as not stored,
 * with the reason, rather than as a throw: the callers already know what to do
 * with "there is nowhere to keep this right now".
 */
async function keepThroughOrigin(bytes, contentType) {
  let response;
  try {
    response = await fetch(`${mediaOrigin()}/files`, {
      method: 'POST',
      headers: { 'content-type': contentType, 'x-api-key': mediaKey() },
      body: bytes,
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    return { stored: false, url: null, detail: `Picture storage is unreachable (${error.message}). Nothing was kept.` };
  }
  const answer = await response.json().catch(() => ({}));
  if (response.status === 415 || response.status === 413 || response.status === 400) {
    throw new Error(answer.error ?? `storage refused it (${response.status})`);
  }
  if (!response.ok || !KEPT_NAME.test(answer.name ?? '')) {
    return {
      stored: false,
      url: null,
      detail: `Picture storage refused it: ${answer.error ?? `HTTP ${response.status}`}. Nothing was kept.`,
    };
  }
  return {
    stored: true,
    url: `${MEDIA_ROUTE}/${answer.name}`,
    bytes: bytes.length,
    detail: answer.created ? `Copied ${bytes.length} bytes to storage.` : 'Already in storage.',
  };
}

/**
 * Put bytes somewhere they will still be tomorrow.
 *
 * Split out from `keepImage` because a picture does not always arrive as a URL
 * to fetch. An upload arrives as bytes that are already here, and the only
 * difference between the two is how they were got: the checks, the naming and
 * the refusal to write to an unmounted volume are the same, and having them in
 * one place is the only way they stay the same.
 */
export async function keepBytes(bytes, contentType) {
  if (!bytes?.length) throw new Error('the image was empty');
  if (bytes.length > MAX_BYTES) {
    throw new Error(`the image is ${bytes.length} bytes, which is more than this keeps`);
  }
  if (mediaOrigin()) return keepThroughOrigin(bytes, contentType);
  const { dir, why } = checkedMediaDir();
  if (!dir) return { stored: false, url: null, detail: why };

  const name = nameFor(bytes, contentType);
  await mkdir(dir, { recursive: true });
  // Written under its content hash, so keeping the same picture twice is one
  // file written twice rather than two copies of it.
  await writeFile(path.join(dir, name), bytes);

  return {
    stored: true,
    url: `${MEDIA_ROUTE}/${name}`,
    bytes: bytes.length,
    detail: `Copied ${bytes.length} bytes to storage.`,
  };
}

/**
 * Reading kept media back, and nothing else.
 *
 * Static, read-only, no directory listing. Mounted only when storage is
 * configured: with no volume there is nothing here to read, and a route that
 * silently serves an empty default directory is worse than a 404.
 */
export function mediaFilesRouter({ privateCache = false } = {}) {
  const router = express.Router();
  // Named by content hash, so a given URL is always the same bytes. On the
  // public site a picture is only for members of its universe, so no shared
  // cache between them and the server may keep a copy.
  const cacheControl = privateCache ? 'private, max-age=86400' : 'public, max-age=2592000, immutable';
  // The directory is resolved on the first request rather than at import, so
  // this does not depend on whether the environment was loaded before the app
  // module was. That ordering is invisible when it is wrong: the route just
  // answers 404 forever and looks like a missing file.
  const handlers = new Map();
  const handlerFor = (dir) => {
    if (!handlers.has(dir)) {
      handlers.set(dir, express.static(dir, {
        dotfiles: 'deny',
        index: false,
        fallthrough: false,
        // Named by content hash, so a given URL is always the same bytes.
        immutable: true,
        maxAge: '30d',
        setHeaders: (res) => res.setHeader('Cache-Control', cacheControl),
      }));
    }
    return handlers.get(dir);
  };

  router.use((req, res, next) => {
    if (mediaOrigin()) return streamFromOrigin(req, res, cacheControl);
    const { dir, why } = checkedMediaDir();
    // No volume means there is nothing here to read. Saying so beats serving
    // an empty directory that looks like storage and holds nothing -- which is
    // exactly what an unmounted bind looks like from in here.
    if (!dir) return res.status(404).json({ error: why });
    return handlerFor(dir)(req, res, next);
  });
  return router;
}

/**
 * Read a kept picture back from the media store, streamed.
 *
 * Nothing lands on this machine's disk or sits whole in memory. Unreachable
 * storage is a 502, never a 404: a 404 says the picture is gone, and a record
 * should not look as though it lost its portrait because a node rebooted.
 */
async function streamFromOrigin(req, res, cacheControl) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Kept pictures are read here, not written.' });
  }
  const name = req.path.replace(/^\/+/, '');
  if (!KEPT_NAME.test(name)) return res.status(404).json({ error: 'Not a kept picture.' });

  let upstream;
  try {
    upstream = await fetch(`${mediaOrigin()}/files/${name}`, {
      method: req.method,
      headers: { 'x-api-key': mediaKey() },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return res.status(502).json({ error: 'Picture storage is unreachable.' });
  }
  if (!upstream.ok) {
    return upstream.status === 404
      ? res.status(404).json({ error: 'Not found.' })
      : res.status(502).json({ error: 'Picture storage error.' });
  }
  for (const header of ['content-type', 'content-length', 'etag']) {
    const value = upstream.headers.get(header);
    if (value) res.setHeader(header, value);
  }
  res.setHeader('Cache-Control', cacheControl);
  if (req.method === 'HEAD' || !upstream.body) return res.end();
  const reader = upstream.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!res.write(Buffer.from(value))) {
      await new Promise((resolve) => res.once('drain', resolve));
    }
  }
  return res.end();
}
