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
  projectId = (await request(app).post('/api/stories').send({ title: 'Pages in order' })).body.id;
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.close();
});

const work = async () => (await request(app).post('/api/derivatives')
  .send({ projectId, type: 'illustrated_novel', title: 'A chapter', content: 'one\n\ntwo\n\nthree' })).body.id;
const page = async (w, note) => (await request(app).post(`/api/derivatives/surface/${w}/pages`).send({ note })).body.id;
const order = (w, ids) => request(app).put(`/api/derivatives/surface/${w}/pages/order`).send({ ids });
const listed = async (w) => (await request(app).get(`/api/derivatives/surface/${w}/pages`)).body.pages.map((p) => [p.pageNumber, p.note]);

describe("the order of a work's pages", () => {
  it('renumbers the pages in the order given', async () => {
    const w = await work();
    const a = await page(w, 'a');
    const b = await page(w, 'b');
    const c = await page(w, 'c');
    expect(await listed(w)).toEqual([[1, 'a'], [2, 'b'], [3, 'c']]);
    expect((await order(w, [c, a, b])).status).toBe(200);
    expect(await listed(w)).toEqual([[1, 'c'], [2, 'a'], [3, 'b']]);
    await page(w, 'd');
    expect((await listed(w)).map(([n]) => n)).toEqual([1, 2, 3, 4]);
  });

  it('refuses an order that is not every page of this work exactly once', async () => {
    const w = await work();
    const a = await page(w, 'a');
    const b = await page(w, 'b');
    const elsewhere = await page(await work(), 'x');
    for (const ids of [[a], [a, a, b], [a, b, elsewhere], [a, elsewhere]]) {
      expect((await order(w, ids)).status).toBe(400);
    }
    expect((await request(app).put(`/api/derivatives/surface/${w}/pages/order`).send({})).status).toBe(400);
    expect((await order('no-such-work', [])).status).toBe(404);
    expect(await listed(w)).toEqual([[1, 'a'], [2, 'b']]);
  });
});
