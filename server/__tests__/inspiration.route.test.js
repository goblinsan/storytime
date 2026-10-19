/**
 * Inspiration (docs/story-shaping-intent.md, "Inspiration"; 2026-10-19): the
 * universe's pictures for the gallery, and a picture given depth by the
 * author's ChatGPT through Codex, their agent (server/pictureLayers.js): the
 * outline of what is near, then the far scene with the outline attached, both
 * kept with the picture and served from this server. Codex draws with its
 * image tool and nothing else, and only a picture in its own folder of drawn
 * pictures, made during the run, is taken.
 *
 * Codex is a stand-in here that draws as the real one does: it writes the
 * picture into CODEX_HOME/generated_images and answers with its path. It
 * records what it was given, and misbehaves on request.
 */
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const OUTLINE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAG7buVgAAAABJRU5ErkJggg==', 'base64');
const FAR = Buffer.concat([PNG, Buffer.from('the far scene')]);
const scratch = mkdtempSync(path.join(os.tmpdir(), 'inspiration-'));
const bin = path.join(scratch, 'bin');

/** Codex, as it draws: the outline when asked for a mask, the far scene otherwise; the mode file makes it misbehave. */
const STAND_IN = `#!${process.execPath}
const fs = require('fs');
const path = require('path');
let prompt = '';
process.stdin.on('data', (c) => { prompt += c; }).on('end', () => {
  const argv = process.argv.slice(2);
  const here = path.dirname(process.argv[1]);
  fs.appendFileSync(path.join(here, 'log.jsonl'), JSON.stringify({ argv, prompt }) + '\\n');
  const mode = fs.existsSync(path.join(here, 'mode')) ? fs.readFileSync(path.join(here, 'mode'), 'utf8').trim() : 'ok';
  const answer = (text) => fs.writeFileSync(argv[argv.indexOf('-o') + 1], text);
  if (mode === 'refuse') return answer('I cannot edit this picture.');
  const bytes = Buffer.from(/mask of the attached picture/.test(prompt) ? ${JSON.stringify(OUTLINE.toString('base64'))} : ${JSON.stringify(FAR.toString('base64'))}, 'base64');
  if (mode === 'elsewhere') {
    const file = path.join(here, 'elsewhere.png');
    fs.writeFileSync(file, bytes);
    return answer(file);
  }
  const folder = path.join(process.env.CODEX_HOME, 'generated_images', 'run-' + Date.now() + '-' + Math.random().toString(16).slice(2));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'exec-' + Math.random().toString(16).slice(2) + '.png');
  fs.writeFileSync(file, bytes);
  const done = () => answer(mode === 'silent' ? '' : file);
  if (mode === 'slow') return setTimeout(done, 800);
  return done();
});
`;
const codex = path.join(bin, 'codex');
const runs = () => readFileSync(path.join(bin, 'log.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const behave = (mode) => writeFileSync(path.join(bin, 'mode'), mode);
let homes = 0;
/** A Codex home of its own for each test, so nothing drawn in one is taken in another. */
const freshHome = () => { process.env.CODEX_HOME = path.join(scratch, `codex-home-${homes += 1}`); mkdirSync(process.env.CODEX_HOME); };

let db; let app; let U; let picture;
beforeAll(async () => {
  mkdirSync(bin);
  writeFileSync(codex, STAND_IN);
  chmodSync(codex, 0o755);
  process.env.CONTESORA_CANON_AGENT_COMMAND = `${codex} exec -`;
  const media = path.join(scratch, 'media');
  mkdirSync(media);
  writeFileSync(path.join(media, '.contesora-volume'), 'test');
  process.env.CONTESORA_MEDIA_DIR = media;
  db = await import('../db.js');
  await db.migrate();
  app = (await import('../app.js')).default;
  const post = async (p, body) => (await request(app).post(`/api/${p}`).send(body)).body;
  U = (await post('stories', { title: 'Inspiration tests' })).id;
  const { keepBytes } = await import('../mediaStore.js');
  const kept = await keepBytes(PNG, 'image/png');
  picture = (await post('media', { projectId: U, url: kept.url, kind: 'reference', title: 'Slipway 9', adopt: true })).id;
});

beforeEach(() => {
  freshHome();
  behave('ok');
  writeFileSync(path.join(bin, 'log.jsonl'), '');
});

afterAll(async () => {
  await db.close();
  for (const key of ['CONTESORA_CANON_AGENT_COMMAND', 'CONTESORA_CANON_AGENT', 'CONTESORA_MEDIA_DIR', 'CODEX_HOME']) delete process.env[key];
  rmSync(scratch, { recursive: true, force: true });
});

const give = () => request(app).post(`/api/universe-view/${U}/inspiration/${picture}/layers`).send({});

describe('the gallery of a universe', () => {
  it('lists its pictures, none with depth yet, and offers depth through ChatGPT', async () => {
    const res = await request(app).get(`/api/universe-view/${U}/inspiration`);
    expect(res.status).toBe(200);
    expect(res.body.pictures).toEqual([expect.objectContaining({ id: picture, title: 'Slipway 9', layered: false })]);
    expect(res.body.depth).toBe('chatgpt');
  });

  it('serves the picture from here, and says when it has no depth', async () => {
    const shown = await request(app).get(`/api/universe-view/${U}/inspiration/${picture}/picture`);
    expect(shown.status).toBe(200);
    expect(shown.headers['content-type']).toMatch(/image\/png/);
    expect(Buffer.from(shown.body).equals(PNG)).toBe(true);
    const far = await request(app).get(`/api/universe-view/${U}/inspiration/${picture}/far`);
    expect(far.status).toBe(404);
    expect(far.body.error).toBe('It has not been given depth.');
    expect((await request(app).get(`/api/universe-view/${U}/inspiration/${picture}/mask`)).status).toBe(404);
  });

  it('does not count a picture separated the old way, by its subject alone, as having depth', async () => {
    await db.run(`INSERT INTO generated_drafts (id, project_id, artifact_type, payload, status, prompt_fingerprint)
      VALUES (?, ?, 'picture_layers', ?::jsonb, 'accepted', 'old')`, randomUUID(), U, JSON.stringify({ pictureId: picture, mask: '/media/old.png' }));
    const res = await request(app).get(`/api/universe-view/${U}/inspiration`);
    expect(res.body.pictures[0].layered).toBe(false);
  });
});

describe('giving a picture depth through ChatGPT', () => {
  it('asks for the outline of what is near, then the far scene with the outline attached, and keeps both', async () => {
    const res = await give();
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ pictureId: picture, layered: true }));
    const [first, second] = runs();
    expect(runs()).toHaveLength(2);
    expect(first.prompt).toMatch(/black-and-white mask of the attached picture/);
    expect(first.argv.filter((a) => a.startsWith('--image='))).toHaveLength(1);
    expect(second.prompt).toMatch(/The second attached picture is a mask/);
    expect(second.argv.filter((a) => a.startsWith('--image='))).toHaveLength(2);
    // Its image tool and nothing else: read-only, no shell, no web search; code mode on, which the image tool needs.
    for (const { argv } of [first, second]) {
      const disabled = argv.filter((a, i) => argv[i - 1] === '--disable');
      expect(argv.join(' ')).toContain('--sandbox read-only');
      expect(argv).toContain('web_search=disabled');
      expect(disabled).toEqual(expect.arrayContaining(['shell_tool', 'apps', 'browser_use', 'computer_use', 'plugins', 'hooks']));
      expect(disabled).not.toContain('image_generation');
      expect(disabled).not.toContain('code_mode_host');
    }
    const outline = await request(app).get(`/api/universe-view/${U}/inspiration/${picture}/outline`);
    expect(outline.status).toBe(200);
    expect(Buffer.from(outline.body).equals(OUTLINE)).toBe(true);
    const far = await request(app).get(`/api/universe-view/${U}/inspiration/${picture}/far`);
    expect(Buffer.from(far.body).equals(FAR)).toBe(true);
    const listed = await request(app).get(`/api/universe-view/${U}/inspiration`);
    expect(listed.body.pictures[0].layered).toBe(true);
    const [kept] = await db.all(`SELECT payload FROM generated_drafts WHERE project_id = ? AND artifact_type = 'picture_layers' ORDER BY created_at DESC LIMIT 1`, U);
    expect(typeof kept.payload === 'string' ? JSON.parse(kept.payload) : kept.payload).toEqual(expect.objectContaining({ by: 'ChatGPT through Codex' }));
  });

  it('refuses a picture the answer names outside Codex\'s own folder of drawn pictures', async () => {
    behave('elsewhere');
    const res = await give();
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/^ChatGPT did not make the picture; Codex said: ".*elsewhere\.png"\. Try again\.$/);
  });

  it('says what Codex said when ChatGPT draws nothing', async () => {
    behave('refuse');
    const res = await give();
    expect(res.status).toBe(502);
    expect(res.body.error).toBe('ChatGPT did not make the picture; Codex said: "I cannot edit this picture.". Try again.');
    expect(runs()).toHaveLength(1);
  });

  it('takes the one picture drawn during the run when the answer does not name it', async () => {
    behave('silent');
    const res = await give();
    expect(res.status).toBe(200);
    expect(res.body.layered).toBe(true);
  });

  it('gives a picture depth once at a time', async () => {
    behave('slow');
    const [a, b] = await Promise.all([give(), give()]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((r) => r.status === 409).body.error).toBe('This picture is already being given depth.');
  });
});

describe('with another agent', () => {
  it('says depth needs ChatGPT when the agent is Claude, and draws nothing', async () => {
    const claude = path.join(bin, 'claude');
    writeFileSync(claude, `#!${process.execPath}\nprocess.exit(1);\n`);
    chmodSync(claude, 0o755);
    process.env.CONTESORA_CANON_AGENT_COMMAND = `${claude} -p`;
    try {
      expect((await request(app).get(`/api/universe-view/${U}/inspiration`)).body.depth).toBe('needs-chatgpt');
      const res = await give();
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('Giving a picture depth needs ChatGPT: choose Codex as your agent in Desk settings.');
    } finally {
      process.env.CONTESORA_CANON_AGENT_COMMAND = `${codex} exec -`;
    }
  });

  it('offers nothing where no agent answers', async () => {
    process.env.CONTESORA_CANON_AGENT = 'off';
    try {
      expect((await request(app).get(`/api/universe-view/${U}/inspiration`)).body.depth).toBeNull();
      expect((await give()).status).toBe(409);
    } finally {
      delete process.env.CONTESORA_CANON_AGENT;
    }
  });
});
