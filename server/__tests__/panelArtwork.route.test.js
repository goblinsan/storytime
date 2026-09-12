import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sdxlWorkflow } from '../imageAgent.js';
import { resolvePanelImageSettings, validatePanelImageSettings } from '../panelImageAgent.js';

vi.mock('../imageAgent.js', async (original) => ({ ...(await original()), generateWithComfy: vi.fn() }));
const { generateWithComfy } = await import('../imageAgent.js');
const connection = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connection) throw new Error('Test database is required.');
process.env.CONTESORA_DATABASE_URL = connection;
process.env.CONTESORA_CANON_AGENT = 'on';
let app, db, projectId, otherId, workId, panelId, sourceId, storage;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const settings = { positive: 'My exact composition,\nincluding weights (two people:1.3).', negative: '', width: 768, height: 1152, steps: 22, cfg: 6, seed: 12345 };

beforeAll(async () => {
  db = await import('../db.js'); await db.migrate(); await db.run('TRUNCATE stories CASCADE');
  app = (await import('../app.js')).default;
  projectId = (await request(app).post('/api/stories').send({ title: 'Panel art tests' })).body.id;
  otherId = (await request(app).post('/api/stories').send({ title: 'Another universe' })).body.id;
  workId = (await request(app).post('/api/derivatives').send({ projectId, type: 'graphic_novel', title: 'Test chapter' })).body.id;
  await request(app).patch(`/api/derivatives/surface/${workId}`).send({ imageStyle: 'Woodcut ink', imageStyleNegative: 'photographic' });
  const pageId = (await request(app).post(`/api/derivatives/surface/${workId}/pages`).send({ note: 'Storm at sea' })).body.id;
  panelId = (await request(app).post(`/api/derivatives/pages/${pageId}/panels`).send({ framing: 'Wide', description: 'Two sailors on the pier.' })).body.id;
  sourceId = (await request(app).post('/api/image-sources').send({ projectId, label: 'Test Comfy', kind: 'comfyui', endpoint: 'http://unused.invalid', model: 'ink.safetensors', isDefault: true, options: { cfg: 4, steps: 25, width: 1024, height: 1024 } })).body.id;
  storage = await mkdtemp(path.join(tmpdir(), 'panel-art-tests-'));
  await writeFile(path.join(storage, '.contesora-volume'), 'test');
  process.env.CONTESORA_MEDIA_DIR = storage;
});
afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE'); await db.close();
  delete process.env.CONTESORA_MEDIA_DIR; delete process.env.CONTESORA_CANON_AGENT;
  await rm(storage, { recursive: true, force: true });
});
const generate = (imagePrompt = settings, extra = {}) => request(app).post('/api/generated-drafts').send({
  projectId, artifactType: 'panel_image_request', payload: { panelId, sourceId, imagePrompt, at: Math.random(), ...extra },
});
const waitForDraft = async (id) => {
  await expect.poll(async () => {
    const row = await db.get('SELECT payload FROM generated_drafts WHERE id = ?', id);
    return Boolean(row.payload.proposed || row.payload.failed);
  }).toBe(true);
  return (await request(app).get(`/api/generated-drafts/${id}`)).body;
};

describe('editable panel image prompts', () => {
  it('previews the inherited style, negative prompt, and configured dimensions', async () => {
    const response = await request(app).get(`/api/derivatives/panels/${panelId}/image-prompt?projectId=${projectId}`);
    expect(response.status).toBe(200);
    expect(response.body.settings.positive).toContain('Woodcut ink');
    expect(response.body.settings.positive).toContain('Two sailors');
    expect(response.body.settings.negative).toContain('photographic');
    expect(response.body.settings).toMatchObject({ width: 1024, height: 1024, cfg: 4, steps: 25 });
    expect(response.body.sourceId).toBe(sourceId);
  });
  it('sends overrides verbatim to ComfyUI and records the actual generation settings', async () => {
    generateWithComfy.mockResolvedValueOnce(['http://comfy.test/view?filename=first.png']);
    const response = await generate(); expect(response.status).toBe(201);
    const row = await waitForDraft(response.body.id);
    const call = generateWithComfy.mock.calls.at(-1)[0];
    expect(call.positive).toBe(settings.positive); expect(call.negative).toBe('');
    expect(call.options).toMatchObject({ width: 768, height: 1152, steps: 22, cfg: 6 });
    expect(call.seed).toBe(12345);
    expect(row.payload.proposed.settings).toEqual(settings);
    const graph = sdxlWorkflow(call);
    expect(graph[2].inputs.text).toBe(settings.positive);
    expect(graph[3].inputs.text).toBe('');
    expect(graph[4].inputs).toMatchObject({ width: 768, height: 1152 });
    expect(graph[5].inputs.seed).toBe(12345);
    generateWithComfy.mockResolvedValueOnce(['http://comfy.test/view?filename=second.png']);
    const revised = await generate({ ...settings, positive: 'The revised scene.' }, { revisionOf: row.id });
    await waitForDraft(revised.body.id);
    expect((await request(app).get(`/api/generated-drafts/${row.id}`)).body.payload.proposed.images).toHaveLength(1);
  });
  it('retains failed prompt settings and the concrete random seed for retry', async () => {
    generateWithComfy.mockRejectedValueOnce(new Error('Checkpoint missing'));
    const response = await generate({ ...settings, seed: null });
    const row = await waitForDraft(response.body.id);
    expect(row.status).toBe('rejected');
    expect(row.payload.failed.reason).toBe('Checkpoint missing');
    expect(Number.isSafeInteger(row.payload.submitted.settings.seed)).toBe(true);
    expect(row.payload.submitted.settings.positive).toBe(settings.positive);
  });
  it('rejects invalid settings or foreign panels and sources before generation', async () => {
    const count = generateWithComfy.mock.calls.length;
    expect((await generate({ ...settings, width: 257 })).status).toBe(400);
    expect((await generate({ ...settings, seed: -1 })).status).toBe(400);
    expect((await request(app).get(`/api/derivatives/panels/${panelId}/image-prompt?projectId=${otherId}`)).status).toBe(400);
    expect((await generate(settings, { sourceId: 'missing' })).status).toBe(400);
    expect(generateWithComfy.mock.calls).toHaveLength(count);
  });
  it('does not truncate author overrides and preserves legacy revision prompts', () => {
    const long = { ...settings, positive: 'A'.repeat(3000) };
    expect(resolvePanelImageSettings({}, { imagePrompt: long }).positive).toHaveLength(3000);
    expect(resolvePanelImageSettings({ settings }, { previous: { prompt: 'Original prompt.' }, note: 'Closer.' }).positive).toBe('Original prompt. Emphasise: Closer.');
    expect(validatePanelImageSettings({ ...settings, seed: Number.MAX_SAFE_INTEGER + 1 })).toBeTruthy();
  });
});
/**
 * A panel keeps every prompt ever tried on it, and until now nothing could
 * throw one away: turning a drawing down leaves the row behind on purpose, so
 * the list only ever grew.
 */
describe('deleting a prompt from a panel history', () => {
  const drawn = 'http://comfy.test/view?filename=keeper.png';
  it('forgets the attempt, leaves the picture kept from it, and frees the prompt to be asked again', async () => {
    generateWithComfy.mockResolvedValueOnce([drawn]);
    const first = await generate(settings, { at: 'forget-me' });
    expect(first.status).toBe(201);
    await waitForDraft(first.body.id);

    // Kept from that attempt: the proposal is what tells the picture which work
    // it was drawn for, so this is the row that would suffer if deleting a
    // prompt took anything else with it.
    const kept = await request(app).post('/api/media').send({
      projectId, url: drawn, kind: 'panel', subject: { type: 'panel', id: panelId },
    });
    expect(kept.status).toBe(201);
    expect(kept.body.work.id).toBe(workId);

    // The same prompt cannot be asked twice while the first one stands.
    expect((await generate(settings, { at: 'forget-me' })).status).toBe(409);

    expect((await request(app).delete(`/api/generated-drafts/${first.body.id}`)).status).toBe(204);
    expect((await request(app).get(`/api/generated-drafts/${first.body.id}`)).status).toBe(404);

    const pictures = await request(app).get(`/api/media?projectId=${projectId}&kind=panel`);
    const survivor = pictures.body.find((a) => a.id === kept.body.id);
    expect(survivor, 'deleting a prompt must not take the picture with it').toBeTruthy();
    expect(survivor.work?.id ?? survivor.workId).toBe(workId);

    generateWithComfy.mockResolvedValueOnce([drawn]);
    expect((await generate(settings, { at: 'forget-me' })).status).toBe(201);
  });

  it('says so when there is nothing to delete', async () => {
    expect((await request(app).delete('/api/generated-drafts/draft-nothing')).status).toBe(404);
  });
});
describe('imported panel artwork', () => {
  const upload = (id = panelId, type = 'image/png') => request(app).post('/api/media/upload')
    .query({ projectId, subjectType: 'panel', subjectId: id, kind: 'panel' }).set('Content-Type', type).send(PNG);
  it('stores uploaded bytes, links them to the panel and work, and serves the image', async () => {
    const response = await upload(); expect(response.status).toBe(201);
    expect(response.body.subject).toEqual({ type: 'panel', id: panelId });
    expect(response.body.work.id).toBe(workId);
    expect(response.body.stored).toBe(true);
    expect(await readFile(path.join(storage, response.body.url.split('/').at(-1)))).toEqual(PNG);
    const served = await request(app).get(response.body.url); expect(served.status).toBe(200);
    expect(served.body).toEqual(PNG);
  });
  it('rejects missing panels and unsupported formats without creating assets', async () => {
    expect((await upload('missing')).status).toBe(400);
    expect((await upload(panelId, 'image/svg+xml')).status).toBe(415);
  });
  it('reports unavailable storage instead of pretending an image was imported', async () => {
    delete process.env.CONTESORA_MEDIA_DIR;
    expect((await upload()).status).toBe(503);
    process.env.CONTESORA_MEDIA_DIR = storage;
  });
});
