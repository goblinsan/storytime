/**
 * The public site's account: the privacy notice gate, deleting an account,
 * exporting a universe, and pictures served only to members.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

let db;
let app;
let accounts;
let NOTICE;
let volume;
const saved = { origin: process.env.CONTESORA_MEDIA_ORIGIN, dir: process.env.CONTESORA_MEDIA_DIR };

// A stand-in for Cloudflare Access: the token is the address.
const as = (email) => ({ 'cf-access-jwt-assertion': email });

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  accounts = await import('../accounts.js');
  ({ NOTICE } = await import('../privacy.js'));
  const { createApp } = await import('../app.js');
  app = createApp({ profile: 'public', access: { verify: async (token) => ({ email: token }) } });
  volume = await mkdtemp(path.join(os.tmpdir(), 'contesora-pictures-'));
  await writeFile(path.join(volume, '.contesora-volume'), 'test');
  delete process.env.CONTESORA_MEDIA_ORIGIN;
  process.env.CONTESORA_MEDIA_DIR = volume;
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  await db.close();
  await rm(volume, { recursive: true, force: true });
  if (saved.origin === undefined) delete process.env.CONTESORA_MEDIA_ORIGIN; else process.env.CONTESORA_MEDIA_ORIGIN = saved.origin;
  if (saved.dir === undefined) delete process.env.CONTESORA_MEDIA_DIR; else process.env.CONTESORA_MEDIA_DIR = saved.dir;
});

const accept = (email) => request(app).post('/api/account/consent').set(as(email)).send({ version: NOTICE.version });

describe('the privacy notice', () => {
  it('holds back every request for data until it is accepted, and shows itself', async () => {
    const before = await request(app).get('/api/stories').set(as('new@example.com'));
    expect(before.status).toBe(403);
    expect(before.body.consentRequired).toBe(true);
    const account = await request(app).get('/api/account').set(as('new@example.com'));
    expect(account.status).toBe(200);
    expect(account.body).toMatchObject({ email: 'new@example.com', consented: false, isOperator: false });
    expect(account.body.notice.version).toBe(NOTICE.version);
    expect(account.body.notice.sections.length).toBeGreaterThan(3);
  });

  it('refuses an answer to an older notice, and records the current one', async () => {
    const stale = await request(app).post('/api/account/consent').set(as('new@example.com')).send({ version: '2000-01-01' });
    expect(stale.status).toBe(409);
    expect((await accept('new@example.com')).status).toBe(200);
    expect((await request(app).get('/api/account').set(as('new@example.com'))).body.consented).toBe(true);
    expect((await request(app).get('/api/stories').set(as('new@example.com'))).status).toBe(200);
  });

  it('does not ask the operator', async () => {
    await accounts.nameOperator('operator@example.com');
    const account = await request(app).get('/api/account').set(as('operator@example.com'));
    expect(account.body).toMatchObject({ isOperator: true, consented: true });
    expect((await request(app).get('/api/stories').set(as('operator@example.com'))).status).toBe(200);
  });
});

describe('deleting an account', () => {
  it('needs the address typed, and never deletes the operator', async () => {
    await accept('leaving@example.com');
    expect((await request(app).delete('/api/account').set(as('leaving@example.com')).send({ confirm: 'wrong@example.com' })).status).toBe(400);
    expect((await request(app).delete('/api/account').set(as('operator@example.com')).send({ confirm: 'operator@example.com' })).status).toBe(403);
  });

  it('deletes what the account owns, leaves what others own, and the account', async () => {
    await accept('leaving@example.com');
    await accept('staying@example.com');
    const mine = (await request(app).post('/api/stories').set(as('leaving@example.com')).send({ title: 'Mine', type: 'universe' })).body.id;
    const theirs = (await request(app).post('/api/stories').set(as('staying@example.com')).send({ title: 'Theirs', type: 'universe' })).body.id;
    const leaving = await accounts.accountByEmail('leaving@example.com');
    await accounts.addMember(theirs, leaving.id, 'member');

    const gone = await request(app).delete('/api/account').set(as('leaving@example.com')).send({ confirm: 'Leaving@Example.com' });
    expect(gone.status).toBe(200);
    expect(gone.body.universes).toBe(1);
    expect(await db.get('SELECT id FROM stories WHERE id = ?', mine)).toBeNull();
    expect(await db.get('SELECT id FROM stories WHERE id = ?', theirs)).toBeTruthy();
    expect(await accounts.accountByEmail('leaving@example.com')).toBeNull();
    expect(await db.get('SELECT 1 FROM universe_members WHERE account_id = ?', leaving.id)).toBeNull();
    expect(await db.get('SELECT 1 FROM consents WHERE account_id = ?', leaving.id)).toBeNull();
  });
});

describe('pictures on the public site', () => {
  it('are served to members of a universe that catalogues them, and to nobody else', async () => {
    await accept('painter@example.com');
    await accept('stranger@example.com');
    const universe = (await request(app).post('/api/stories').set(as('painter@example.com')).send({ title: 'Paint', type: 'universe' })).body.id;
    await writeFile(path.join(volume, 'abcdef0123456789.png'), Buffer.from('not really a png'));
    await db.run("INSERT INTO media_assets (id, project_id, url, kind, title) VALUES ('pic-1', ?, '/media-files/abcdef0123456789.png', 'reference', 'P')", universe);

    const member = await request(app).get('/media-files/abcdef0123456789.png').set(as('painter@example.com'));
    expect(member.status).toBe(200);
    expect(member.headers['cache-control']).toMatch(/^private/);
    const stranger = await request(app).get('/media-files/abcdef0123456789.png').set(as('stranger@example.com'));
    expect(stranger.status).toBe(404);
    expect((await request(app).get('/media-files/abcdef0123456789.png')).status).toBe(401);
    // A file in the store that no universe catalogues is nobody's.
    await writeFile(path.join(volume, '0123456789abcdef.png'), Buffer.from('orphan'));
    expect((await request(app).get('/media-files/0123456789abcdef.png').set(as('painter@example.com'))).status).toBe(404);
  });

  it('leaves reference art off the public site', async () => {
    expect((await request(app).get('/reference/anything.png').set(as('painter@example.com'))).status).toBe(404);
  });
});

describe('exporting a universe', () => {
  it('is one zip with every record and every kept picture, for members only', async () => {
    const { entriesOf } = await import('../zip.js');
    const { inflate } = await import('../epub.js');
    await accept('exporter@example.com');
    const universe = (await request(app).post('/api/stories').set(as('exporter@example.com')).send({ title: 'Salt Road', type: 'universe' })).body.id;
    await request(app).post('/api/characters').set(as('exporter@example.com')).send({ projectId: universe, name: 'Wren' });
    const work = (await request(app).post('/api/derivatives').set(as('exporter@example.com')).send({ projectId: universe, type: 'childrens_book', title: 'Book' })).body.id;
    await request(app).post(`/api/derivatives/surface/${work}/pages`).set(as('exporter@example.com')).send({});
    await writeFile(path.join(volume, '1111222233334444.png'), Buffer.from('picture bytes'));
    await db.run("INSERT INTO media_assets (id, project_id, url, kind, title) VALUES ('pic-2', ?, '/media-files/1111222233334444.png', 'reference', 'P')", universe);

    const res = await request(app).get(`/api/stories/${universe}/export`).set(as('exporter@example.com'))
      .buffer(true).parse((r, done) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => done(null, Buffer.concat(c))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toContain('salt-road.contesora.zip');
    const entries = entriesOf(res.body);
    const names = entries.map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['README.txt', 'universe.json', 'pictures/1111222233334444.png']));
    const document = JSON.parse(inflate(entries.find((e) => e.name === 'universe.json')));
    expect(document).toMatchObject({ format: 'contesora.universe', version: 1 });
    expect(document.universe.id).toBe(universe);
    expect(document.tables.characters.map((c) => c.name)).toEqual(['Wren']);
    expect(document.tables.work_pages).toHaveLength(1);
    expect(document.tables.universe_members).toBeUndefined();
    expect(document.pictures).toEqual([{ url: '/media-files/1111222233334444.png', file: 'pictures/1111222233334444.png' }]);
    const picture = entries.find((e) => e.name === 'pictures/1111222233334444.png');
    expect(picture.data.toString()).toBe('picture bytes');

    await accept('stranger@example.com');
    expect((await request(app).get(`/api/stories/${universe}/export`).set(as('stranger@example.com'))).status).toBe(404);
  });
});
