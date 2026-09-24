/**
 * A universe's works are its whole works. A work's chapters and pages are
 * parts of it, and every count of works -- the universe list that feeds the
 * sidebar, one universe, the codex briefing -- leaves them out. It once
 * showed 21 works for a universe of 4 with 17 chapters between them.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

let db; let app; let universe;

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  app = (await import('../app.js')).createApp({ profile: 'operator' });
  universe = (await request(app).post('/api/stories').send({ title: 'Counted', type: 'universe' })).body.id;
  const make = async (body) => (await request(app).post('/api/derivatives').send({ projectId: universe, ...body })).body.id;
  const novel = await make({ type: 'story', title: 'A novel' });
  for (const n of [1, 2, 3]) {
    const part = await make({ type: 'story', title: `Chapter ${n}` });
    await db.run('UPDATE derivative_works SET parent_id = ?, part_number = ? WHERE id = ?', novel, n, part);
  }
  await make({ type: 'story', title: 'A short story' });
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.close();
});

describe('counting works', () => {
  it('counts whole works in the universe list', async () => {
    const listed = (await request(app).get('/api/stories')).body.find((s) => s.id === universe);
    expect(listed.counts.derivatives).toBe(2);
  });

  it('counts whole works for one universe, and still lists every part', async () => {
    const one = (await request(app).get(`/api/stories/${universe}`)).body;
    expect(one.counts.derivatives).toBe(2);
    expect(one.derivatives).toHaveLength(5);
  });

  it('counts whole works in the codex briefing', async () => {
    const briefing = (await request(app).get('/api/editorial/dashboard')).body;
    expect(briefing.universes.find((u) => u.id === universe).worksCount).toBe(2);
    expect(briefing.briefing.totalWorks).toBe(2);
  });
});
