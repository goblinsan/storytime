/**
 * Setup, end to end (docs/desk-first-version-plan.md, step 2.2), with the real
 * app in smoke mode: nothing on screen, no menu-bar icon.
 *
 *   cd desk && npm run stage && node --env-file=../.env.test test/setup.mjs
 *
 * - On this Mac: first run starts nothing until a choice is made; the choice
 *   makes a universe that is still there when Desk starts again.
 * - My Postgres (the test database): tested, saved, and Desk reads and writes
 *   the same data the server does.
 * - My Postgres, empty: Desk asks, and sets it up only when told to.
 * - Away from my Postgres: a copy is taken, worked on, and brought back.
 * - Pictures in object storage (a stand-in): tested by writing a file.
 * - A wrong connection string, and refused object storage keys: said plainly,
 *   nothing saved.
 * CONTESORA_DESK_BINARY tests a packaged app instead of the development copy.
 */
import { execFile } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from '../../node_modules/pg/lib/index.js';

const desk = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const postgres = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!postgres || postgres.startsWith('pglite:')) throw new Error('Run with the test Postgres: node --env-file=../.env.test test/setup.mjs');
const homes = mkdtempSync(path.join(tmpdir(), 'desk-setup-'));
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); console.log(`${ok ? '  ok ' : 'FAIL '} ${what}`); };

const run = (env) => new Promise((resolve) => {
  const packaged = process.env.CONTESORA_DESK_BINARY;
  const bin = packaged || path.join(desk, 'node_modules', '.bin', 'electron');
  execFile(bin, packaged ? [] : ['.'], {
    cwd: desk, timeout: 180_000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, CONTESORA_DESK_SMOKE: '1', ...env },
  }, (error, stdout) => {
    const text = String(stdout);
    let report = {};
    try { report = JSON.parse(text.slice(text.indexOf('{\n'), text.lastIndexOf('}') + 1)); } catch { report = { failures: [text.slice(-400)] }; }
    resolve({ code: error ? error.code : 0, report });
  });
});

// A stand-in for object storage: one bucket, one key.
const objects = new Map();
const s3 = http.createServer((req, res) => {
  const key = String(req.headers.authorization ?? '').match(/Credential=([^/]+)\//)?.[1];
  if (key !== 'DESK-KEY') { res.writeHead(403).end(); return; }
  const [, bucket, ...rest] = new URL(req.url, 'http://s3').pathname.split('/');
  if (bucket !== 'desk-pictures') { res.writeHead(404).end(); return; }
  if (req.method === 'PUT') { req.resume().on('end', () => { objects.set(rest.join('/'), true); res.writeHead(200).end(); }); return; }
  res.writeHead(objects.has(rest.join('/')) ? 200 : 404).end();
});
await new Promise((resolve) => s3.listen(0, '127.0.0.1', resolve));
const s3Settings = (secretKey = 'DESK-KEY') => ({
  CONTESORA_DESK_SMOKE_S3_ENDPOINT: `http://127.0.0.1:${s3.address().port}`,
  CONTESORA_DESK_SMOKE_S3_BUCKET: 'desk-pictures',
  CONTESORA_DESK_SMOKE_S3_KEY: secretKey,
  CONTESORA_DESK_SMOKE_S3_SECRET: 'desk-secret',
});

const admin = new pg.Client({ connectionString: postgres });
await admin.connect();
const schema = `desk_setup_${process.pid}`;
const awaySchema = `desk_away_${process.pid}`;
const title = (what) => `Desk setup ${what} ${process.pid}`;
try {
  console.log('On this Mac');
  const mac = path.join(homes, 'mac');
  const a = await run({ CONTESORA_DESK_SMOKE_HOME: mac, CONTESORA_DESK_SMOKE_SETUP: 'local', CONTESORA_DESK_SMOKE_TITLE: title('local') });
  expect(a.report.before?.started === false && /Choose where your universe lives/.test(a.report.before?.status), 'first run starts nothing, and asks where the universe lives');
  expect(a.code === 0 && a.report.found && a.report.env?.database === 'folder', `choosing On this Mac starts it, and a universe is made (${a.report.failures})`);
  const b = await run({ CONTESORA_DESK_SMOKE_HOME: mac, CONTESORA_DESK_SMOKE_SETUP: 'keep', CONTESORA_DESK_SMOKE_TITLE: title('local') });
  expect(b.code === 0 && b.report.before?.started && b.report.found, `the universe is still there when Desk starts again (${b.report.failures})`);

  console.log('My Postgres');
  const c = await run({ CONTESORA_DESK_SMOKE_HOME: path.join(homes, 'pg'), CONTESORA_DESK_SMOKE_SETUP: 'postgres', CONTESORA_DESK_SMOKE_SETUP_URL: postgres, CONTESORA_DESK_SMOKE_TITLE: title('postgres') });
  expect(c.report.tested?.ok && c.report.tested?.state === 'current', 'the test database is tested, and found current');
  expect(c.code === 0 && c.report.found && c.report.env?.database === 'postgres', `Desk starts on it (${c.report.failures})`);
  const inPostgres = await admin.query('SELECT count(*)::int AS n FROM stories WHERE title = $1', [title('postgres')]);
  expect(inPostgres.rows[0].n === 1, 'the universe Desk made is in that Postgres, where the server reads it');
  expect(c.report.storage?.postgres?.host && !JSON.stringify(c.report.storage).includes(new URL(postgres).password || '\u0000'), 'Desk describes the Postgres without its password');

  console.log('My Postgres, empty');
  await admin.query(`CREATE SCHEMA ${schema}`);
  const empty = new URL(postgres);
  empty.searchParams.set('options', `-c search_path=${schema}`);
  const d = await run({ CONTESORA_DESK_SMOKE_HOME: path.join(homes, 'empty'), CONTESORA_DESK_SMOKE_SETUP: 'postgres', CONTESORA_DESK_SMOKE_SETUP_URL: empty.toString(), CONTESORA_DESK_SMOKE_TITLE: title('empty') });
  expect(d.report.tested?.state === 'empty' && d.report.saved?.ask?.state === 'empty' && d.report.saved?.started === false, 'an empty Postgres is not touched until the author says so');
  expect(d.code === 0 && d.report.updated?.started && d.report.found, `told to, Desk sets it up and starts on it (${d.report.failures})`);

  console.log('Away from my Postgres');
  await admin.query(`CREATE SCHEMA ${awaySchema}`);
  const awayHome = new URL(postgres);
  awayHome.searchParams.set('options', `-c search_path=${awaySchema}`);
  const k = await run({ CONTESORA_DESK_SMOKE_HOME: path.join(homes, 'away'), CONTESORA_DESK_SMOKE_SETUP: 'away', CONTESORA_DESK_SMOKE_SETUP_URL: awayHome.toString(), CONTESORA_DESK_SMOKE_TITLE: title('away') });
  expect(k.report.taken?.ok && k.report.whileAway?.database === 'folder' && k.report.whileAway?.found && k.report.whileAway?.storage?.away?.universes === 1,
    `taking a copy puts Contesora on it, with the universe in it (${k.report.failures}; ${JSON.stringify(k.report.taken)})`);
  expect(k.report.brought?.ok && k.report.env?.database === 'postgres' && !k.report.storage?.away, `bringing it back puts Contesora on the Postgres again (${JSON.stringify(k.report.broughtSaid)})`);
  const madeAway = await admin.query(`SELECT c.name FROM ${awaySchema}.characters c JOIN ${awaySchema}.stories s ON s.id = c.project_id WHERE s.title = $1`, [title('away')]);
  expect(madeAway.rows.some((r) => r.name === 'Made on vacation'), 'what was made on the copy is in the Postgres');

  console.log('Pictures in object storage');
  const e = await run({ CONTESORA_DESK_SMOKE_HOME: path.join(homes, 's3'), CONTESORA_DESK_SMOKE_SETUP: 'local', CONTESORA_DESK_SMOKE_TITLE: title('s3'), ...s3Settings() });
  expect(e.code === 0 && e.report.env?.pictures === 's3' && objects.has('media/.contesora-desk-check'), `object storage is tested by writing a file, and used (${e.report.failures})`);

  console.log('Your agent');
  const tools = path.join(homes, 'tools');
  const { mkdirSync, writeFileSync, chmodSync } = await import('node:fs');
  mkdirSync(tools);
  writeFileSync(path.join(tools, 'claude'), `#!${process.execPath}
const args = process.argv.slice(2).join(' ');
let p = ''; process.stdin.on('data', (c) => { p += c; }).on('end', () => {
  if (p.includes('Reply with exactly one word: ready')) return process.stdout.write('ready');
  if (p.includes('What drives her?')) return process.stdout.write('She counts coastlines. [' + (args.includes('--allowedTools') ? 'lookup' : 'answer') + ']');
  process.stdout.write(JSON.stringify({ motivation: 'to finish the map' }));
});
`);
  chmodSync(path.join(tools, 'claude'), 0o755);
  const h = await run({
    CONTESORA_DESK_SMOKE_HOME: path.join(homes, 'agent'), CONTESORA_DESK_SMOKE_SETUP: 'local', CONTESORA_DESK_SMOKE_TITLE: title('agent'),
    CONTESORA_DESK_TOOL_PATHS: tools, CONTESORA_DESK_SMOKE_AGENT_SETUP: 'claude:lookup',
  });
  expect(h.report.statusBefore?.agent === null, 'before an agent is chosen, the app is told nothing answers');
  expect(h.code === 0 && h.report.answered?.motivation === 'to finish the map', `once one is set up, a request is answered in place (${h.report.failures})`);
  expect(h.report.asked?.answer === 'She counts coastlines. [lookup]', `and a Collaborate question, at the reach chosen (${JSON.stringify(h.report.asked)})`);
  expect(h.report.statusAfter?.agent?.label === 'Claude Code (look things up)' && h.report.statusAfter?.waiting === 0, 'the app is told which agent answers, and nothing waits');
  expect(h.report.agents?.includes('claude:ready:answering') && h.report.agents?.includes('antigravity:missing'), `Desk lists the agents as they stand (${h.report.agents})`);

  console.log('Mistakes');
  const f = await run({ CONTESORA_DESK_SMOKE_HOME: path.join(homes, 'bad-pg'), CONTESORA_DESK_SMOKE_SETUP: 'postgres', CONTESORA_DESK_SMOKE_SETUP_URL: 'postgres://nobody:nothing@127.0.0.1:1/none', CONTESORA_DESK_SMOKE_TITLE: 'x' });
  expect(f.code === 1 && /Could not open it/.test(f.report.failures?.join(' ')), 'a Postgres that cannot be reached is said plainly');
  const g = await run({ CONTESORA_DESK_SMOKE_HOME: path.join(homes, 'bad-s3'), CONTESORA_DESK_SMOKE_SETUP: 'local', CONTESORA_DESK_SMOKE_TITLE: 'x', ...s3Settings('WRONG') });
  expect(g.code === 1 && /keys were refused/.test(g.report.failures?.join(' ')), 'refused object storage keys are said plainly');
} finally {
  await admin.query('DELETE FROM stories WHERE title = $1', [title('postgres')]).catch(() => {});
  await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
  await admin.query(`DROP SCHEMA IF EXISTS ${awaySchema} CASCADE`).catch(() => {});
  await admin.end();
  s3.close();
  rmSync(homes, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\nDesk setup FAILED:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('\nDesk setup passed.');
