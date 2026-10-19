/**
 * Inspiration (docs/story-shaping-intent.md, "Inspiration"; 2026-10-19): the
 * universe's pictures for the gallery, and a picture given depth by the
 * author's ChatGPT through Codex, whatever agent answers ("why can't i just
 * use Codex as what serves pictures? why do i have to select it as the agent
 * as well?"): the outline of what is near, then the far scene with the
 * outline attached, both kept with the picture and served from this server.
 * Codex draws with its image tool and nothing else, and only what it drew in
 * that run is taken.
 *
 * Codex is a stand-in here (support/standInCodex.js), and Claude is the agent
 * that answers, which never draws.
 */
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FAR, OUTLINE, PNG, standInCodex } from './support/standInCodex.js';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

const scratch = mkdtempSync(path.join(os.tmpdir(), 'inspiration-'));
const codex = standInCodex(path.join(scratch, 'codex'));
const signedOut = standInCodex(path.join(scratch, 'signed-out'), { signin: 'signed-out' });
let homes = 0;
/** A Codex home of its own for each test, so nothing drawn in one is seen in another. */
const freshHome = () => { process.env.CODEX_HOME = path.join(scratch, `codex-home-${homes += 1}`); mkdirSync(process.env.CODEX_HOME); };

let db; let app; let U; let picture;
beforeAll(async () => {
  const claude = path.join(scratch, 'claude');
  mkdirSync(claude);
  writeFileSync(path.join(claude, 'claude'), `#!${process.execPath}\nprocess.exit(1);\n`);
  chmodSync(path.join(claude, 'claude'), 0o755);
  process.env.CONTESORA_CANON_AGENT_COMMAND = `${path.join(claude, 'claude')} -p`;
  process.env.CONTESORA_CODEX_PATH = codex.path;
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
  codex.behave('ok');
  codex.forget();
});

afterAll(async () => {
  await db.close();
  for (const key of ['CONTESORA_CANON_AGENT_COMMAND', 'CONTESORA_CODEX_PATH', 'CONTESORA_CANON_AGENT', 'CONTESORA_MEDIA_DIR', 'CODEX_HOME']) delete process.env[key];
  rmSync(scratch, { recursive: true, force: true });
});

const give = () => request(app).post(`/api/universe-view/${U}/inspiration/${picture}/layers`).send({});
const list = async () => (await request(app).get(`/api/universe-view/${U}/inspiration`)).body;

describe('the gallery of a universe', () => {
  it('lists its pictures, none with depth yet, and offers depth through ChatGPT while Claude answers', async () => {
    const body = await list();
    expect(body.pictures).toEqual([expect.objectContaining({ id: picture, title: 'Slipway 9', layered: false })]);
    expect(body).toEqual(expect.objectContaining({ depth: 'chatgpt', depthNote: null }));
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
    expect((await list()).pictures[0].layered).toBe(false);
  });
});

describe('giving a picture depth through ChatGPT, whatever agent answers', () => {
  it('asks for the outline of what is near, then the far scene with the outline attached, and keeps both', async () => {
    const res = await give();
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ pictureId: picture, layered: true }));
    const [first, second] = codex.runs();
    expect(codex.runs()).toHaveLength(2);
    expect(first.prompt).toMatch(/black-and-white mask of the attached picture/);
    expect(first.argv.filter((a) => a.startsWith('--image='))).toHaveLength(1);
    expect(second.prompt).toMatch(/The second attached picture is a mask/);
    expect(second.argv.filter((a) => a.startsWith('--image='))).toHaveLength(2);
    // Its image tool and nothing else: read-only, no shell, no web search; code mode on, which the image tool needs.
    for (const { argv } of [first, second]) {
      const disabled = argv.filter((a, i) => argv[i - 1] === '--disable');
      expect(argv).toContain('--json');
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
    expect((await list()).pictures[0].layered).toBe(true);
    const [kept] = await db.all(`SELECT payload FROM generated_drafts WHERE project_id = ? AND artifact_type = 'picture_layers' ORDER BY created_at DESC LIMIT 1`, U);
    expect(typeof kept.payload === 'string' ? JSON.parse(kept.payload) : kept.payload).toEqual(expect.objectContaining({ by: 'ChatGPT through Codex' }));
  });

  it('takes only what Codex drew in that run: not a file the answer names elsewhere, not another run\'s picture', async () => {
    for (const mode of ['elsewhere', 'other-run']) {
      codex.behave(mode);
      const res = await give();
      expect(res.status, mode).toBe(502);
      expect(res.body.error, mode).toMatch(/^ChatGPT did not make the picture; Codex said: ".*\.png"\. Try again\.$/);
    }
  });

  it('says what Codex said when ChatGPT draws nothing', async () => {
    codex.behave('refuse');
    const res = await give();
    expect(res.status).toBe(502);
    expect(res.body.error).toBe('ChatGPT did not make the picture; Codex said: "I cannot edit this picture.". Try again.');
    expect(codex.runs()).toHaveLength(1);
  });

  it('takes what was drawn when the answer does not name it', async () => {
    codex.behave('silent');
    const res = await give();
    expect(res.status).toBe(200);
    expect(res.body.layered).toBe(true);
  });

  it('gives a picture depth once at a time', async () => {
    codex.behave('slow');
    const [a, b] = await Promise.all([give(), give()]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((r) => r.status === 409).body.error).toBe('This picture is already being given depth.');
  });
});

/**
 * A run outlives the page that began it (both reviews of 2026-10-19: closing
 * the gallery threw away ChatGPT pictures already spent); only Stop stops it,
 * and an outline drawn before a failure is kept, so trying again asks for one
 * picture, not two.
 */
describe('a run that carries on', () => {
  const waitFor = async (check, ms = 10_000) => {
    const until = Date.now() + ms;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() > until) throw new Error('waited too long');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };

  it('keeps what ChatGPT draws when the page that asked goes away, and the list shows it meanwhile', async () => {
    codex.behave('slow');
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    try {
      const { port } = server.address();
      // Ask as the gallery does, hear the first stage, and go away.
      await new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: `/api/universe-view/${U}/inspiration/${picture}/layers`,
          headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' } }, (res) => {
          res.once('data', () => { req.destroy(); resolve(); });
        });
        req.on('error', (error) => { if (error.code !== 'ECONNRESET') reject(error); });
        req.end('{}');
      });
      const meanwhile = await list();
      expect(meanwhile.giving).toEqual([expect.objectContaining({ pictureId: picture, stage: expect.any(String) })]);
      const before = (await db.all(`SELECT id FROM generated_drafts WHERE project_id = ? AND artifact_type = 'picture_layers'`, U)).length;
      await waitFor(async () => (await list()).giving.length === 0);
      const after = (await db.all(`SELECT id FROM generated_drafts WHERE project_id = ? AND artifact_type = 'picture_layers'`, U)).length;
      expect(after).toBe(before + 1);
      expect(codex.runs()).toHaveLength(2);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('stops when asked, keeping nothing, and says so', async () => {
    codex.behave('slower');
    const asked = give();
    const pending = asked.then((r) => r);
    await waitFor(async () => (await list()).giving.length === 1);
    const stop = await request(app).post(`/api/universe-view/${U}/inspiration/${picture}/layers/stop`).send({});
    expect(stop.status).toBe(200);
    const res = await pending;
    expect(res.status).toBe(409);
    expect(res.body).toEqual(expect.objectContaining({ stopped: true, outlineKept: false, error: 'Stopped. Nothing was kept.' }));
    expect((await request(app).post(`/api/universe-view/${U}/inspiration/${picture}/layers/stop`).send({})).status).toBe(404);
  });

  it('keeps the outline when the far scene fails, so trying again asks ChatGPT for one picture', async () => {
    codex.behave('far-fails');
    const failed = await give();
    expect(failed.status).toBe(502);
    expect(failed.body).toEqual(expect.objectContaining({ outlineKept: true, stopped: false }));
    expect(failed.body.error).toMatch(/Codex said: "I cannot paint that\."\. Try again\. The outline ChatGPT drew is kept, so trying again asks for one picture, not two\.$/);
    expect(codex.runs()).toHaveLength(2);
    const listed = await list();
    expect(listed.kept).toEqual([picture]);
    expect(listed.ended).toEqual([expect.objectContaining({ pictureId: picture, stopped: false, outlineKept: true })]);
    codex.forget();
    codex.behave('ok');
    const again = await give();
    expect(again.status).toBe(200);
    expect(await list()).toEqual(expect.objectContaining({ kept: [], ended: [] }));
    const [only] = codex.runs();
    expect(codex.runs()).toHaveLength(1);
    expect(only.prompt).toMatch(/The second attached picture is a mask/);
  });
});

describe('when Codex cannot draw', () => {
  it('says to sign in with ChatGPT when Codex is signed out, and draws nothing', async () => {
    process.env.CONTESORA_CODEX_PATH = signedOut.path;
    try {
      const body = await list();
      expect(body.depth).toBe('needs-chatgpt');
      expect(body.depthNote).toBe('Codex is not signed in. Run "codex login" in a terminal and sign in with ChatGPT.');
      const res = await give();
      expect(res.status).toBe(409);
      expect(res.body.error).toBe(body.depthNote);
      expect(signedOut.runs()).toEqual([]);
    } finally {
      process.env.CONTESORA_CODEX_PATH = codex.path;
    }
  });

  it('offers nothing where Codex is not set up, and the agent is not Codex', async () => {
    delete process.env.CONTESORA_CODEX_PATH;
    try {
      expect(await list()).toEqual(expect.objectContaining({ depth: null, depthNote: null }));
      const res = await give();
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('Codex is not set up here.');
    } finally {
      process.env.CONTESORA_CODEX_PATH = codex.path;
    }
  });
});
