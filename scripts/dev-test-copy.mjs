#!/usr/bin/env node
/**
 * The API on the test copy, for looking at the app without touching the real
 * universe: `node scripts/dev-test-copy.mjs`, then `npm run dev:client`.
 *
 * It runs today's server against the TEST database named in .env.test, never
 * the one in .env, and refuses when the two are the same. The agent is off,
 * so nothing is asked of anyone and no request is swept up. Of .env it takes
 * only where pictures are kept, so portraits and maps show; nothing here
 * writes to that store. No value from either file is printed.
 *
 * The test database holds a copy of a real universe, made by
 * scripts/copy-universe-to-test.mjs (which reads the live database: ask the
 * operator first). `npm test` empties it; use `npm run test:pglite` beside this.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (name) => {
  const file = path.join(repo, name);
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, 'utf8').split('\n')
    .map((line) => line.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, '')]));
};
const test = read('.env.test');
const live = read('.env');
const url = test.CONTESORA_TEST_DATABASE_URL || test.STORYTIME_TEST_DATABASE_URL;
if (!url) {
  console.error('No test database is named in .env.test (CONTESORA_TEST_DATABASE_URL). In a worktree, run this from the main checkout.');
  process.exit(1);
}
if (url === (live.CONTESORA_DATABASE_URL || live.STORYTIME_DATABASE_URL)) {
  console.error('Refusing: .env.test names the same database as .env.');
  process.exit(1);
}
for (const key of Object.keys(process.env)) if (/^(CONTESORA_|STORYTIME_)/.test(key)) delete process.env[key];
process.env.CONTESORA_DATABASE_URL = url;
for (const [key, value] of Object.entries(live)) if (/^(CONTESORA|STORYTIME)_R2_/.test(key)) process.env[key] = value;
process.env.CONTESORA_CANON_AGENT = 'off';
process.env.PORT ||= '3001';
await import('../server/index.js');
