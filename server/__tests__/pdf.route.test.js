import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { printUrlFor } from '../pdf.js';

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
  projectId = (await request(app).post('/api/stories').send({ title: 'On paper' })).body.id;
});

afterAll(async () => {
  delete process.env.CONTESORA_PDF;
  delete process.env.CONTESORA_PRINT_ORIGIN;
  await db.run('TRUNCATE stories CASCADE');
  await db.close();
});

describe('a work as a PDF', () => {
  it('names the print view it renders, with the choices passed through', () => {
    process.env.CONTESORA_PRINT_ORIGIN = 'http://example.test/';
    expect(printUrlFor('u 1', 'w-1', 'paper=portrait&columns=1'))
      .toBe('http://example.test/universes/u%201/read/w-1/print?paper=portrait&columns=1');
    delete process.env.CONTESORA_PRINT_ORIGIN;
    expect(printUrlFor('u', 'w')).toBe('http://localhost:5173/universes/u/read/w/print');
  });

  it('says so where rendering is not available, and 404 for no work', async () => {
    process.env.CONTESORA_PDF = 'off';
    const work = (await request(app).post('/api/derivatives').send({ projectId, type: 'story', title: 'Alone', content: 'Words.' })).body.id;
    const res = await request(app).get(`/api/derivatives/surface/${work}/pdf?paper=portrait`);
    expect(res.status).toBe(503);
    expect(res.body.error).toContain('Save as PDF');
    expect((await request(app).get('/api/derivatives/surface/no-such/pdf')).status).toBe(404);
  });
});
