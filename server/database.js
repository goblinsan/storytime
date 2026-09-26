#!/usr/bin/env node
/**
 * The database, as Contesora Desk asks about it before starting the server:
 *
 *   node server/database.js status    where the schema stands (server/db.js databaseStatus)
 *   node server/database.js migrate   brings it up to date; only when the author has said so
 *
 * Reads the same settings as the server (CONTESORA_DATABASE_URL or
 * CONTESORA_DATABASE_DIR) and prints one line of JSON. Exit codes: 0 done,
 * 1 connected and then failed, 2 a database newer than this build (never
 * touched), 3 the database could not be reached or signed in to, 64 an unknown
 * command. It never prints the connection string.
 */
const [command] = process.argv.slice(2);
const print = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

if (!['status', 'migrate'].includes(command)) {
  process.stderr.write('usage: node server/database.js status|migrate\n');
  process.exit(64);
}

let db;
try {
  db = await import('./db.js');
  const before = await db.databaseStatus();
  if (command === 'status') {
    print(before);
  } else if (before.state === 'ahead') {
    print({ ...before, error: 'This database was made by a newer Contesora; it was not changed.' });
    process.exitCode = 2;
  } else {
    await db.migrate();
    print({ ...(await db.databaseStatus()), was: before.state, applied: before.pending.length });
  }
} catch (error) {
  // Could not connect or sign in, as opposed to connected and then failed.
  const unreachable = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|28P01|28000|3D000|57P03)$/.test(String(error.code))
    || /certificate|SSL|self.signed/i.test(error.message);
  print({ state: unreachable ? 'unreachable' : 'failed', error: error.message, code: error.code ?? null });
  process.exitCode = unreachable ? 3 : 1;
} finally {
  await db?.close().catch(() => {});
}
