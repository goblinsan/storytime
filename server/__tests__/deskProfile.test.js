/**
 * The desk profile: the author's own instance inside Contesora Desk, which
 * answers Desk and nothing else (server/deskGuard.js), and runs no agent until
 * the author has chosen one.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

process.env.CONTESORA_DATABASE_URL ||= process.env.CONTESORA_TEST_DATABASE_URL
  || process.env.STORYTIME_TEST_DATABASE_URL || 'postgres://unused/desk-profile-test';

const { createApp } = await import('../app.js');
const db = await import('../db.js');
afterAll(() => db.close());

const TOKEN = 'desk-launch-token-'.padEnd(48, 'x');
const desk = () => createApp({ profile: 'desk', desk: { token: TOKEN } });
const local = (req) => req.set('Host', '127.0.0.1:43210');

describe('the desk profile’s front door', () => {
  it('answers nothing without a launch token configured', async () => {
    const res = await local(request(createApp({ profile: 'desk', desk: { token: '' } })).get('/api/stories')).set('Authorization', 'Bearer anything');
    expect(res.status).toBe(503);
  });

  it('answers only this computer’s own names', async () => {
    const res = await request(desk()).get('/api/stories').set('Host', 'evil.example:43210').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(403);
  });

  it('refuses a request with no token, or the wrong one', async () => {
    expect((await local(request(desk()).get('/api/stories'))).status).toBe(401);
    expect((await local(request(desk()).get('/api/stories')).set('Authorization', 'Bearer wrong')).status).toBe(401);
    expect((await local(request(desk()).get('/desk/enter?token=wrong'))).status).toBe(401);
  });

  it('lets Desk’s own tools in with the token, and sends no CORS headers to anyone', async () => {
    const res = await local(request(desk()).get('/api/stories')).set('Authorization', `Bearer ${TOKEN}`).set('Origin', 'http://evil.example');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('opens the window with a cookie only its own pages send', async () => {
    const app = desk();
    const entered = await local(request(app).get(`/desk/enter?token=${TOKEN}`));
    expect(entered.status).toBe(302);
    expect(entered.headers.location).toBe('/');
    const cookie = entered.headers['set-cookie'][0];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const jar = cookie.split(';')[0];
    expect((await local(request(app).get('/api/stories')).set('Cookie', jar).set('Sec-Fetch-Site', 'same-origin')).status).toBe(200);
    expect((await local(request(app).get('/api/stories')).set('Cookie', jar)).status).toBe(200);
  });

  it('refuses the cookie from another page on this computer', async () => {
    const jar = `contesora_desk=${encodeURIComponent(TOKEN)}`;
    // Another port on 127.0.0.1 is the same *site* to a browser, which would send a SameSite cookie.
    expect((await local(request(desk()).post('/api/stories')).set('Cookie', jar).set('Sec-Fetch-Site', 'same-site').send({ title: 'x' })).status).toBe(401);
    expect((await local(request(desk()).post('/api/stories')).set('Cookie', jar).set('Origin', 'http://127.0.0.1:5173').send({ title: 'x' })).status).toBe(401);
    expect((await local(request(desk()).get('/api/stories')).set('Cookie', jar).set('Sec-Fetch-Site', 'cross-site')).status).toBe(401);
  });

  it('leaves the operator’s instance as it was: open CORS, no door', async () => {
    const res = await request(createApp({ profile: 'operator' })).get('/api/stories').set('Origin', 'http://elsewhere.example');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });
});

describe('the agent in Desk', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const key of ['CONTESORA_PROFILE', 'CONTESORA_CANON_AGENT', 'CONTESORA_CANON_AGENT_COMMAND']) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  });

  it('is off until the author has chosen one, and on in the operator’s instance as always', async () => {
    const { agentEnabled } = await import('../canonAgent.js');
    const { surveyEnabled } = await import('../surveyAgent.js');
    delete process.env.CONTESORA_CANON_AGENT;
    delete process.env.CONTESORA_CANON_AGENT_COMMAND;
    process.env.CONTESORA_PROFILE = 'desk';
    expect([agentEnabled(), surveyEnabled()]).toEqual([false, false]);
    process.env.CONTESORA_CANON_AGENT_COMMAND = 'claude';
    expect([agentEnabled(), surveyEnabled()]).toEqual([true, true]);
    process.env.CONTESORA_PROFILE = 'operator';
    delete process.env.CONTESORA_CANON_AGENT_COMMAND;
    expect(agentEnabled()).toBe(true);
  });
});

describe('the desk server, started', () => {
  const start = (env) => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../index.js')], {
      env: {
        PATH: process.env.PATH, HOME: process.env.HOME, CONTESORA_PROFILE: 'desk', PORT: '0',
        CONTESORA_DATABASE_URL: 'pglite:memory', ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const done = (result) => { clearTimeout(timer); resolve({ ...result, out, output: () => out, child }); };
    const timer = setTimeout(() => done({ timedOut: true }), 30_000);
    child.stdout.on('data', (c) => {
      out += c;
      const m = out.match(/running on http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) done({ port: Number(m[1]) });
    });
    child.stderr.on('data', (c) => { out += c; });
    child.on('exit', (code) => done({ code }));
  });

  it('refuses to start without a launch token', async () => {
    const { code, out } = await start({});
    expect(code).toBe(1);
    expect(out).toMatch(/needs CONTESORA_DESK_TOKEN/);
  }, 40_000);

  it('runs on a database inside itself, on this computer only, and answers Desk', async () => {
    const { port, child, out, output } = await start({ CONTESORA_DESK_TOKEN: TOKEN });
    try {
      expect(port, out).toBeGreaterThan(0);
      const base = `http://127.0.0.1:${port}`;
      expect((await fetch(`${base}/api/stories`)).status).toBe(401);
      const made = await fetch(`${base}/api/stories`, {
        method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'A universe in Desk', type: 'universe' }),
      });
      expect(made.status).toBe(201);
      const list = await (await fetch(`${base}/api/stories`, { headers: { authorization: `Bearer ${TOKEN}` } })).json();
      expect(list.map((s) => s.title)).toContain('A universe in Desk');
      expect(output()).toMatch(/request sweep: off until an agent is chosen in Contesora Desk/);
    } finally {
      child.kill();
    }
  }, 60_000);
});

describe('the author’s agent in Desk', () => {
  const start = (env) => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../index.js')], {
      env: {
        PATH: process.env.PATH, HOME: process.env.HOME, CONTESORA_PROFILE: 'desk', PORT: '0',
        CONTESORA_DATABASE_URL: 'pglite:memory', CONTESORA_DESK_TOKEN: TOKEN, ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const done = (port) => { clearTimeout(timer); resolve({ port, child, output: () => out }); };
    const timer = setTimeout(() => done(null), 30_000);
    child.stdout.on('data', (c) => { out += c; const m = out.match(/running on http:\/\/127\.0\.0\.1:(\d+)/); if (m) done(Number(m[1])); });
    child.stderr.on('data', (c) => { out += c; });
    child.on('exit', () => done(null));
  });

  it('says requests are waiting when no agent is chosen, and answers them and Collaborate in place once one is', async () => {
    const { mkdtemp, writeFile, chmod, rm } = await import('node:fs/promises');
    const os = await import('node:os');
    const bin = await mkdtemp(path.join(os.tmpdir(), 'desk-agent-'));
    const standIn = path.join(bin, 'claude');
    await writeFile(standIn, `#!${process.execPath}
let p = ''; process.stdin.on('data', (c) => { p += c; }).on('end', () => {
  if (p.includes('What drives her?')) return process.stdout.write('She counts coastlines.');
  process.stdout.write(JSON.stringify({ motivation: 'to finish the map' }));
});
`);
    await chmod(standIn, 0o755);
    const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
    const call = (base, p, body) => fetch(`${base}${p}`, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers }).then(async (r) => ({ status: r.status, body: await r.json() }));

    // No agent yet: a request waits, and the app is told so.
    const idle = await start({});
    try {
      const base = `http://127.0.0.1:${idle.port}`;
      const universe = (await call(base, '/api/stories', { title: 'Salt Road', type: 'universe' })).body.id;
      const character = (await call(base, '/api/characters', { projectId: universe, name: 'Wren Saltmarsh' })).body.id;
      await call(base, '/api/generated-drafts', { projectId: universe, artifactType: 'character_canon_request', payload: { characterId: character, fields: ['motivation'] } });
      expect((await call(base, '/api/desk/status')).body).toEqual({ agent: null, waiting: 1 });
    } finally {
      idle.child.kill();
    }

    // With the author's agent chosen, at answer only.
    const agent = JSON.stringify({ name: 'claude', path: standIn, reach: 'answer', model: null });
    const busy = await start({ CONTESORA_DESK_AGENT: agent });
    try {
      const base = `http://127.0.0.1:${busy.port}`;
      const universe = (await call(base, '/api/stories', { title: 'Salt Road', type: 'universe' })).body.id;
      const character = (await call(base, '/api/characters', { projectId: universe, name: 'Wren Saltmarsh' })).body.id;
      const filed = (await call(base, '/api/generated-drafts', { projectId: universe, artifactType: 'character_canon_request', payload: { characterId: character, fields: ['motivation'] } })).body;
      let read = null;
      for (let i = 0; i < 60 && !read?.payload?.proposed; i += 1) {
        await new Promise((r) => setTimeout(r, 250));
        read = (await call(base, `/api/generated-drafts/${filed.id}`)).body;
      }
      expect(read.payload.proposed).toEqual({ motivation: 'to finish the map' });
      expect(read.modelName ?? read.model_name ?? '').toMatch(/Claude Code \(answer only\)/);
      const asked = await call(base, '/api/collaborate/ask', { kind: 'character', id: character, question: 'What drives her?' });
      expect(asked).toEqual({ status: 200, body: { answer: 'She counts coastlines.' } });
      expect((await call(base, '/api/desk/status')).body).toEqual({ agent: { name: 'claude', reach: 'answer', label: 'Claude Code (answer only)' }, waiting: 0 });
      expect(busy.output()).not.toMatch(/request sweep: off/);
    } finally {
      busy.child.kill();
      await rm(bin, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('printing in Desk', () => {
  it('asks Desk for the PDF over its channel, and removes Desk’s file once read', async () => {
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const { existsSync } = await import('node:fs');
    const os = await import('node:os');
    const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../index.js')], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, CONTESORA_PROFILE: 'desk', PORT: '0', CONTESORA_DATABASE_URL: 'pglite:memory', CONTESORA_DESK_TOKEN: TOKEN },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const asked = [];
    let written = null;
    // The test plays Desk: it "renders" by writing a PDF of its own into a folder of its own.
    child.on('message', async (message) => {
      if (message.type !== 'pdf:render') return;
      asked.push(message.url);
      const dir = await mkdtemp(path.join(os.tmpdir(), 'contesora-pdf-'));
      written = path.join(dir, 'print.pdf');
      await writeFile(written, '%PDF-1.7 stand-in');
      child.send({ type: 'pdf:done', id: message.id, file: written });
    });
    try {
      const port = await new Promise((resolve) => {
        let out = '';
        child.stdout.on('data', (c) => { out += c; const m = out.match(/running on http:\/\/127\.0\.0\.1:(\d+)/); if (m) resolve(Number(m[1])); });
      });
      const base = `http://127.0.0.1:${port}`;
      const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
      const post = async (p, body) => (await fetch(`${base}${p}`, { method: 'POST', headers, body: JSON.stringify(body) })).json();
      expect(await (await fetch(`${base}/api/derivatives/pdf`, { headers })).json()).toEqual({ available: true });
      const universe = (await post('/api/stories', { title: 'Salt Road', type: 'universe' })).id;
      const work = (await post('/api/derivatives', { projectId: universe, type: 'story', title: 'The Survey' })).id;
      const pdf = await fetch(`${base}/api/derivatives/surface/${work}/pdf?scope=story`, { headers });
      expect(pdf.status).toBe(200);
      expect(pdf.headers.get('content-type')).toBe('application/pdf');
      expect(await pdf.text()).toBe('%PDF-1.7 stand-in');
      // The print view is Desk's own server, at the root, not the operator's /storytime.
      expect(asked).toEqual([`${base}/universes/${universe}/read/${work}/print?scope=story`]);
      expect(existsSync(path.dirname(written))).toBe(false);
    } finally {
      child.kill();
    }
  }, 60_000);
});
