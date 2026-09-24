/**
 * Published works: a frozen copy of a story, readable by anyone at
 * /read/<slug>, with only its own pictures, until it is withdrawn.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

const ORIGIN = 'https://contesora.test';
const saved = {};
const ENV = ['CONTESORA_MEDIA_DIR', 'CONTESORA_MEDIA_ORIGIN', 'CONTESORA_R2_ACCOUNT_ID'];
let db; let operator; let open; let members; let accounts; let volume;
let universe; let story; let partOne; let partTwo; let other;
const PIC = { art: 'aaaaaaaaaaaaaaaa.png', box: 'bbbbbbbbbbbbbbbb.png', cover: 'cccccccccccccccc.png', secret: 'dddddddddddddddd.png' };

beforeAll(async () => {
  for (const k of ENV) saved[k] = process.env[k];
  delete process.env.CONTESORA_MEDIA_ORIGIN;
  delete process.env.CONTESORA_R2_ACCOUNT_ID;
  volume = await mkdtemp(path.join(os.tmpdir(), 'contesora-editions-'));
  await writeFile(path.join(volume, '.contesora-volume'), 'test');
  for (const name of Object.values(PIC)) await writeFile(path.join(volume, name), Buffer.from(`bytes of ${name}`));
  process.env.CONTESORA_MEDIA_DIR = volume;

  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  accounts = await import('../accounts.js');
  const { createApp } = await import('../app.js');
  const { NOTICE } = await import('../privacy.js');
  operator = createApp({ profile: 'operator' });
  open = createApp({ profile: 'public', auth: { mode: 'site', origin: ORIGIN, sendEmail: async () => {} } });
  members = createApp({ profile: 'public', access: { verify: async (t) => ({ email: t }) } });
  for (const email of ['owner@example.com', 'member@example.com', 'stranger@example.com']) {
    const a = await accounts.ensureAccount(email);
    await db.run('INSERT INTO consents (account_id, notice_version) VALUES (?, ?) ON CONFLICT DO NOTHING', a.id, NOTICE.version);
  }

  universe = (await request(members).post('/api/stories').set({ 'cf-access-jwt-assertion': 'owner@example.com' }).send({ title: 'Sea', type: 'universe' })).body.id;
  await accounts.addMember(universe, (await accounts.accountByEmail('member@example.com')).id, 'member');
  const make = async (body) => (await request(operator).post('/api/derivatives').send({ projectId: universe, ...body })).body.id;
  story = await make({ type: 'childrens_book', title: "Cherry's Sea" });
  partOne = await make({ type: 'childrens_book', title: 'Page 1', parentId: story });
  partTwo = await make({ type: 'childrens_book', title: 'Page 2', parentId: story });
  await db.run('UPDATE derivative_works SET parent_id = ?, part_number = 2 WHERE id = ?', story, partOne);
  await db.run('UPDATE derivative_works SET parent_id = ?, part_number = 1 WHERE id = ?', story, partTwo);
  await db.run("UPDATE derivative_works SET content = 'A **bright** fish.' WHERE id = ?", partTwo);
  await db.run("UPDATE derivative_works SET content = 'The tide came in.' WHERE id = ?", partOne);

  const page = async (workId, design, note = '') => {
    const id = randomUUID();
    const n = (await db.get('SELECT count(*)::int n FROM work_pages WHERE work_id = ?', workId)).n + 1;
    const now = new Date().toISOString();
    await db.run('INSERT INTO work_pages (id, work_id, page_number, note, design, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, workId, n, note, JSON.stringify(design), now, now);
    const panel = randomUUID();
    await db.run("INSERT INTO work_panels (id, page_id, panel_number, description, created_at, updated_at) VALUES (?, ?, 1, 'a fish', ?, ?)", panel, id, now, now);
    return { id, panel };
  };
  const coverPage = await page(story, { role: 'cover' });
  const one = await page(partOne, { texts: [{ id: 't', text: 'x', style: { box: { image: `/media-files/${PIC.box}` } } }] }, 'redo the fin');
  await page(partTwo, {});
  const picture = (panel, name) => db.run("INSERT INTO media_assets (id, project_id, url, kind, title, subject_type, subject_id) VALUES (?, ?, ?, 'reference', 'p', 'panel', ?)", randomUUID(), universe, `/media-files/${name}`, panel);
  await picture(coverPage.panel, PIC.cover);
  await picture(one.panel, PIC.art);
  // In the universe, but in no page of the story.
  await db.run("INSERT INTO media_assets (id, project_id, url, kind, title) VALUES (?, ?, ?, 'reference', 'secret')", randomUUID(), universe, `/media-files/${PIC.secret}`);
  other = await make({ type: 'story', title: "Cherry's Sea" });
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  await db.close();
  await rm(volume, { recursive: true, force: true });
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

const as = (email) => ({ 'cf-access-jwt-assertion': email });

describe('publishing', () => {
  it('is the owner’s alone on the public site', async () => {
    expect((await request(members).post(`/api/derivatives/${partOne}/edition`).set(as('member@example.com'))).status).toBe(403);
    expect((await request(members).post(`/api/derivatives/${partOne}/edition`).set(as('stranger@example.com'))).status).toBe(404);
    const published = await request(members).post(`/api/derivatives/${partOne}/edition`).set(as('owner@example.com'));
    expect(published.status).toBe(201);
    expect(published.body).toMatchObject({ storyId: story, published: true, slug: 'cherry-s-sea', path: '/read/cherry-s-sea' });
  });

  it('makes a frozen copy of the whole story, in reading order, with only its own pictures', async () => {
    const res = await request(open).get('/api/editions/cherry-s-sea');
    expect(res.status).toBe(200);
    expect(res.body.title).toBe("Cherry's Sea");
    expect(res.body.parts.map((p) => p.title)).toEqual(['Page 2', 'Page 1']);
    expect(res.body.parts[0].content).toBe('A **bright** fish.');
    expect(res.body.cover.design.role).toBe('cover');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('/media-files/');
    expect(text).not.toContain('redo the fin');
    const edition = await db.get("SELECT id, pictures FROM editions WHERE slug = 'cherry-s-sea'");
    expect([...edition.pictures].sort()).toEqual([PIC.art, PIC.box, PIC.cover].sort());
    expect(text).toContain(`/editions/${edition.id}/pictures/${PIC.box}`);
  });

  it('serves its pictures to anyone, and no other picture', async () => {
    const { id } = await db.get("SELECT id FROM editions WHERE slug = 'cherry-s-sea'");
    const art = await request(open).get(`/editions/${id}/pictures/${PIC.art}`);
    expect(art.status).toBe(200);
    expect(art.headers['cache-control']).toMatch(/^public/);
    expect((await request(open).get(`/editions/${id}/pictures/${PIC.secret}`)).status).toBe(404);
    expect((await request(open).get(`/media-files/${PIC.art}`)).status).toBe(401);
  });

  it('keeps showing the copy until it is published again, at the same address', async () => {
    await db.run("UPDATE derivative_works SET content = 'An unfinished draft.' WHERE id = ?", partTwo);
    expect((await request(open).get('/api/editions/cherry-s-sea')).body.parts[0].content).toBe('A **bright** fish.');
    const again = await request(operator).post(`/api/derivatives/${story}/edition`);
    expect(again.body.slug).toBe('cherry-s-sea');
    expect((await request(open).get('/api/editions/cherry-s-sea')).body.parts[0].content).toBe('An unfinished draft.');
  });

  it('gives a second work of the same name its own address', async () => {
    const res = await request(operator).post(`/api/derivatives/${other}/edition`);
    expect(res.body.slug).toBe('cherry-s-sea-2');
    const list = (await request(open).get('/api/editions')).body.map((e) => e.slug);
    expect(list).toEqual(expect.arrayContaining(['cherry-s-sea', 'cherry-s-sea-2']));
  });

  it('lists what is published on the front page, and stops answering once withdrawn', async () => {
    expect((await request(open).get('/')).text).toContain('href="/read/cherry-s-sea"');
    const { id } = await db.get("SELECT id FROM editions WHERE slug = 'cherry-s-sea'");
    const gone = await request(members).delete(`/api/derivatives/${story}/edition`).set(as('owner@example.com'));
    expect(gone.body.published).toBe(false);
    expect((await request(open).get('/api/editions/cherry-s-sea')).status).toBe(410);
    expect((await request(open).get(`/editions/${id}/pictures/${PIC.art}`)).status).toBe(410);
    expect((await request(open).get('/api/editions')).body.map((e) => e.slug)).not.toContain('cherry-s-sea');
    expect((await request(open).get('/')).text).not.toContain('href="/read/cherry-s-sea"');
    const back = await request(members).post(`/api/derivatives/${story}/edition`).set(as('owner@example.com'));
    expect(back.body).toMatchObject({ published: true, slug: 'cherry-s-sea' });
  });
});
