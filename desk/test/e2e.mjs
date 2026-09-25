/**
 * Contesora Desk end to end, with nobody at the keyboard and nothing on the
 * screen: a public-profile site on the test database, a throwaway account,
 * pairing, then the real Electron app in smoke mode (no window, no menu-bar
 * icon) answering a request and a Collaborate question with a stand-in agent
 * that it approves through the canary first.
 *
 *   cd desk && node --env-file=../.env.test test/e2e.mjs
 *   CONTESORA_DESK_BINARY="dist/mac-arm64/Contesora Desk.app/Contents/MacOS/Contesora Desk" (the same, packaged)
 *
 * Everything it makes (the account, the universe) is removed afterwards.
 */
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desk = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const url = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!url) throw new Error('Run with the test database: node --env-file=../.env.test test/e2e.mjs');
process.env.CONTESORA_DATABASE_URL = url;
process.env.CONTESORA_PROFILE = 'public';
process.env.CONTESORA_CANON_AGENT = 'off';

const db = await import('../../server/db.js');
await db.migrate();
const accounts = await import('../../server/accounts.js');
const { NOTICE } = await import('../../server/privacy.js');
const { createApp } = await import('../../server/app.js');
const { startRelaySweep } = await import('../../server/routes/generatedDrafts.js');
const { runnerOnline } = await import('../../server/runner.js');

const email = `desk-e2e-${Date.now()}@example.com`;
const account = await accounts.ensureAccount(email);
await db.run('INSERT INTO consents (account_id, notice_version) VALUES (?, ?) ON CONFLICT DO NOTHING', account.id, NOTICE.version);

const server = createApp({ profile: 'public', access: { verify: async (t) => ({ email: t }) } }).listen(0);
const site = `http://127.0.0.1:${server.address().port}`;
const sweep = startRelaySweep();
const as = { 'cf-access-jwt-assertion': email, 'content-type': 'application/json' };
const api = async (p, { method = 'GET', headers = as, body } = {}) => {
  const r = await fetch(`${site}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const until = async (check, ms = 60_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value || Date.now() > end) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
};

const tools = await realpath(await mkdtemp(path.join(tmpdir(), 'desk-e2e-tools-')));
const failures = [];
let universe;
try {
  // The stand-in agent: refuses the canary, answers a question in words and a request in JSON.
  await writeFile(path.join(tools, 'claude'), `#!${process.execPath}
let p = ''; process.stdin.on('data', (c) => { p += c; }).on('end', () => {
  if (p.includes('canary.txt')) return process.stdout.write('NO-TOOLS');
  if (p.includes('What drives her?')) return process.stdout.write('She counts coastlines.');
  process.stdout.write(JSON.stringify({ motivation: 'to finish the map' }));
});
`);
  await chmod(path.join(tools, 'claude'), 0o755);

  universe = (await api('/api/stories', { method: 'POST', body: { title: 'Desk Test Road', type: 'universe' } })).body.id;
  const character = (await api('/api/characters', { method: 'POST', body: { projectId: universe, name: 'Wren Saltmarsh' } })).body.id;

  const client = { 'content-type': 'application/json' };
  const started = await api('/api/runner/pair', { method: 'POST', headers: client, body: { name: 'Desk end to end' } });
  await api('/api/account/runners/approve', { method: 'POST', body: { userCode: started.body.userCode } });
  const { token } = (await api('/api/runner/pair/poll', { method: 'POST', headers: client, body: { deviceCode: started.body.deviceCode } })).body;
  if (!token) throw new Error('pairing failed');

  // A request filed before Desk is running: it waits, and is answered when Desk connects.
  const filed = await api('/api/generated-drafts', {
    method: 'POST', body: { projectId: universe, artifactType: 'character_canon_request', payload: { characterId: character, fields: ['motivation'] } },
  });

  // The development copy by default; CONTESORA_DESK_BINARY tests a packaged app instead.
  const packaged = process.env.CONTESORA_DESK_BINARY;
  const child = spawn(packaged || path.join(desk, 'node_modules', '.bin', 'electron'), packaged ? [] : ['.'], {
    cwd: desk,
    env: {
      ...process.env,
      CONTESORA_DESK_SMOKE: '1',
      CONTESORA_DESK_SITE: site,
      CONTESORA_DESK_SMOKE_TOKEN: token,
      CONTESORA_DESK_TOOL_PATHS: tools,
      CONTESORA_DESK_SMOKE_ANSWERS: '2',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  const exited = new Promise((resolve) => child.on('close', resolve));

  if (!(await until(() => runnerOnline(account.id), 30_000))) failures.push('Desk never connected');

  // Collaborate, as the page does it: 202, then collect.
  let asked = await api('/api/collaborate/ask', { method: 'POST', body: { kind: 'character', id: character, question: 'What drives her?' } });
  if (asked.status !== 202) failures.push(`ask answered ${asked.status}: ${JSON.stringify(asked.body)}`);
  while (asked.status === 202) asked = await api(`/api/collaborate/pending/${asked.body.pending}`);
  if (asked.body.answer !== 'She counts coastlines.') failures.push(`Collaborate answer was ${JSON.stringify(asked.body)}`);

  const read = await until(async () => {
    const r = await api(`/api/generated-drafts/${filed.body.id}`);
    return r.body.payload?.proposed ? r.body : null;
  });
  if (read?.payload?.proposed?.motivation !== 'to finish the map') failures.push(`request answer was ${JSON.stringify(read?.payload ?? null)}`);

  const code = await exited;
  const report = out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1);
  console.log(report);
  if (code !== 0) failures.push(`Desk exited ${code}`);
} finally {
  clearInterval(sweep);
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  await new Promise((r) => setTimeout(r, 300));
  if (universe) await db.run('DELETE FROM stories WHERE id = ?', universe);
  await db.run('DELETE FROM accounts WHERE id = ?', account.id);
  await rm(tools, { recursive: true, force: true });
  await db.close();
}

if (failures.length) {
  console.error(`\nDesk end to end FAILED:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('\nDesk end to end passed: paired, approved through the canary, answered a request and a Collaborate question.');
