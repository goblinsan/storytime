/**
 * The database under Contesora Desk (docs/desk-first-version-plan.md, 1.3):
 * where its schema stands, what Desk's server does about it on start, and the
 * command Desk runs when the author says to update it.
 */
import { execFile, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { deskStartup } from '../deskDatabase.js';

const here = import.meta.dirname;
const MIGRATIONS = path.resolve(here, '../migrations');
const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
const testPostgres = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
const scratch = mkdtempSync(path.join(tmpdir(), 'desk-db-test-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const cleanEnv = (extra) => {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, ...extra };
  return env;
};

/** Runs `node server/database.js <command>`; resolves with its JSON and exit code. */
const database = (command, env) => new Promise((resolve) => {
  execFile(process.execPath, [path.resolve(here, '../database.js'), command], { env: cleanEnv(env), timeout: 60_000 }, (error, stdout, stderr) => {
    const line = stdout.trim().split('\n').at(-1) || '{}';
    resolve({ code: error ? error.code : 0, result: JSON.parse(line), raw: stdout + stderr });
  });
});

/** Starts the desk server; resolves when it listens or exits. */
const startDesk = (env) => new Promise((resolve) => {
  const child = spawn(process.execPath, [path.resolve(here, '../index.js')], {
    env: cleanEnv({ CONTESORA_PROFILE: 'desk', PORT: '0', CONTESORA_DESK_TOKEN: 'x'.repeat(40), ...env }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  const done = (result) => { clearTimeout(timer); child.kill(); resolve({ ...result, out }); };
  const timer = setTimeout(() => done({ timedOut: true }), 45_000);
  child.stdout.on('data', (c) => { out += c; if (/running on http:\/\/127\.0\.0\.1:\d+/.test(out)) done({ listening: true }); });
  child.stderr.on('data', (c) => { out += c; });
  child.on('exit', (code) => done({ code }));
});

describe('what Desk’s server does on start', () => {
  it('refuses a database a newer Contesora made, whoever owns it', () => {
    for (const kind of ['pglite', 'postgres']) {
      const decision = deskStartup({ kind, state: 'ahead', pending: [], unknown: ['900_future.sql'] });
      expect(decision.action).toBe('refuse');
      expect(decision.message).toMatch(/newer Contesora.*900_future\.sql.*Update Contesora Desk/);
    }
  });

  it('sets up and updates its own database, and never changes the author’s Postgres unasked', () => {
    expect(deskStartup({ kind: 'pglite', state: 'empty', pending: files })).toEqual({ action: 'migrate' });
    expect(deskStartup({ kind: 'pglite', state: 'behind', pending: ['052_x.sql'] })).toEqual({ action: 'migrate' });
    expect(deskStartup({ kind: 'postgres', state: 'current' })).toEqual({ action: 'start' });
    expect(deskStartup({ kind: 'postgres', state: 'empty', pending: files }).message).toMatch(/no Contesora database yet/);
    expect(deskStartup({ kind: 'postgres', state: 'behind', pending: ['052_x.sql', '053_y.sql'] }).message)
      .toMatch(/behind this Contesora Desk by 2 updates \(052_x\.sql, \.\.\.\)/);
  });
});

describe('the database command', () => {
  it('reports a new database as empty, sets it up when asked, and then reports it current', async () => {
    const folder = path.join(scratch, 'fresh');
    const status = await database('status', { CONTESORA_DATABASE_DIR: folder });
    expect(status.result).toMatchObject({ kind: 'pglite', state: 'empty', unknown: [] });
    expect(status.result.pending).toEqual(files);
    const migrated = await database('migrate', { CONTESORA_DATABASE_DIR: folder });
    expect(migrated.result).toMatchObject({ state: 'current', was: 'empty', applied: files.length, pending: [] });
  }, 120_000);

  it('brings a database a step behind up to date', async () => {
    const folder = path.join(scratch, 'behind');
    const older = path.join(scratch, 'older-migrations');
    cpSync(MIGRATIONS, older, { recursive: true });
    rmSync(path.join(older, files.at(-1)));
    await database('migrate', { CONTESORA_DATABASE_DIR: folder, CONTESORA_MIGRATIONS_DIR: older });
    const status = await database('status', { CONTESORA_DATABASE_DIR: folder });
    expect(status.result).toMatchObject({ state: 'behind', pending: [files.at(-1)] });
    const migrated = await database('migrate', { CONTESORA_DATABASE_DIR: folder });
    expect(migrated.result).toMatchObject({ state: 'current', was: 'behind', applied: 1 });
  }, 120_000);

  it('never touches a database a newer Contesora made', async () => {
    const folder = path.join(scratch, 'ahead');
    const newer = path.join(scratch, 'newer-migrations');
    cpSync(MIGRATIONS, newer, { recursive: true });
    writeFileSync(path.join(newer, '999_from_the_future.sql'), 'CREATE TABLE from_the_future (id TEXT);');
    await database('migrate', { CONTESORA_DATABASE_DIR: folder, CONTESORA_MIGRATIONS_DIR: newer });
    const status = await database('status', { CONTESORA_DATABASE_DIR: folder });
    expect(status.result).toMatchObject({ state: 'ahead', unknown: ['999_from_the_future.sql'] });
    const refused = await database('migrate', { CONTESORA_DATABASE_DIR: folder });
    expect(refused.code).toBe(2);
    expect(refused.result.error).toMatch(/newer Contesora; it was not changed/);
    // And Desk's server will not open it.
    const started = await startDesk({ CONTESORA_DATABASE_DIR: folder });
    expect(started.code).toBe(1);
    expect(started.out).toMatch(/made by a newer Contesora/);
  }, 120_000);

  it('says when a database cannot be reached, without printing the connection string', async () => {
    const { code, result, raw } = await database('status', { CONTESORA_DATABASE_URL: 'postgres://someone:sekrit-password@127.0.0.1:1/nowhere' });
    expect(code).toBe(3);
    expect(result.state).toBe('unreachable');
    expect(raw).not.toContain('sekrit-password');
  }, 60_000);
});

describe.skipIf(!testPostgres || testPostgres.startsWith('pglite:'))('the author’s own Postgres', () => {
  it('is refused, and left as it was, when it is behind', async () => {
    const newer = path.join(scratch, 'one-more');
    cpSync(MIGRATIONS, newer, { recursive: true });
    writeFileSync(path.join(newer, '999_not_yet.sql'), 'CREATE TABLE not_yet (id TEXT);');
    const started = await startDesk({ CONTESORA_DATABASE_URL: testPostgres, CONTESORA_MIGRATIONS_DIR: newer });
    expect(started.code).toBe(1);
    expect(started.out).toMatch(/behind this Contesora Desk by 1 update \(999_not_yet\.sql\)/);
    const { result } = await database('status', { CONTESORA_DATABASE_URL: testPostgres });
    expect(result.state).toBe('current');
  }, 90_000);

  it('is updated once, however many updaters run at the same time', async () => {
    const schema = `desk_race_${process.pid}`;
    const pg = (await import('pg')).default;
    const admin = new pg.Client({ connectionString: testPostgres });
    await admin.connect();
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const url = new URL(testPostgres);
      url.searchParams.set('options', `-c search_path=${schema}`);
      const racers = await Promise.all([1, 2, 3].map(() => database('migrate', { CONTESORA_DATABASE_URL: url.toString() })));
      for (const racer of racers) expect(racer.code, racer.raw).toBe(0);
      const applied = await admin.query(`SELECT count(*)::int AS n FROM ${schema}.schema_migrations`);
      expect(applied.rows[0].n).toBe(files.length);
      expect(racers.reduce((n, r) => n + r.result.applied, 0)).toBeGreaterThan(0);
    } finally {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  }, 180_000);
});
