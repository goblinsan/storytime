/**
 * `node server/pictures.js check`: how Contesora Desk proves a picture store
 * works before using it. Against a stand-in that speaks just enough S3: one
 * bucket, one access key, and it records the region each request was signed for.
 */
import { execFile } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const objects = new Map();
const regions = [];
const store = http.createServer((req, res) => {
  const credential = String(req.headers.authorization ?? '').match(/Credential=([^/]+)\/\d+\/([^/]+)\/s3\//);
  if (!credential || credential[1] !== 'GOOD-KEY') { res.writeHead(403).end(); return; }
  regions.push(credential[2]);
  const [, bucket, ...rest] = new URL(req.url, 'http://stand-in').pathname.split('/');
  if (bucket !== 'pictures') { res.writeHead(404).end(); return; }
  const key = rest.join('/');
  if (req.method === 'PUT') {
    req.resume().on('end', () => { objects.set(key, true); res.writeHead(200).end(); });
    return;
  }
  res.writeHead(objects.has(key) ? 200 : 404).end();
});
let endpoint;
beforeAll(async () => {
  await new Promise((resolve) => store.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${store.address().port}`;
});
afterAll(() => new Promise((resolve) => store.close(resolve)));

const check = (env) => new Promise((resolve) => {
  execFile(process.execPath, [path.resolve(import.meta.dirname, '../pictures.js'), 'check'],
    { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, timeout: 30_000 },
    (error, stdout) => resolve({ code: error ? error.code : 0, result: JSON.parse(stdout.trim() || '{}'), raw: stdout }));
});
const settings = (over = {}) => ({
  CONTESORA_R2_ENDPOINT: endpoint, CONTESORA_R2_BUCKET: 'pictures', CONTESORA_R2_ACCESS_KEY_ID: 'GOOD-KEY',
  CONTESORA_R2_SECRET_ACCESS_KEY: 'a-secret-that-must-not-be-printed', ...over,
});

describe('checking a picture store', () => {
  it('writes and reads back, with no account id needed for a given endpoint, signed for the region named', async () => {
    const { code, result, raw } = await check(settings({ CONTESORA_R2_REGION: 'us-east-1' }));
    expect(code).toBe(0);
    expect(result).toMatchObject({ ok: true, bucket: 'pictures' });
    expect(objects.has('media/.contesora-desk-check')).toBe(true);
    expect(regions.at(-1)).toBe('us-east-1');
    expect(raw).not.toContain('a-secret-that-must-not-be-printed');
  });

  it('signs for auto, as R2 wants, when no region is named', async () => {
    await check(settings());
    expect(regions.at(-1)).toBe('auto');
  });

  it('says plainly when the keys are refused or the bucket is not there', async () => {
    const refused = await check(settings({ CONTESORA_R2_ACCESS_KEY_ID: 'WRONG' }));
    expect(refused.code).toBe(1);
    expect(refused.result.error).toMatch(/keys were refused/);
    const missing = await check(settings({ CONTESORA_R2_BUCKET: 'nothing-here' }));
    expect(missing.result.error).toMatch(/no such bucket/);
    const unreachable = await check(settings({ CONTESORA_R2_ENDPOINT: 'http://127.0.0.1:1' }));
    expect(unreachable.result.error).toMatch(/could not be reached/);
  });

  it('says nothing is configured when something is missing', async () => {
    const { code, result } = await check({ CONTESORA_R2_BUCKET: 'pictures' });
    expect(code).toBe(2);
    expect(result.error).toMatch(/No object storage is configured/);
  });
});
