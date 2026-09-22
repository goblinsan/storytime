import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

let db;
let app;
let projectId;

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  app = (await import('../app.js')).default;
  projectId = (await request(app).post('/api/stories').send({ title: 'In order' })).body.id;
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.close();
});

const story = async () => (await request(app).post('/api/derivatives')
  .send({ projectId, type: 'illustrated_novel', title: 'A novel' })).body.id;
const part = async (work, title) => (await request(app).post(`/api/derivatives/surface/${work}/parts`).send({ title })).body.id;
const order = (work, ids) => request(app).put(`/api/derivatives/surface/${work}/parts/order`).send({ ids });
const listed = async (work) => (await request(app).get(`/api/derivatives/surface/${work}`)).body.parts
  .map((p) => [p.partNumber, p.title]);

describe("a work's form", () => {
  it('changes with its parts, keeps their pages, and refuses a form it does not know', async () => {
    const work = await story();
    const a = await part(work, 'A');
    const page = (await request(app).post(`/api/derivatives/surface/${a}/pages`).send({ afterParagraph: 0 })).body.id;
    expect((await request(app).patch(`/api/derivatives/surface/${work}`).send({ type: 'graphic_novel' })).status).toBe(200);
    const read = async (id) => (await request(app).get(`/api/derivatives/${id}`)).body.type;
    expect(await read(work)).toBe('graphic_novel');
    expect(await read(a)).toBe('graphic_novel');
    expect((await request(app).get(`/api/derivatives/surface/${a}/pages`)).body.pages.map((p) => p.id)).toEqual([page]);
    // Changed on a part, the whole story changes.
    expect((await request(app).patch(`/api/derivatives/surface/${a}`).send({ type: 'childrens_book' })).status).toBe(200);
    expect(await read(work)).toBe('childrens_book');
    const bad = await request(app).patch(`/api/derivatives/surface/${work}`).send({ type: 'opera' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("No form called 'opera'.");
  });
});

describe("the order of a work's parts", () => {
  it('renumbers the parts in the order given, so a prologue written last can come first', async () => {
    const work = await story();
    const one = await part(work, 'Chapter one');
    const two = await part(work, 'Chapter two');
    const prologue = await part(work, 'Prologue');
    expect(await listed(work)).toEqual([[1, 'Chapter one'], [2, 'Chapter two'], [3, 'Prologue']]);

    const res = await order(work, [prologue, one, two]);
    expect(res.status).toBe(200);
    expect(res.body.parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
    expect(await listed(work)).toEqual([[1, 'Prologue'], [2, 'Chapter one'], [3, 'Chapter two']]);
    // The number the migration once read follows, so nothing later disagrees.
    const row = await db.get("SELECT metadata::jsonb ->> 'chapterNumber' AS n FROM derivative_works WHERE id = ?", prologue);
    expect(row.n).toBe('1');
    // The next part added goes after them all.
    await part(work, 'Chapter three');
    expect((await listed(work)).map(([n]) => n)).toEqual([1, 2, 3, 4]);
  });

  it("refuses an order that is not every part of this work exactly once", async () => {
    const work = await story();
    const a = await part(work, 'A');
    const b = await part(work, 'B');
    const elsewhere = await part(await story(), 'Elsewhere');
    expect((await order(work, [a])).status).toBe(400);
    expect((await order(work, [a, a, b])).status).toBe(400);
    expect((await order(work, [a, b, elsewhere])).status).toBe(400);
    expect((await order(work, [a, elsewhere])).status).toBe(400);
    expect((await request(app).put(`/api/derivatives/surface/${work}/parts/order`).send({})).status).toBe(400);
    expect((await order('no-such-work', [])).status).toBe(404);
    expect(await listed(work)).toEqual([[1, 'A'], [2, 'B']]);
  });
});
