import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { env } from './env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// CONTESORA_MIGRATIONS_DIR is for tests that need a database a step behind.
const MIGRATIONS_DIR = env('MIGRATIONS_DIR') ? path.resolve(env('MIGRATIONS_DIR')) : path.join(__dirname, 'migrations');
/** Every migrator takes this lock, so Desk and a deploy updating one database never race. */
const MIGRATION_LOCK = 7_417_001;

/**
 * Where the data is. A Postgres connection string -- the operator's server,
 * Supabase, Neon -- or `pglite:` and a folder: Postgres itself, run inside
 * this process by PGlite, as Contesora Desk keeps a universe on the author's
 * own computer (docs/desk-first-version-plan.md). `pglite:memory` keeps
 * nothing, for tests. CONTESORA_DATABASE_DIR is the same as `pglite:` and it.
 */
const connectionString = env('DATABASE_URL', 'DATABASE_URL')
  ?? (env('DATABASE_DIR') ? `pglite:${env('DATABASE_DIR')}` : undefined);

if (!connectionString) {
  throw new Error(
    'Contesora needs a database: set CONTESORA_DATABASE_URL (or DATABASE_URL), ' +
      'or CONTESORA_DATABASE_DIR for one kept in a folder. ' +
      'STORYTIME_DATABASE_URL is still read while the rename is in progress. ' +
      'There is no silent fallback -- an unset connection used to mean a ' +
      'silently different database, which is worse than not starting.',
  );
}

/**
 * A driver is how the six functions below reach the data. Both answer in the
 * shape `pg` does (`rows`, `rowCount`, 64-bit integers as text), because
 * every route was written against it.
 *
 * - query(sql, params): one statement, `$1` placeholders.
 * - script(sql): a migration file, several statements, no parameters.
 * - exclusive(fn): runs fn(query, script) inside one transaction, with no
 *   other query in between.
 */
function pgDriver(url) {
  const pool = new pg.Pool({ connectionString: url });
  // An idle connection can die under the pool -- the network blinked, the
  // database restarted -- and pg-pool reports that as an 'error' event. Left
  // unheard, Node treats it as fatal and the whole server goes down with one
  // idle socket, which is how the workstation lost its API mid-evening. The
  // pool drops the dead client on its own; all that is owed is a listener.
  pool.on('error', (error) => {
    console.warn(`database: an idle connection was lost (${error.code ?? error.message}); the pool will open another`);
  });
  return {
    kind: 'postgres',
    query: (sql, params) => pool.query(sql, params),
    script: (sql) => pool.query(sql),
    async exclusive(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn((sql, params) => client.query(sql, params), (sql) => client.query(sql));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
    hearsLostConnections: () => pool.listenerCount('error') > 0,
  };
}

/** PostgreSQL type ids whose values pg leaves as text, and so must PGlite: int8 and numeric. */
const AS_TEXT = { 20: (value) => value, 1700: (value) => value };

async function pgliteDriver(where) {
  const { PGlite } = await import('@electric-sql/pglite');
  const memory = where === 'memory' || where === '';
  const db = new PGlite(memory ? 'memory://' : where, { parsers: AS_TEXT });
  await db.waitReady;
  // pg's rowCount: rows changed by a write, rows returned by a read.
  const shaped = (result) => ({ rows: result.rows, rowCount: result.affectedRows || result.rows.length });
  const scriptOn = async (target, sql) => {
    const results = await target.exec(sql);
    return shaped(results.at(-1) ?? { rows: [] });
  };
  return {
    kind: 'pglite',
    memory,
    // One process holds the database, so there is no connection to lose, and
    // PGlite's own lock keeps a transaction from being interleaved with any
    // other query: a query outside it waits until it is done.
    query: async (sql, params) => shaped(await db.query(sql, params)),
    script: (sql) => scriptOn(db, sql),
    exclusive: (fn) => db.transaction((tx) => fn(
      async (sql, params) => shaped(await tx.query(sql, params)),
      (sql) => scriptOn(tx, sql),
    )),
    close: () => db.close(),
    hearsLostConnections: () => true,
  };
}

const driver = connectionString.startsWith('pglite:')
  ? await pgliteDriver(connectionString.slice('pglite:'.length))
  : pgDriver(connectionString);

// better-sqlite3 took ? placeholders; pg takes $1, $2. Rewriting here keeps the
// route modules readable and identical in shape to the queries they replaced.
function positional(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

/** Which kind of database this process is on: 'postgres' or 'pglite'. */
export const databaseKind = () => driver.kind;

export async function all(sql, ...params) {
  const result = await driver.query(positional(sql), params);
  return result.rows;
}

export async function get(sql, ...params) {
  const result = await driver.query(positional(sql), params);
  return result.rows[0] ?? null;
}

export async function run(sql, ...params) {
  const result = await driver.query(positional(sql), params);
  return { changes: result.rowCount };
}

const migrationFiles = () => fs.readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql')).sort();

/** Migration files not yet applied, in order. Empty when the schema is current. */
export async function pendingMigrations() {
  const files = migrationFiles();
  const applied = await driver.query(
    'SELECT name FROM schema_migrations WHERE name = ANY($1)',
    [files],
  ).catch((error) => {
    if (error.code === '42P01') return { rows: [] }; // no schema_migrations table: nothing applied
    throw error;
  });
  const done = new Set(applied.rows.map((row) => row.name));
  return files.filter((name) => !done.has(name));
}

/**
 * Where the schema stands against this build:
 * - `empty`: no Contesora schema at all (a new database);
 * - `current`: every migration here is applied, and nothing else;
 * - `behind`: some here are not applied yet (`pending`);
 * - `ahead`: it has migrations this build does not know (`unknown`): a newer
 *   Contesora made it, and this one would answer wrongly.
 */
export async function databaseStatus() {
  const files = migrationFiles();
  const applied = await driver.query('SELECT name FROM schema_migrations ORDER BY name').catch((error) => {
    if (error.code === '42P01') return null; // no schema_migrations table: nothing applied
    throw error;
  });
  if (!applied || applied.rows.length === 0) return { kind: driver.kind, state: 'empty', pending: files, unknown: [] };
  const done = new Set(applied.rows.map((row) => row.name));
  const known = new Set(files);
  const pending = files.filter((name) => !done.has(name));
  const unknown = [...done].filter((name) => !known.has(name)).sort();
  const state = unknown.length ? 'ahead' : pending.length ? 'behind' : 'current';
  return { kind: driver.kind, state, pending, unknown };
}

export async function migrate() {
  // Under the lock too: two migrators creating the table at once collide even
  // with IF NOT EXISTS (Postgres checks, then creates).
  await driver.exclusive(async (query) => {
    await query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    await query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  });

  for (const name of migrationFiles()) {
    const applied = await driver.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name]);
    if (applied.rowCount > 0) continue;

    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8');
    try {
      await driver.exclusive(async (query, script) => {
        // Another migrator (a deploy, another Desk) may have applied it while
        // this one waited for the lock: look again under it.
        await query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
        const now = await query('SELECT 1 FROM schema_migrations WHERE name = $1', [name]);
        if (now.rowCount > 0) return;
        await script(sql);
        await query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      });
    } catch (error) {
      throw new Error(`migration ${name} failed: ${error.message}`);
    }
  }
}

export async function transaction(fn) {
  return driver.exclusive((query) => fn({
    all: async (sql, ...params) => (await query(positional(sql), params)).rows,
    get: async (sql, ...params) => (await query(positional(sql), params)).rows[0] ?? null,
    run: async (sql, ...params) => ({ changes: (await query(positional(sql), params)).rowCount }),
  }));
}

export async function close() {
  await driver.close();
}

/** True when a lost idle connection is heard rather than fatal. */
export const hearsLostConnections = () => driver.hearsLostConnections();

// A database kept in memory is new every time: it has nothing until it is migrated.
if (driver.kind === 'pglite' && driver.memory) await migrate();

export default { all, get, run, transaction, migrate, pendingMigrations, databaseStatus, close, databaseKind };
