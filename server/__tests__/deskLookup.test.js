/**
 * Reading the universe, for the author's agent (docs/desk-first-version-plan.md,
 * step 3.2): Desk's lookup routes (server/deskLookup.js) and the MCP server
 * that hands them to an agent as tools (server/mcpUniverse.js), against a real
 * desk server on a database in memory.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = import.meta.dirname;
const TOKEN = 'lookup-token-'.padEnd(48, 'y');
let server; let origin; let universe; let character; let work;
const scratch = mkdtempSync(path.join(tmpdir(), 'desk-lookup-'));

const call = async (p, { body, method = body ? 'POST' : 'GET', token = TOKEN } = {}) => {
  const r = await fetch(`${origin}${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

beforeAll(async () => {
  server = spawn(process.execPath, [path.resolve(here, '../index.js')], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CONTESORA_PROFILE: 'desk', PORT: '0', CONTESORA_DATABASE_URL: 'pglite:memory', CONTESORA_DESK_TOKEN: TOKEN },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  origin = await new Promise((resolve) => {
    let out = '';
    server.stdout.on('data', (c) => { out += c; const m = out.match(/running on (http:\/\/127\.0\.0\.1:\d+)/); if (m) resolve(m[1]); });
  });
  universe = (await call('/api/stories', { body: { title: 'Salt Road', type: 'universe' } })).body.id;
  character = (await call('/api/characters', { body: {
    projectId: universe, name: 'Wren Saltmarsh', role: 'Cartographer',
    background: 'Her older sister, Ada Thornquist, keeps the lighthouse at Gull\'s Reach.',
  } })).body.id;
  await call('/api/characters', { body: { projectId: universe, name: 'Tobias Venn', role: 'Harbourmaster' } });
  work = (await call('/api/derivatives', { body: { projectId: universe, type: 'story', title: 'The Survey' } })).body.id;
  for (const [title, content] of [['Low Tide', 'Wren counted her steps across the flats.'], ['The Lamp', 'The lighthouse lamp turned all night.']]) {
    const part = (await call(`/api/derivatives/surface/${work}/parts`, { body: { title } })).body.id;
    await call(`/api/derivatives/surface/${part}`, { method: 'PATCH', body: { content } });
  }
}, 60_000);

afterAll(() => {
  server?.kill();
  rmSync(scratch, { recursive: true, force: true });
});

describe('the lookup routes', () => {
  it('answer only Desk', async () => {
    expect((await call('/api/desk/lookup/universes', { token: 'wrong' })).status).toBe(401);
  });

  it('list the universes, and what each holds', async () => {
    const { body } = await call('/api/desk/lookup/universes');
    expect(body.text).toMatch(/Salt Road \(id [\w-]+\): 2 characters, 0 places, 1 works/);
  });

  it('find records by every word, in their fields and in the prose, with a universe by title', async () => {
    const sister = (await call(`/api/desk/lookup/search?q=${encodeURIComponent("Wren's sister")}&universe=Salt%20Road`)).body;
    expect(sister.results.map((r) => [r.kind, r.name])).toEqual([['character', 'Wren Saltmarsh']]);
    expect(sister.text).toMatch(/Ada Thornquist/);
    expect(sister.text).not.toMatch(/\[\]/);
    const lamp = (await call('/api/desk/lookup/search?q=lamp&kind=work')).body;
    expect(lamp.results.map((r) => r.name)).toEqual(['The Lamp']);
    expect((await call('/api/desk/lookup/search?q=kraken')).body.text).toMatch(/Nothing recorded matches "kraken"/);
    expect((await call('/api/desk/lookup/search?q=wren&universe=Nowhere')).status).toBe(404);
  });

  it('read a record, and the names of everything in a universe', async () => {
    const record = (await call(`/api/desk/lookup/record/character/${character}`)).body.text;
    expect(record).toMatch(/^Character: Wren Saltmarsh\nRole: Cartographer\nHistory: Her older sister, Ada Thornquist/);
    const index = (await call('/api/desk/lookup/index/Salt%20Road')).body.text;
    expect(index).toMatch(/Characters: Tobias Venn \(Harbourmaster\); Wren Saltmarsh \(Cartographer\)/);
    expect((await call('/api/desk/lookup/record/character/nobody')).status).toBe(404);
  });

  it('read a work’s prose, all of it or one part', async () => {
    const all = (await call(`/api/desk/lookup/work/${work}`)).body;
    expect(all.text).toMatch(/## 1\. Low Tide\n\nWren counted her steps[\s\S]*## 2\. The Lamp\n\nThe lighthouse lamp/);
    const one = (await call(`/api/desk/lookup/work/${work}?part=2`)).body.text;
    expect(one).toMatch(/The Lamp/);
    expect(one).not.toMatch(/Low Tide/);
    expect((await call(`/api/desk/lookup/work/${work}?part=9`)).status).toBe(404);
  });
});

describe('the universe as MCP tools', () => {
  const connect = (token = TOKEN) => {
    const config = path.join(scratch, `config-${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(config, JSON.stringify({ origin, token }), { mode: 0o600 });
    const child = spawn(process.execPath, [path.resolve(here, '../mcpUniverse.js'), '--config', config], { stdio: ['pipe', 'pipe', 'inherit'] });
    let buffer = '';
    const waiting = new Map();
    child.stdout.on('data', (c) => {
      buffer += c;
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) {
        const message = JSON.parse(buffer.slice(0, i));
        buffer = buffer.slice(i + 1);
        waiting.get(message.id)?.(message);
      }
    });
    let n = 0;
    const ask = (method, params) => new Promise((resolve) => {
      n += 1;
      waiting.set(n, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`);
    });
    return { ask, notify: (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`), close: () => child.stdin.end() };
  };

  it('introduces itself, lists read-only tools, and answers through Desk', async () => {
    const mcp = connect();
    const hello = await mcp.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(hello.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'contesora' } });
    mcp.notify('notifications/initialized');
    const { result } = await mcp.ask('tools/list', {});
    expect(result.tools.map((t) => t.name)).toEqual(['list_universes', 'search', 'read_record', 'read_work', 'canon_index']);
    expect(result.tools.every((t) => t.annotations.readOnlyHint && t.inputSchema.type === 'object')).toBe(true);
    const found = await mcp.ask('tools/call', { name: 'search', arguments: { query: 'lighthouse sister' } });
    expect(found.result).toMatchObject({ isError: false });
    expect(found.result.content[0].text).toMatch(/Wren Saltmarsh/);
    const prose = await mcp.ask('tools/call', { name: 'read_work', arguments: { id: work, part: 1 } });
    expect(prose.result.content[0].text).toMatch(/Wren counted her steps/);
    expect((await mcp.ask('ping', {})).result).toEqual({});
    expect((await mcp.ask('resources/list', {})).error.code).toBe(-32601);
    mcp.close();
  });

  it('agrees on an older protocol, and says so when Desk refuses it or a tool is unknown', async () => {
    const mcp = connect('not-this-launch');
    expect((await mcp.ask('initialize', { protocolVersion: '2024-11-05' })).result.protocolVersion).toBe('2024-11-05');
    const refused = await mcp.ask('tools/call', { name: 'list_universes', arguments: {} });
    expect(refused.result.isError).toBe(true);
    expect((await mcp.ask('tools/call', { name: 'delete_everything', arguments: {} })).result).toMatchObject({ isError: true });
    mcp.close();
  });
});
