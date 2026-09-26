/**
 * The two ways server/db.js reaches the data -- a Postgres connection string,
 * or PGlite in this process -- answer alike. Runs under whichever one the
 * suite was started with: `npm test` (Postgres) and `npm run test:pglite`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

let db;
const expected = connectionString.startsWith('pglite:') ? 'pglite' : 'postgres';

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('CREATE TABLE IF NOT EXISTS driver_probe (id TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)');
  await db.run('DELETE FROM driver_probe');
});

afterAll(async () => {
  await db.run('DROP TABLE IF EXISTS driver_probe');
  await db.close();
});

describe(`the database driver (${expected})`, () => {
  it('is the one the connection string names', () => {
    expect(db.databaseKind()).toBe(expected);
  });

  it('answers in the shape the routes were written for', async () => {
    await db.run("INSERT INTO driver_probe (id) VALUES ('a'), ('b'), ('c')");
    // 64-bit integers come back as text, as pg gives them; the routes cast with ::int where they want numbers.
    expect(await db.get('SELECT count(*) AS n FROM driver_probe')).toEqual({ n: '3' });
    expect(await db.get('SELECT count(*)::int AS n FROM driver_probe')).toEqual({ n: 3 });
    expect(await db.run("UPDATE driver_probe SET n = n + 1 WHERE id IN ('a', 'b')")).toEqual({ changes: 2 });
    expect(await db.run("UPDATE driver_probe SET n = 1 WHERE id = 'nobody'")).toEqual({ changes: 0 });
    expect(await db.get("SELECT n FROM driver_probe WHERE id = 'nobody'")).toBeNull();
    expect((await db.all('SELECT id FROM driver_probe WHERE id = ANY(?) ORDER BY id', ['a', 'c'])).map((r) => r.id)).toEqual(['a', 'c']);
    const [row] = await db.all('SELECT now() AS at, ?::jsonb AS doc', JSON.stringify({ k: [1, 2] }));
    expect(row.at).toBeInstanceOf(Date);
    expect(row.doc).toEqual({ k: [1, 2] });
  });

  it('knows every migration is applied', async () => {
    expect(await db.pendingMigrations()).toEqual([]);
  });

  it('undoes a transaction that fails, and keeps one that succeeds', async () => {
    await expect(db.transaction(async (tx) => {
      await tx.run("INSERT INTO driver_probe (id) VALUES ('rolled-back')");
      throw new Error('stop');
    })).rejects.toThrow('stop');
    expect(await db.get("SELECT id FROM driver_probe WHERE id = 'rolled-back'")).toBeNull();
    const kept = await db.transaction(async (tx) => {
      await tx.run("INSERT INTO driver_probe (id) VALUES ('kept')");
      return tx.get("SELECT id FROM driver_probe WHERE id = 'kept'");
    });
    expect(kept).toEqual({ id: 'kept' });
  });

  it('never lets another query see a transaction half done', async () => {
    await db.run("INSERT INTO driver_probe (id, n) VALUES ('counter', 0) ON CONFLICT (id) DO UPDATE SET n = 0");
    const seen = [];
    let release;
    const holding = new Promise((resolve) => { release = resolve; });
    const writer = db.transaction(async (tx) => {
      await tx.run("UPDATE driver_probe SET n = 1 WHERE id = 'counter'");
      await holding;
      await tx.run("UPDATE driver_probe SET n = 2 WHERE id = 'counter'");
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const reader = db.get("SELECT n FROM driver_probe WHERE id = 'counter'").then((r) => seen.push(r.n));
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    await Promise.all([writer, reader]);
    // Neither shows the half-done 1. PGlite makes the reader wait for the
    // writer (2); Postgres shows it the last committed value, which is 0 or 2
    // depending on how soon its second connection opens.
    expect(seen).toHaveLength(1);
    expect(expected === 'pglite' ? [2] : [0, 2]).toContain(seen[0]);
  });
});

describe('a database kept in a folder (Contesora Desk)', () => {
  it('keeps what was written after the process ends, and starts empty until migrated', async () => {
    const { execFile } = await import('node:child_process');
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');
    const folder = await mkdtemp(path.join(tmpdir(), 'contesora-pglite-'));
    const dbModule = path.resolve(import.meta.dirname, '../db.js');
    const inProcess = (code) => new Promise((resolve, reject) => {
      const env = { ...process.env, CONTESORA_DATABASE_DIR: folder };
      delete env.CONTESORA_DATABASE_URL;
      delete env.DATABASE_URL;
      delete env.STORYTIME_DATABASE_URL;
      execFile(process.execPath, ['--input-type=module', '-e', `const db = await import(${JSON.stringify(dbModule)});\n${code}\nawait db.close();`],
        { env, timeout: 60_000 }, (error, stdout, stderr) => (error ? reject(new Error(stderr || error.message)) : resolve(stdout.trim())));
    });
    try {
      expect(await inProcess('console.log(db.databaseKind(), (await db.pendingMigrations()).length > 0);')).toBe('pglite true');
      await inProcess(`await db.migrate();
        await db.run("INSERT INTO stories (id, title, type) VALUES ('kept-universe', 'Kept', 'universe')");`);
      expect(await inProcess(`const row = await db.get("SELECT title FROM stories WHERE id = 'kept-universe'");
        console.log(row.title, (await db.pendingMigrations()).length);`)).toBe('Kept 0');
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }, 120_000);
});
