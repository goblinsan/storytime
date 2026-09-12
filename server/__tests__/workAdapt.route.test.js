import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WORK_TYPES } from '../workForms.js';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

let app;
let db;
let universeId;
let otherId;
let storyId;

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  app = (await import('../app.js')).default;

  universeId = (await request(app).post('/api/stories').send({ title: 'The Veil', type: 'universe' })).body.id;
  otherId = (await request(app).post('/api/stories').send({ title: 'Elsewhere', type: 'universe' })).body.id;
  storyId = (await request(app).post('/api/derivatives').send({
    projectId: universeId, type: 'story', title: 'The Harrowed Veil',
  })).body.id;
  for (const title of ['The Carrion Tether', 'Ambush at Belt Zeta']) {
    await request(app).post(`/api/derivatives/surface/${storyId}/parts`).send({ title, description: `${title}, in brief.` });
  }
  await db.run("INSERT INTO characters (id, project_id, name) VALUES ('c-malakor', ?, 'Malakor')", universeId);
  await db.run("INSERT INTO work_characters (work_id, character_id, billing) VALUES (?, 'c-malakor', 1)", storyId);
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.close();
});

const surface = async (id) => (await request(app).get(`/api/derivatives/surface/${id}`)).body;

describe('adapting a work into another form', () => {
  it('makes a part for each of the original\'s, each linked to the part it adapts, with its cast', async () => {
    const res = await request(app).post('/api/derivatives').send({
      projectId: universeId,
      type: 'graphic_novel',
      title: 'The Harrowed Veil: Graphic novel',
      audience: 'pg13',
      adaptedFromId: storyId,
      metadata: { adaptation: 'Keep the gore off the page.' },
    });
    expect(res.status).toBe(201);
    expect(res.body.partsMade).toBe(2);

    const made = await surface(res.body.id);
    expect(made.work).toMatchObject({ type: 'graphic_novel', audience: 'pg13', adaptedFromId: storyId });
    expect(made.adaptedFrom).toMatchObject({ id: storyId, title: 'The Harrowed Veil' });
    expect(made.parts.map((p) => p.title)).toEqual(['The Carrion Tether', 'Ambush at Belt Zeta']);
    expect(made.parts.every((p) => p.type === 'graphic_novel')).toBe(true);
    expect(made.cast.map((c) => c.name)).toEqual(['Malakor']);

    const original = await surface(storyId);
    expect(original.adaptations.map((a) => a.id)).toContain(res.body.id);
    const firstPart = await surface(made.parts[0].id);
    expect(firstPart.work.adaptedFromId).toBe(original.parts[0].id);
  });

  it('refuses to adapt a work from another universe', async () => {
    const res = await request(app).post('/api/derivatives').send({
      projectId: otherId, type: 'play', title: 'Stolen', adaptedFromId: storyId,
    });
    expect(res.status).toBe(400);
  });

  it('refuses an audience it does not know', async () => {
    const res = await request(app).post('/api/derivatives').send({
      projectId: universeId, type: 'story', title: 'Unrated', audience: 'nc17',
    });
    expect(res.status).toBe(400);
  });

  it('makes a work of every form the page offers', async () => {
    for (const type of WORK_TYPES) {
      const res = await request(app).post('/api/derivatives').send({ projectId: universeId, type, title: `A ${type}` });
      expect(res.status, type).toBe(201);
    }
  });

  it('lets what the adaptation holds to be rewritten, leaving the rest of its metadata alone', async () => {
    const made = (await request(app).post('/api/derivatives').send({
      projectId: universeId, type: 'illustrated_novel', title: 'Reworked', adaptedFromId: storyId,
      metadata: { adaptation: 'Tell it from Lyra.', keepMe: 'still here' },
    })).body;
    expect((await surface(made.id)).work.metadata).toEqual({ adaptation: 'Tell it from Lyra.', keepMe: 'still here' });

    // A work reworked into another story is written to its new brief, not the
    // one it was made with.
    const res = await request(app).patch(`/api/derivatives/surface/${made.id}`)
      .send({ adaptation: '  Tell it from Taruc.  ' });
    expect(res.status).toBe(200);
    expect((await surface(made.id)).work.metadata).toEqual({ adaptation: 'Tell it from Taruc.', keepMe: 'still here' });

    // A patch that says nothing of it leaves it where it was.
    await request(app).patch(`/api/derivatives/surface/${made.id}`).send({ description: 'Whose story it is.' });
    expect((await surface(made.id)).work.metadata.adaptation).toBe('Tell it from Taruc.');
  });

  it('keeps an image style and an audience edited on the page', async () => {
    const id = (await request(app).post('/api/derivatives').send({ projectId: universeId, type: 'podcast', title: 'Signal' })).body.id;
    const res = await request(app).patch(`/api/derivatives/surface/${id}`).send({
      imageStyle: 'Heavy ink, flat color', imageStyleNegative: 'photographic', audience: 'pg',
    });
    expect(res.status).toBe(200);
    expect((await surface(id)).work).toMatchObject({
      imageStyle: 'Heavy ink, flat color', imageStyleNegative: 'photographic', audience: 'pg',
    });
  });
});
