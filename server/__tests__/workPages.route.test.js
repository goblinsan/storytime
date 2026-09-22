import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

let app;
let db;
let universeId;
let chapterId;

const SCRIPT = `PAGE 1

PANEL 1: Wide establishing shot of the boneyard.
CAPTION: Slipway 9.

PANEL 2: Close on the face-plate.
MALAKOR: Better a rumour than a name.
SFX: THKT

PAGE 2

PANEL 1: The frigate hangs motionless.
`;

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  app = (await import('../app.js')).default;
  universeId = (await request(app).post('/api/stories').send({ title: 'The Veil', type: 'universe' })).body.id;
  const work = await request(app).post('/api/derivatives').send({
    projectId: universeId, type: 'graphic_novel', title: 'The Harrowed Veil: Graphic novel',
  });
  chapterId = (await request(app).post(`/api/derivatives/surface/${work.body.id}/parts`)
    .send({ title: 'Chapter 1' })).body.id;
  await request(app).patch(`/api/derivatives/surface/${chapterId}`).send({ content: SCRIPT });
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.close();
});

const pagesOf = async (id) => (await request(app).get(`/api/derivatives/surface/${id}/pages`)).body.pages;

describe("a plate's design on paper", () => {
  it("keeps the picture's own shape, no paper, and where it goes on paper; refuses a place it does not know", async () => {
    const work = (await request(app).post('/api/derivatives').send({ projectId: universeId, type: 'illustrated_novel', title: 'Plates' })).body.id;
    const page = (await request(app).post(`/api/derivatives/surface/${work}/pages`).send({ afterParagraph: 0 })).body.id;
    const design = { preset: 'grid', format: 'picture', paper: 'none', gutter: 1.6, margin: 0, border: 0, showText: true, frames: {}, print: 'text' };
    expect((await request(app).patch(`/api/derivatives/pages/${page}`).send({ design })).status).toBe(200);
    const kept = (await request(app).get(`/api/derivatives/surface/${work}/pages`)).body.pages[0].design;
    expect(kept).toMatchObject({ format: 'picture', paper: 'none', print: 'text' });
    const bad = await request(app).patch(`/api/derivatives/pages/${page}`).send({ design: { ...design, print: 'margin' } });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('Unknown place on paper.');
  });

  it('keeps a storybook spread with its boxes of words, and refuses what is not a style', async () => {
    const work = (await request(app).post('/api/derivatives').send({ projectId: universeId, type: 'childrens_book', title: 'Spreads' })).body.id;
    const page = (await request(app).post(`/api/derivatives/surface/${work}/pages`).send({ afterParagraph: 0 })).body.id;
    const text = { id: 't1', x: 55, y: 10, width: 40, text: 'Once upon a time', style: { font: 'Patrick Hand', size: 3, color: '#123', dropCap: { on: true, scale: 4 }, box: { fill: null, border: { width: 1, color: '#000' } }, effect: { stroke: { width: 1, color: '#fff' }, shadow: true } } };
    const design = { preset: 'grid', format: 'spread', paper: 'white', gutter: 0, margin: 0, border: 0, showText: true, frames: {}, texts: [text] };
    expect((await request(app).patch(`/api/derivatives/pages/${page}`).send({ design })).status).toBe(200);
    const kept = (await request(app).get(`/api/derivatives/surface/${work}/pages`)).body.pages[0].design;
    expect(kept.texts).toEqual([text]);
    const refused = async (patch, why) => {
      const res = await request(app).patch(`/api/derivatives/pages/${page}`).send({ design: { ...design, texts: [{ ...text, ...patch }] } });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe(why);
    };
    await refused({ text: 'x'.repeat(2001) }, 'A text box holds too much.');
    await refused({ x: 80, width: 40 }, 'A text box is outside the page.');
    await refused({ style: { font: '<script>' } }, 'A face name is not a name.');
    await refused({ style: { color: 'url(javascript:alert(1))' } }, 'A color is not a color.');
    await refused({ style: { size: 40 } }, 'A type size is out of range.');
    await refused({ style: { dropCap: { on: 'yes' } } }, 'A drop cap is not a drop cap.');
    await refused({ style: { dropCap: { on: true, image: 'https://elsewhere.example/x.png' } } }, 'An illustrated letter must be a kept picture.');
    const cap = { ...text, style: { dropCap: { on: true, image: '/media-files/0123456789abcdef.png' } } };
    expect((await request(app).patch(`/api/derivatives/pages/${page}`).send({ design: { ...design, texts: [cap] } })).status).toBe(200);
  });

  it('keeps a cover page, and refuses a role it does not know', async () => {
    const work = (await request(app).post('/api/derivatives').send({ projectId: universeId, type: 'story', title: 'Covered' })).body.id;
    const page = (await request(app).post(`/api/derivatives/surface/${work}/pages`).send({})).body.id;
    const design = { preset: 'grid', format: 'cover', paper: 'white', gutter: 0, margin: 0, border: 0, showText: true, frames: {}, role: 'cover', texts: [] };
    expect((await request(app).patch(`/api/derivatives/pages/${page}`).send({ design })).status).toBe(200);
    expect((await request(app).get(`/api/derivatives/surface/${work}/pages`)).body.pages[0].design.role).toBe('cover');
    const bad = await request(app).patch(`/api/derivatives/pages/${page}`).send({ design: { ...design, role: 'back' } });
    expect(bad.body.error).toBe('Unknown page role.');
  });
});

describe('the pages of a chapter, and the panels on them', () => {
  it('adopts the pages from the script the first time they are read', async () => {
    const pages = await pagesOf(chapterId);
    expect(pages.map((p) => p.pageNumber)).toEqual([1, 2]);
    expect(pages[0].panels).toHaveLength(2);
    expect(pages[0].panels[0].framing).toBe('Establishing');
    expect(pages[0].panels[1].dialogue).toEqual([{ speaker: 'MALAKOR', line: 'Better a rumour than a name.' }]);
    expect(pages[0].panels[1].sfx).toEqual(['THKT']);
  });

  it('adopts once: reading again is the same records, not a second set', async () => {
    const first = await pagesOf(chapterId);
    const again = await pagesOf(chapterId);
    expect(again.map((p) => p.id)).toEqual(first.map((p) => p.id));
    expect(again).toHaveLength(2);
  });

  // The board asked for its pages twice at once and got the chapter twice:
  // page 1, page 2, page 1, page 2, every panel doubled.
  it('adopts once when two readers arrive together', async () => {
    const work = await request(app).post('/api/derivatives').send({
      projectId: universeId, type: 'graphic_novel', title: 'Read at once',
    });
    const part = (await request(app).post(`/api/derivatives/surface/${work.body.id}/parts`)
      .send({ title: 'Chapter 1' })).body.id;
    await request(app).patch(`/api/derivatives/surface/${part}`).send({ content: SCRIPT });

    const [a, b, c] = await Promise.all([pagesOf(part), pagesOf(part), pagesOf(part)]);
    expect(a).toHaveLength(2);
    expect(b.map((p) => p.id)).toEqual(a.map((p) => p.id));
    expect(c.map((p) => p.id)).toEqual(a.map((p) => p.id));
    expect(a[0].panels).toHaveLength(2);
  });

  it('edits a panel, and keeps what was not sent', async () => {
    const [page] = await pagesOf(chapterId);
    const panel = page.panels[0];
    const res = await request(app).patch(`/api/derivatives/panels/${panel.id}`).send({
      framing: 'Wide', dialogue: [{ speaker: 'LYRA', line: 'Is that him?' }],
    });
    expect(res.status).toBe(200);
    const after = (await pagesOf(chapterId))[0].panels[0];
    expect(after.framing).toBe('Wide');
    expect(after.dialogue).toEqual([{ speaker: 'LYRA', line: 'Is that him?' }]);
    expect(after.description).toBe(panel.description);
    expect(after.caption).toBe(panel.caption);
  });

  it('refuses dialogue that is not a list of who says what', async () => {
    const [page] = await pagesOf(chapterId);
    const res = await request(app).patch(`/api/derivatives/panels/${page.panels[0].id}`)
      .send({ dialogue: 'MALAKOR: hello' });
    expect(res.status).toBe(400);
  });

  it('adds a page and a panel, and takes them away again', async () => {
    const page = await request(app).post(`/api/derivatives/surface/${chapterId}/pages`).send({ note: 'The turn' });
    expect(page.status).toBe(201);
    expect(page.body.pageNumber).toBe(3);
    const panel = await request(app).post(`/api/derivatives/pages/${page.body.id}/panels`)
      .send({ description: 'The hull gives.', sfx: ['KTANG'] });
    expect(panel.status).toBe(201);
    expect((await pagesOf(chapterId))[2].panels[0].sfx).toEqual(['KTANG']);

    expect((await request(app).delete(`/api/derivatives/panels/${panel.body.id}`)).status).toBe(200);
    expect((await pagesOf(chapterId))[2].panels).toHaveLength(0);
    expect((await request(app).delete(`/api/derivatives/pages/${page.body.id}`)).status).toBe(200);
    expect(await pagesOf(chapterId)).toHaveLength(2);
  });

  it('persists a page design independently of panel content and validates atomically', async () => {
    const [page] = await pagesOf(chapterId);
    const frame = { x: 5, y: 10, width: 90, height: 80, imageX: 25, imageY: 70 };
    const design = { preset: 'hero', format: 'comic', paper: 'ivory', gutter: 2,
      margin: 5, border: 1.5, showText: true, frames: { [page.panels[0].id]: frame } };
    expect((await request(app).patch(`/api/derivatives/pages/${page.id}`).send({ design })).status).toBe(200);
    let after = (await pagesOf(chapterId))[0];
    expect(after.design).toEqual(design);
    expect(after.panels).toEqual(page.panels);
    await request(app).patch(`/api/derivatives/pages/${page.id}`).send({ note: 'A new note' });
    expect((await pagesOf(chapterId))[0].design).toEqual(design);
    const invalid = await request(app).patch(`/api/derivatives/pages/${page.id}`)
      .send({ note: 'Must not be saved', design: { ...design, frames: { [page.panels[0].id]: { ...frame, x: 99 } } } });
    expect(invalid.status).toBe(400);
    after = (await pagesOf(chapterId))[0];
    expect(after.note).toBe('A new note');
    expect(after.design).toEqual(design);
    expect((await request(app).patch(`/api/derivatives/pages/${page.id}`)
      .send({ design: { ...design, frames: { foreignPanel: frame } } })).status).toBe(400);
  });

  it('keeps words moved out of the automatic lettering, and refuses ones outside their panel', async () => {
    const [page] = await pagesOf(chapterId);
    const frame = { x: 5, y: 10, width: 90, height: 80, imageX: 25, imageY: 70 };
    const lettered = { preset: 'hero', format: 'comic', paper: 'ivory', gutter: 2, margin: 5, border: 1.5, showText: true,
      frames: { [page.panels[0].id]: { ...frame, text: { caption: { x: 12.5, y: 4 }, 'line-0': { x: 40, y: 71.5 } } } } };
    expect((await request(app).patch(`/api/derivatives/pages/${page.id}`).send({ design: lettered })).status).toBe(200);
    expect((await pagesOf(chapterId))[0].design).toEqual(lettered);
    expect((await request(app).patch(`/api/derivatives/pages/${page.id}`).send({
      design: { ...lettered, frames: { [page.panels[0].id]: { ...frame, text: { caption: { x: 0, y: 140 } } } } },
    })).status).toBe(400);
    // The words stay where they were put when a later save says nothing of them.
    expect((await pagesOf(chapterId))[0].design).toEqual(lettered);

    const sized = { ...lettered, frames: { [page.panels[0].id]: { ...frame, imageScale: 180,
      text: { caption: { x: 12.5, y: 4, width: 62.5 } } } } };
    expect((await request(app).patch(`/api/derivatives/pages/${page.id}`).send({ design: sized })).status).toBe(200);
    expect((await pagesOf(chapterId))[0].design).toEqual(sized);
    for (const bad of [{ ...frame, imageScale: 900 }, { ...frame, text: { caption: { x: 80, y: 4, width: 40 } } }]) {
      expect((await request(app).patch(`/api/derivatives/pages/${page.id}`)
        .send({ design: { ...sized, frames: { [page.panels[0].id]: bad } } })).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await pagesOf(chapterId))[0].design).toEqual(sized);
  });

  it('places a plate in the prose, moves it, and unplaces it again', async () => {
    const book = (await request(app).post('/api/derivatives').send({
      projectId: universeId, type: 'illustrated_novel', title: 'An illustrated chapter', content: 'One.\n\nTwo.\n\nThree.',
    })).body;
    const placed = await request(app).post(`/api/derivatives/surface/${book.id}/pages`)
      .send({ note: 'The drift', afterParagraph: 2 });
    expect(placed.status).toBe(201);
    const read = async () => (await request(app).get(`/api/derivatives/surface/${book.id}/pages`)).body.pages;
    expect((await read())[0]).toMatchObject({ note: 'The drift', afterParagraph: 2 });

    // A page nobody placed is not placed: prose is not the only thing with pages.
    const loose = await request(app).post(`/api/derivatives/surface/${book.id}/pages`).send({ note: 'Unplaced' });
    expect(loose.status).toBe(201);
    expect((await read()).find((p) => p.id === loose.body.id).afterParagraph).toBeNull();

    expect((await request(app).patch(`/api/derivatives/pages/${placed.body.id}`).send({ afterParagraph: 0 })).status).toBe(200);
    expect((await read())[0].afterParagraph).toBe(0);
    // Null takes the placement away; a patch that says nothing of it leaves it.
    expect((await request(app).patch(`/api/derivatives/pages/${placed.body.id}`).send({ note: 'Still here' })).status).toBe(200);
    expect((await read())[0]).toMatchObject({ note: 'Still here', afterParagraph: 0 });
    expect((await request(app).patch(`/api/derivatives/pages/${placed.body.id}`).send({ afterParagraph: null })).status).toBe(200);
    expect((await read())[0].afterParagraph).toBeNull();

    for (const bad of [-1, 1.5, '2', 20001]) {
      expect((await request(app).post(`/api/derivatives/surface/${book.id}/pages`).send({ afterParagraph: bad })).status, String(bad)).toBe(400);
      expect((await request(app).patch(`/api/derivatives/pages/${placed.body.id}`).send({ afterParagraph: bad })).status, String(bad)).toBe(400);
    }
  });

  it('has no pages for a chapter written as prose', async () => {
    const work = await request(app).post('/api/derivatives').send({
      projectId: universeId, type: 'story', title: 'A story',
    });
    const part = (await request(app).post(`/api/derivatives/surface/${work.body.id}/parts`)
      .send({ title: 'Chapter 1' })).body.id;
    await request(app).patch(`/api/derivatives/surface/${part}`).send({ content: 'He woke in the wreck.' });
    expect(await pagesOf(part)).toEqual([]);
  });
});
