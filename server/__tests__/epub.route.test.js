import request from 'supertest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { entriesOf } from '../zip.js';
import { inflate } from '../epub.js';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

let db;
let app;
let projectId;

// A one-pixel PNG, which is picture enough to be kept and packed.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

beforeAll(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'contesora-media-'));
  await writeFile(path.join(dir, '.contesora-volume'), 'test');
  process.env.CONTESORA_MEDIA_DIR = dir;
  delete process.env.CONTESORA_MEDIA_ORIGIN;
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  app = (await import('../app.js')).default;
  projectId = (await request(app).post('/api/stories').send({ title: 'For the ebook' })).body.id;
});

afterAll(async () => {
  delete process.env.CONTESORA_MEDIA_DIR;
  await db.run('TRUNCATE stories CASCADE');
  await db.close();
});

describe('a work as an EPUB', () => {
  it('packs the written parts in order, with the pictures where they fall', async () => {
    const story = (await request(app).post('/api/derivatives')
      .send({ projectId, type: 'illustrated_novel', title: 'The Harrowed <Veil>' })).body.id;
    const part = async (title, content) => (await request(app).post(`/api/derivatives/surface/${story}/parts`).send({ title })).body.id;
    const one = await part('One');
    await request(app).patch(`/api/derivatives/surface/${one}`).send({ content: 'First words.\n\nSecond words & more.' });
    const two = await part('Two');
    await request(app).patch(`/api/derivatives/surface/${two}`).send({ content: 'Later words.' });
    await part('Unwritten');
    const page = (await request(app).post(`/api/derivatives/surface/${one}/pages`).send({ afterParagraph: 1, note: 'The beam falls' })).body.id;
    const panel = (await request(app).post(`/api/derivatives/pages/${page}/panels`).send({})).body.id;
    const kept = await request(app).post(`/api/media/upload?projectId=${projectId}&kind=panel&subjectType=panel&subjectId=${panel}`)
      .set('content-type', 'image/png').send(PNG);
    expect(kept.status).toBe(201);

    const res = await request(app).get(`/api/derivatives/surface/${story}/epub`).buffer().parse((r, cb) => {
      const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/epub+zip');
    expect(res.headers['content-disposition']).toContain('the-harrowed-veil.epub');
    const entries = entriesOf(res.body);
    const names = entries.map((e) => e.name);
    expect(names[0]).toBe('mimetype');
    expect(names).toEqual(expect.arrayContaining(['META-INF/container.xml', 'OEBPS/package.opf', 'OEBPS/nav.xhtml', 'OEBPS/title.xhtml', 'OEBPS/chapter-1.xhtml', 'OEBPS/chapter-2.xhtml']));
    expect(names.filter((n) => n.startsWith('OEBPS/chapter-'))).toHaveLength(2);
    const image = names.find((n) => n.startsWith('OEBPS/images/'));
    expect(image).toMatch(/\.png$/);

    const chapter = inflate(entries.find((e) => e.name === 'OEBPS/chapter-1.xhtml'));
    expect(chapter).toContain('<h1>One</h1>');
    // The picture sits after the first paragraph and before the second.
    expect(chapter.indexOf('First words.')).toBeLessThan(chapter.indexOf('<figure>'));
    expect(chapter.indexOf('<figure>')).toBeLessThan(chapter.indexOf('Second words &amp; more.'));
    expect(chapter).toContain('<figcaption>The beam falls</figcaption>');

    const opf = inflate(entries.find((e) => e.name === 'OEBPS/package.opf'));
    expect(opf).toContain('<dc:title>The Harrowed &lt;Veil&gt;</dc:title>');
    expect(opf).toContain('properties="cover-image"');
    expect(opf).toContain('<itemref idref="chapter-1"/>');
    const nav = inflate(entries.find((e) => e.name === 'OEBPS/nav.xhtml'));
    expect(nav).toContain('<a href="chapter-2.xhtml">Two</a>');

    // A cover the work designed becomes the book's cover, ahead of the first picture.
    const coverPage = (await request(app).post(`/api/derivatives/surface/${story}/pages`).send({})).body.id;
    await request(app).patch(`/api/derivatives/pages/${coverPage}`).send({ design: { preset: 'grid', format: 'cover', paper: 'white', gutter: 0, margin: 0, border: 0, showText: true, frames: {}, role: 'cover', texts: [] } });
    const coverPanel = (await request(app).post(`/api/derivatives/pages/${coverPage}/panels`).send({})).body.id;
    const other = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M/wn4EBCBgYGAAqAgMBjTzKmAAAAABJRU5ErkJggg==', 'base64');
    expect((await request(app).post(`/api/media/upload?projectId=${projectId}&kind=panel&subjectType=panel&subjectId=${coverPanel}`).set('content-type', 'image/png').send(other)).status).toBe(201);
    const again = await request(app).get(`/api/derivatives/surface/${story}/epub`).buffer().parse((r, cb) => {
      const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    const opf2 = inflate(entriesOf(again.body).find((e) => e.name === 'OEBPS/package.opf'));
    const coverItem = opf2.split('\n').find((l) => l.includes('cover-image'));
    expect(coverItem).not.toContain(image.replace('OEBPS/', ''));
  });

  it('is one chapter for a work with no parts, and 404 for no work', async () => {
    const alone = (await request(app).post('/api/derivatives')
      .send({ projectId, type: 'story', title: 'Alone', content: 'Just this.' })).body.id;
    const res = await request(app).get(`/api/derivatives/surface/${alone}/epub`).buffer().parse((r, cb) => {
      const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(entriesOf(res.body).map((e) => e.name).filter((n) => n.startsWith('OEBPS/chapter-'))).toEqual(['OEBPS/chapter-1.xhtml']);
    expect((await request(app).get('/api/derivatives/surface/no-such/epub')).status).toBe(404);
  });
});
