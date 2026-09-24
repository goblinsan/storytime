/**
 * Pictures kept in two places: the storage node (here a marked directory) and
 * R2 (here a local stand-in that speaks just enough S3 and insists every
 * request is signed).
 */
import http from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

const objects = new Map();
let unsigned = 0;
const bucket = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://stand-in');
  const signed = /AWS4-HMAC-SHA256/.test(req.headers.authorization ?? '') || url.searchParams.has('X-Amz-Signature');
  if (!signed) { unsigned += 1; res.writeHead(403).end(); return; }
  const key = url.pathname;
  if (req.method === 'PUT') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { objects.set(key, { bytes: Buffer.concat(chunks), type: req.headers['content-type'] }); res.writeHead(200).end(); });
    return;
  }
  const object = objects.get(key);
  if (!object) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': object.type, 'content-length': object.bytes.length });
  res.end(req.method === 'HEAD' ? undefined : object.bytes);
});

const saved = {};
const ENV = ['CONTESORA_R2_ACCOUNT_ID', 'CONTESORA_R2_BUCKET', 'CONTESORA_R2_ACCESS_KEY_ID', 'CONTESORA_R2_SECRET_ACCESS_KEY',
  'CONTESORA_R2_ENDPOINT', 'CONTESORA_MEDIA_DIR', 'CONTESORA_MEDIA_ORIGIN', 'CONTESORA_PROFILE'];
let volume;
let db;
let store;
let sync;
let accounts;
let publicApp;
let operatorApp;
let universe;

const png = (text) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from(text)]);
const key = (name) => `/pictures/media/${name}`;

beforeAll(async () => {
  for (const k of ENV) saved[k] = process.env[k];
  await new Promise((resolve) => bucket.listen(0, '127.0.0.1', resolve));
  volume = await mkdtemp(path.join(os.tmpdir(), 'contesora-home-'));
  await writeFile(path.join(volume, '.contesora-volume'), 'test');
  Object.assign(process.env, {
    CONTESORA_R2_ACCOUNT_ID: 'acct', CONTESORA_R2_BUCKET: 'pictures',
    CONTESORA_R2_ACCESS_KEY_ID: 'AKIDTEST', CONTESORA_R2_SECRET_ACCESS_KEY: 'not-a-secret',
    CONTESORA_R2_ENDPOINT: `http://127.0.0.1:${bucket.address().port}`,
    CONTESORA_MEDIA_DIR: volume,
  });
  delete process.env.CONTESORA_MEDIA_ORIGIN;
  delete process.env.CONTESORA_PROFILE;
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  store = await import('../mediaStore.js');
  sync = await import('../pictureSync.js');
  accounts = await import('../accounts.js');
  const { createApp } = await import('../app.js');
  const { NOTICE } = await import('../privacy.js');
  publicApp = createApp({ profile: 'public', access: { verify: async (t) => ({ email: t }) } });
  operatorApp = createApp({ profile: 'operator' });
  for (const email of ['painter@example.com', 'stranger@example.com']) {
    const a = await accounts.ensureAccount(email);
    await db.run('INSERT INTO consents (account_id, notice_version) VALUES (?, ?) ON CONFLICT DO NOTHING', a.id, NOTICE.version);
  }
  universe = (await request(publicApp).post('/api/stories').set({ 'cf-access-jwt-assertion': 'painter@example.com' }).send({ title: 'Paint', type: 'universe' })).body.id;
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  await db.close();
  await new Promise((resolve) => bucket.close(resolve));
  await rm(volume, { recursive: true, force: true });
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

beforeEach(() => { unsigned = 0; });

const catalogue = (name) => db.run(
  "INSERT INTO media_assets (id, project_id, url, kind, title) VALUES (?, ?, ?, 'reference', 'P') ON CONFLICT DO NOTHING",
  `asset-${name}`, universe, `/media-files/${name}`,
);

describe('keeping a picture', () => {
  it('writes it to the storage node and to R2, under one name', async () => {
    const bytes = png('two copies');
    const kept = await store.keepBytes(bytes, 'image/png');
    const name = kept.url.split('/').pop();
    expect(kept.stored).toBe(true);
    expect(existsSync(path.join(volume, name))).toBe(true);
    expect(objects.get(key(name))?.bytes.equals(bytes)).toBe(true);
    expect(unsigned).toBe(0);
  });

  it('still keeps it, in R2, when the storage node cannot take it', async () => {
    await unlink(path.join(volume, '.contesora-volume'));
    try {
      const kept = await store.keepBytes(png('node is down'), 'image/png');
      expect(kept.stored).toBe(true);
      expect(kept.detail).toMatch(/Kept in R2/);
      expect(objects.has(key(kept.url.split('/').pop()))).toBe(true);
    } finally {
      await writeFile(path.join(volume, '.contesora-volume'), 'test');
    }
  });
});

describe('reading it back', () => {
  it('falls back to R2 when the storage node has lost it', async () => {
    const kept = await store.keepBytes(png('only in R2 later'), 'image/png');
    const name = kept.url.split('/').pop();
    await unlink(path.join(volume, name));
    expect((await store.readKept(name)).bytes.equals(png('only in R2 later'))).toBe(true);
    const served = await request(operatorApp).get(`/media-files/${name}`);
    expect(served.status).toBe(200);
    expect(Buffer.from(served.body).equals(png('only in R2 later'))).toBe(true);
  });
});

describe('serving it on the public site', () => {
  it('sends an image load straight to R2 with a signed link, and a script the bytes', async () => {
    const kept = await store.keepBytes(png('served'), 'image/png');
    const name = kept.url.split('/').pop();
    await catalogue(name);
    const as = { 'cf-access-jwt-assertion': 'painter@example.com' };
    const image = await request(publicApp).get(`/media-files/${name}`).set({ ...as, 'sec-fetch-dest': 'image' });
    expect(image.status).toBe(302);
    expect(image.headers.location).toContain(`/pictures/media/${name}`);
    expect(image.headers.location).toContain('X-Amz-Signature=');
    expect(image.headers['cache-control']).toMatch(/^private/);
    // The signed link works on its own, with no key.
    const followed = await fetch(image.headers.location);
    expect(followed.status).toBe(200);

    const script = await request(publicApp).get(`/media-files/${name}`).set({ ...as, 'sec-fetch-dest': 'empty' });
    expect(script.status).toBe(200);
    expect(Buffer.from(script.body).equals(png('served'))).toBe(true);
  });

  it('checks membership before it signs anything', async () => {
    const kept = await store.keepBytes(png('not yours'), 'image/png');
    const name = kept.url.split('/').pop();
    await catalogue(name);
    const res = await request(publicApp).get(`/media-files/${name}`).set({ 'cf-access-jwt-assertion': 'stranger@example.com', 'sec-fetch-dest': 'image' });
    expect(res.status).toBe(404);
    expect(res.headers.location).toBeUndefined();
  });
});

describe('the sync', () => {
  it('copies each picture to whichever side lacks it, and names the ones nobody has', async () => {
    const homeOnly = store.nameFor(png('home only'), 'image/png');
    await writeFile(path.join(volume, homeOnly), png('home only'));
    const r2Only = store.nameFor(png('r2 only'), 'image/png');
    objects.set(key(r2Only), { bytes: png('r2 only'), type: 'image/png' });
    const lost = store.nameFor(png('lost'), 'image/png');
    for (const name of [homeOnly, r2Only, lost]) await catalogue(name);

    const result = await sync.syncPictures();
    expect(result.failed).toEqual([]);
    expect(result.missing).toEqual([lost]);
    expect(result.toR2).toBeGreaterThanOrEqual(1);
    expect(result.toHome).toBeGreaterThanOrEqual(1);
    expect(objects.get(key(homeOnly)).bytes.equals(png('home only'))).toBe(true);
    expect(existsSync(path.join(volume, r2Only))).toBe(true);
    const again = await sync.syncPictures();
    expect([again.toR2, again.toHome]).toEqual([0, 0]);
  });
});

describe('with R2 as the only place', () => {
  it('keeps, reads and serves from R2 alone, and the sync stands down', async () => {
    delete process.env.CONTESORA_MEDIA_DIR;
    try {
      const bytes = png('r2 alone');
      const kept = await store.keepBytes(bytes, 'image/png');
      const name = kept.url.split('/').pop();
      expect(kept).toMatchObject({ stored: true, detail: expect.stringMatching(/Kept \d+ bytes in R2/) });
      expect(existsSync(path.join(volume, name))).toBe(false);
      expect(objects.get(key(name)).bytes.equals(bytes)).toBe(true);
      expect((await store.readKept(name)).bytes.equals(bytes)).toBe(true);
      const served = await request(operatorApp).get(`/media-files/${name}`);
      expect(served.status).toBe(200);
      expect((await sync.syncPictures()).skipped).toMatch(/only place/);
      expect((await request(operatorApp).get('/media-files/ffffffffffffffff.png')).status).toBe(404);
    } finally {
      process.env.CONTESORA_MEDIA_DIR = volume;
    }
  });
});

