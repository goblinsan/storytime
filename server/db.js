import { migrateWith, migrationFiles, openDriver, positional, statusWith } from './dbDrivers.js';
import { env } from './env.js';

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

const driver = await openDriver(connectionString);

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

/** Where the schema stands against this build (server/dbDrivers.js statusWith). */
export const databaseStatus = () => statusWith(driver);

export async function migrate() {
  await migrateWith(driver);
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
