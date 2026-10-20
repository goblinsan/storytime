/**
 * One way to draw (docs/desk-pictures-plan.md, step 1): every kind of picture
 * request draws through server/pictureServices.js, with the universe's own
 * image source when it has one and the Desk's choice when it does not, against
 * a stand-in ComfyUI that records what it was asked.
 */
import http from 'node:http';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DRAWN, standInCodex } from './support/standInCodex.js';

const connection = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connection) throw new Error('Test database is required.');
process.env.CONTESORA_DATABASE_URL = connection;
process.env.CONTESORA_CANON_AGENT = 'on';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let app; let db; let comfy; let comfyUrl; let storage;
let bare; let owned; const ids = {};
const graphs = [];

beforeAll(async () => {
  let n = 0;
  comfy = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/prompt') {
      let body = '';
      req.on('data', (c) => { body += c; }).on('end', () => {
        n += 1;
        graphs.push(JSON.parse(body).prompt);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ prompt_id: `p${n}` }));
      });
      return;
    }
    const id = req.url.match(/^\/history\/(p\d+)/)?.[1];
    if (id) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        [id]: { status: { status_str: 'success' }, outputs: { 7: { images: [{ filename: `${id}.png`, subfolder: '', type: 'output' }] } } },
      }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => { comfy.listen(0, '127.0.0.1', resolve); });
  comfyUrl = `http://127.0.0.1:${comfy.address().port}`;

  storage = await mkdtemp(path.join(tmpdir(), 'picture-services-'));
  await writeFile(path.join(storage, '.contesora-volume'), 'test');
  process.env.CONTESORA_MEDIA_DIR = storage;

  db = await import('../db.js');
  await db.migrate();
  app = (await import('../app.js')).default;
  const post = async (p, body) => (await request(app).post(`/api/${p}`).send(body)).body.id;
  bare = await post('stories', { title: 'Pictures from Desk' });
  owned = await post('stories', { title: 'Pictures from its own source' });
  ids.characterId = await post('characters', { projectId: bare, name: 'Wren', appearance: 'salt-grey coat' });
  ids.eventId = await post('timeline-events', { projectId: bare, title: 'The Flood' });
  ids.factionId = await post('factions', { projectId: bare, name: 'The Surveyors' });
  ids.creatureId = await post('bestiary', { projectId: bare, name: 'Marsh Heron' });
  ids.technologyId = await post('technologies', { projectId: bare, name: 'Tide Lamp' });
  const work = await post('derivatives', { projectId: bare, type: 'graphic_novel', title: 'Survey' });
  const page = await post(`derivatives/surface/${work}/pages`, { note: 'Low tide' });
  ids.panelId = await post(`derivatives/pages/${page}/panels`, { framing: 'Wide', description: 'Wren on the flats.' });
  ids.ownCharacterId = await post('characters', { projectId: owned, name: 'Tobias' });
  await post('image-sources', { projectId: owned, label: 'Its own', kind: 'comfyui', endpoint: comfyUrl, model: 'own.safetensors', isDefault: true });
});

afterAll(async () => {
  delete process.env.CONTESORA_DESK_PICTURES;
  delete process.env.CONTESORA_CODEX_PATH;
  delete process.env.CODEX_HOME;
  delete process.env.CONTESORA_MEDIA_DIR;
  delete process.env.CONTESORA_CANON_AGENT;
  await db.run('DELETE FROM stories WHERE id IN (?, ?)', bare, owned);
  await db.close();
  comfy.close();
  await rm(storage, { recursive: true, force: true });
});

const file = async (projectId, artifactType, payload) => (await request(app).post('/api/generated-drafts')
  .send({ projectId, artifactType, payload: { ...payload, at: Math.random() } })).body.id;
const settled = async (id) => {
  await expect.poll(async () => {
    const row = await db.get('SELECT payload FROM generated_drafts WHERE id = ?', id);
    return Boolean(row?.payload?.proposed || row?.payload?.failed);
  }, { timeout: 20_000 }).toBe(true);
  return (await db.get('SELECT payload FROM generated_drafts WHERE id = ?', id)).payload;
};
const desk = (model) => { process.env.CONTESORA_DESK_PICTURES = JSON.stringify({ kind: 'comfyui', endpoint: comfyUrl, model }); };

describe('drawing through one way', () => {
  it('draws every kind of picture with the Desk\'s choice when the universe has no source', async () => {
    desk('desk.safetensors');
    const kinds = [
      ['character_image_request', { characterId: ids.characterId }],
      ['location_map_request', { universe: true }],
      ['location_image_request', { universe: true }],
      ['timeline_event_image_request', { eventId: ids.eventId }],
      ['faction_image_request', { factionId: ids.factionId }],
      ['bestiary_image_request', { creatureId: ids.creatureId }],
      ['technology_image_request', { technologyId: ids.technologyId }],
      ['panel_image_request', { panelId: ids.panelId }],
    ];
    const before = graphs.length;
    const drafts = await Promise.all(kinds.map(([type, payload]) => file(bare, type, payload)));
    const answers = await Promise.all(drafts.map(settled));
    answers.forEach((payload, i) => {
      expect(payload.failed, kinds[i][0]).toBeUndefined();
      expect(payload.proposed.images[0], kinds[i][0]).toMatch(new RegExp(`^${comfyUrl}/view\\?filename=p\\d+\\.png`));
    });
    const asked = graphs.slice(before);
    expect(asked).toHaveLength(kinds.length);
    expect(asked.every((g) => g[1].inputs.ckpt_name === 'desk.safetensors')).toBe(true);
  }, 60_000);

  // "yes, Desk's choice apply for image generation service to every universe" (the operator, 2026-10-19).
  it('draws with the Desk\'s choice in a universe with its own source too', async () => {
    desk('desk.safetensors');
    const before = graphs.length;
    const payload = await settled(await file(owned, 'character_image_request', { characterId: ids.ownCharacterId }));
    expect(payload.failed).toBeUndefined();
    expect(graphs.slice(before).map((g) => g[1].inputs.ckpt_name)).toEqual(['desk.safetensors']);
  });

  it('draws with the universe\'s own source when nothing is chosen in Desk', async () => {
    delete process.env.CONTESORA_DESK_PICTURES;
    const before = graphs.length;
    const payload = await settled(await file(owned, 'character_image_request', { characterId: ids.ownCharacterId }));
    expect(payload.failed).toBeUndefined();
    expect(graphs.slice(before).map((g) => g[1].inputs.ckpt_name)).toEqual(['own.safetensors']);
  });

  it('says there is nothing to draw with when neither has one', async () => {
    delete process.env.CONTESORA_DESK_PICTURES;
    const payload = await settled(await file(bare, 'character_image_request', { characterId: ids.characterId }));
    expect(JSON.stringify(payload.failed)).toMatch(/no image source is configured for this universe/);
  });

  it('shows the panel prompt with the Desk\'s choice as its source', async () => {
    desk('desk.safetensors');
    const { body } = await request(app).get(`/api/derivatives/panels/${ids.panelId}/image-prompt?projectId=${bare}`);
    expect(body).toMatchObject({ sourceId: 'desk', model: 'desk.safetensors' });
  });
});

/**
 * ChatGPT, through Codex, as the picture service chosen in Desk, whatever agent
 * answers ("why can't i just use Codex as what serves pictures?", 2026-10-19):
 * one picture, asked for in words with the shape the request wanted, kept the
 * moment it arrives, so the draft proposes a kept picture.
 */
describe('drawing with ChatGPT through Codex', () => {
  it('draws a portrait with the author\'s ChatGPT and proposes it kept', async () => {
    const codex = standInCodex(path.join(storage, 'codex-bin'));
    process.env.CODEX_HOME = path.join(storage, 'codex-home');
    process.env.CONTESORA_CODEX_PATH = codex.path;
    process.env.CONTESORA_DESK_PICTURES = JSON.stringify({ kind: 'codex', label: 'ChatGPT, through Codex' });
    try {
      const payload = await settled(await file(bare, 'character_image_request', { characterId: ids.characterId }));
      expect(payload.failed).toBeUndefined();
      expect(payload.proposed.images).toHaveLength(1);
      const [url] = payload.proposed.images;
      expect(url).toMatch(/^\/media-files\/[0-9a-f]{16}\.png$/);
      const { readKept } = await import('../mediaStore.js');
      expect((await readKept(url.split('/').pop())).bytes.equals(DRAWN)).toBe(true);
      const [run] = codex.runs();
      expect(run.prompt).toMatch(/^Use your image generation tool to draw one picture\. (Square|Portrait|Landscape)/);
      expect(run.prompt).toMatch(/Wren/);
      expect(run.argv).toContain('--json');
    } finally {
      delete process.env.CONTESORA_DESK_PICTURES;
      delete process.env.CONTESORA_CODEX_PATH;
    }
  });

  it('follows the choice Desk writes to its file, with no restart', async () => {
    const codex = standInCodex(path.join(storage, 'codex-bin-file'));
    const choice = path.join(storage, 'desk-pictures.json');
    process.env.CODEX_HOME = path.join(storage, 'codex-home');
    process.env.CONTESORA_CODEX_PATH = codex.path;
    process.env.CONTESORA_DESK_PICTURES_FILE = choice;
    try {
      await writeFile(choice, JSON.stringify({ kind: 'codex', label: 'ChatGPT, through Codex' }));
      const drawn = await settled(await file(bare, 'character_image_request', { characterId: ids.characterId }));
      expect(drawn.failed).toBeUndefined();
      expect(codex.runs()).toHaveLength(1);
      await writeFile(choice, '{}');
      const none = await settled(await file(bare, 'character_image_request', { characterId: ids.characterId }));
      expect(JSON.stringify(none.failed)).toMatch(/no image source is configured for this universe/);
      expect(codex.runs()).toHaveLength(1);
    } finally {
      delete process.env.CONTESORA_DESK_PICTURES_FILE;
      delete process.env.CONTESORA_CODEX_PATH;
    }
  });

  it('says what is missing when ChatGPT is chosen but Codex is not set up', async () => {
    process.env.CONTESORA_DESK_PICTURES = JSON.stringify({ kind: 'codex' });
    try {
      const payload = await settled(await file(bare, 'character_image_request', { characterId: ids.characterId }));
      expect(JSON.stringify(payload.failed)).toMatch(/ChatGPT is chosen to make pictures\. Codex is not set up here\./);
    } finally {
      delete process.env.CONTESORA_DESK_PICTURES;
    }
  });
});

describe('finding a source', () => {
  it('never lends one universe\'s source to another, and ignores a Desk choice that is not JSON', async () => {
    const { findPictureSource, deskPictureSource } = await import('../pictureServices.js');
    const own = await db.get('SELECT id FROM image_sources WHERE project_id = ?', owned);
    expect(await findPictureSource(db, bare, own.id)).toBeNull();
    desk('desk.safetensors');
    expect(await findPictureSource(db, bare, 'desk')).toMatchObject({ kind: 'comfyui', model: 'desk.safetensors', fromDesk: true });
    process.env.CONTESORA_DESK_PICTURES = 'not json';
    expect(deskPictureSource()).toBeNull();
    delete process.env.CONTESORA_DESK_PICTURES;
  });
});

describe('keeping a picture that is already kept', () => {
  it('records it without copying it again', async () => {
    const { keepBytes } = await import('../mediaStore.js');
    const kept = await keepBytes(PNG, 'image/png');
    expect(kept.stored).toBe(true);
    const files = await readdir(storage);
    const { status, body } = await request(app).post('/api/media').send({ projectId: bare, url: kept.url, adopt: true });
    expect(status).toBe(201);
    expect(body).toMatchObject({ url: kept.url, stored: true, width: 1, height: 1 });
    expect(await readdir(storage)).toEqual(files);
  });
});
