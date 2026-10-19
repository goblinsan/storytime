/**
 * Inspiration (docs/story-shaping-intent.md, "Inspiration"; 2026-10-19): the
 * universe's pictures for the gallery, a picture's subject separated from its
 * background on the universe's ComfyUI picture service (BiRefNet), holding a
 * GPU lease while it does when the service names a broker (the first real try
 * ran out of memory on a card a language model filled), the mask kept with
 * the picture, and the picture and its mask served from this server.
 *
 * The picture service and the lease broker are one stand-in server here that
 * records what it was asked.
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const MASK = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAG7buVgAAAABJRU5ErkJggg==', 'base64');
const scratch = mkdtempSync(path.join(os.tmpdir(), 'inspiration-'));
const asked = [];
let models = ['BiRefNet.safetensors'];
const stand = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; }).on('end', () => {
    const url = new URL(req.url, 'http://stand');
    asked.push({ method: req.method, path: url.pathname, body: req.headers['content-type']?.includes('json') ? JSON.parse(body || '{}') : null });
    const json = (value) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (url.pathname === '/object_info/LoadBackgroundRemovalModel') return json({ LoadBackgroundRemovalModel: { input: { required: { bg_removal_name: [models] } } } });
    if (url.pathname === '/upload/image') return json({ name: 'contesora-layers.png', subfolder: '', type: 'input' });
    if (url.pathname === '/prompt') return json({ prompt_id: 'job-1' });
    if (url.pathname === '/history/job-1') return json({ 'job-1': { status: { status_str: 'success' }, outputs: { 5: { images: [{ filename: 'mask.png', subfolder: '', type: 'output' }] } } } });
    if (url.pathname === '/view') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(MASK); }
    if (url.pathname === '/leases/acquire') return json({ id: 'lease-1' });
    if (url.pathname === '/leases/lease-1/release') return json({ ok: true });
    res.writeHead(404); return res.end();
  });
});

let db; let app; let U; let bare; let picture; let at;
beforeAll(async () => {
  await new Promise((resolve) => stand.listen(0, '127.0.0.1', resolve));
  at = `http://127.0.0.1:${stand.address().port}`;
  const media = path.join(scratch, 'media');
  mkdirSync(media);
  writeFileSync(path.join(media, '.contesora-volume'), 'test');
  process.env.CONTESORA_MEDIA_DIR = media;
  db = await import('../db.js');
  await db.migrate();
  app = (await import('../app.js')).default;
  const post = async (p, body) => (await request(app).post(`/api/${p}`).send(body)).body;
  U = (await post('stories', { title: 'Inspiration tests' })).id;
  bare = (await post('stories', { title: 'No picture service' })).id;
  const { keepBytes } = await import('../mediaStore.js');
  const kept = await keepBytes(PNG, 'image/png');
  picture = (await post('media', { projectId: U, url: kept.url, kind: 'reference', title: 'Slipway 9', adopt: true })).id;
  await post('media', { projectId: bare, url: kept.url, kind: 'reference', title: 'A picture', adopt: true });
  await post('image-sources', {
    projectId: U, label: 'A ComfyUI', kind: 'comfyui', endpoint: at, model: 'sd_xl_base_1.0.safetensors', isDefault: true,
    options: { steps: 20, lease: { broker: at, profile: 'image-sdxl-papai' } },
  });
});

afterAll(async () => {
  stand.close();
  delete process.env.CONTESORA_MEDIA_DIR;
  rmSync(scratch, { recursive: true, force: true });
});

describe('the gallery of a universe', () => {
  it('lists its pictures, none with depth yet', async () => {
    const res = await request(app).get(`/api/universe-view/${U}/inspiration`);
    expect(res.status).toBe(200);
    expect(res.body.pictures).toEqual([expect.objectContaining({ id: picture, title: 'Slipway 9', layered: false })]);
  });

  it('serves the picture from here, and says when its layers are not made', async () => {
    const shown = await request(app).get(`/api/universe-view/${U}/inspiration/${picture}/picture`);
    expect(shown.status).toBe(200);
    expect(shown.headers['content-type']).toMatch(/image\/png/);
    expect(Buffer.from(shown.body).equals(PNG)).toBe(true);
    const mask = await request(app).get(`/api/universe-view/${U}/inspiration/${picture}/mask`);
    expect(mask.status).toBe(404);
    expect(mask.body.error).toBe('Its layers have not been made.');
  });

  it('separates a picture holding a GPU lease, keeps the mask, and lists it with depth', async () => {
    asked.length = 0;
    const res = await request(app).post(`/api/universe-view/${U}/inspiration/${picture}/layers`).send({});
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ pictureId: picture, layered: true }));
    const order = asked.map((a) => `${a.method} ${a.path}`);
    expect(order[0]).toBe('POST /leases/acquire');
    expect(order.at(-1)).toBe('POST /leases/lease-1/release');
    expect(order).toEqual(expect.arrayContaining(['POST /upload/image', 'POST /prompt', 'GET /view']));
    expect(asked[0].body).toEqual(expect.objectContaining({ profile_id: 'image-sdxl-papai', preemptible: false }));
    expect(asked.at(-1).body).toEqual({ unload: true, restore_preempted: true });
    const graph = asked.find((a) => a.path === '/prompt').body.prompt;
    expect(graph['2']).toEqual({ class_type: 'LoadBackgroundRemovalModel', inputs: { bg_removal_name: 'BiRefNet.safetensors' } });
    expect(graph['1'].inputs.image).toBe('contesora-layers.png');
    const mask = await request(app).get(`/api/universe-view/${U}/inspiration/${picture}/mask`);
    expect(mask.status).toBe(200);
    expect(Buffer.from(mask.body).equals(MASK)).toBe(true);
    const listed = await request(app).get(`/api/universe-view/${U}/inspiration`);
    expect(listed.body.pictures[0].layered).toBe(true);
  });

  it('releases the lease and says so when the picture service has no background-removal model', async () => {
    models = [];
    asked.length = 0;
    const res = await request(app).post(`/api/universe-view/${U}/inspiration/${picture}/layers`).send({});
    models = ['BiRefNet.safetensors'];
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/no BiRefNet model/);
    expect(asked.map((a) => a.path)).toEqual(expect.arrayContaining(['/leases/acquire', '/leases/lease-1/release']));
  });

  it('needs a ComfyUI picture service to give a picture depth', async () => {
    const [{ id }] = (await request(app).get(`/api/universe-view/${bare}/inspiration`)).body.pictures;
    const res = await request(app).post(`/api/universe-view/${bare}/inspiration/${id}/layers`).send({});
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/needs a ComfyUI picture service/);
  });
});

/**
 * In Desk on a Mac the subject is found on the Mac (macOS's own subject lifting,
 * through desk/native/lift.swift): "can't that app do the picture separation
 * without sending to comfyui?" A stand-in helper writes the mask, or says it
 * found no subject (exit 3).
 */
describe('separating on this Mac', () => {
  const helper = path.join(scratch, 'contesora-lift');
  const write = (code) => {
    writeFileSync(helper, `#!${process.execPath}
const fs = require('fs');
if (${code} === 3) { process.stderr.write('no subject found'); process.exit(3); }
fs.writeFileSync(process.argv[3], Buffer.from(${JSON.stringify(MASK.toString('base64'))}, 'base64'));
`);
    chmodSync(helper, 0o755);
  };
  afterAll(() => { delete process.env.CONTESORA_LIFT_BIN; });

  it('finds the subject with the helper and asks the picture service nothing', async () => {
    write(0);
    process.env.CONTESORA_LIFT_BIN = helper;
    asked.length = 0;
    const res = await request(app).post(`/api/universe-view/${U}/inspiration/${picture}/layers`).send({});
    expect(res.status).toBe(200);
    expect(res.body.layered).toBe(true);
    expect(asked).toEqual([]);
    const mask = await request(app).get(`/api/universe-view/${U}/inspiration/${picture}/mask`);
    expect(Buffer.from(mask.body).equals(MASK)).toBe(true);
  });

  it('works without any picture service, and says so plainly when there is no subject', async () => {
    write(0);
    process.env.CONTESORA_LIFT_BIN = helper;
    const [{ id }] = (await request(app).get(`/api/universe-view/${bare}/inspiration`)).body.pictures;
    expect((await request(app).post(`/api/universe-view/${bare}/inspiration/${id}/layers`).send({})).status).toBe(200);
    write(3);
    const none = await request(app).post(`/api/universe-view/${bare}/inspiration/${id}/layers`).send({});
    expect(none.status).toBe(422);
    expect(none.body.error).toBe('No subject was found in this picture to set apart from its background.');
  });
});

