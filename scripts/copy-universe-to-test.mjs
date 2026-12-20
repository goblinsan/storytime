#!/usr/bin/env node
/**
 * Copy one universe from the live database into the TEST database, so the app
 * can be looked at on real material without touching it:
 *
 *   node scripts/copy-universe-to-test.mjs [universe-id] [--replace]
 *
 * Then `node scripts/dev-test-copy.mjs` serves the copy on port 3001. With no
 * id it copies Void Requiem, the universe the test copy has always been.
 *
 * - The live side is one READ ONLY transaction, rolled back at the end: this
 *   script cannot change the live database.
 * - The test side is one transaction: a failure leaves nothing half-copied.
 *   Rows already there are kept (ON CONFLICT DO NOTHING); --replace removes the
 *   universe from the test database first, in the same transaction.
 * - It refuses when .env and .env.test name the same database. No value from
 *   either file is printed; the output is a count of rows per table.
 * - Columns that point at what is not copied (accounts, cross-universe shares,
 *   drafts a record came from) are left empty.
 *
 * Reading the live database is the operator's call: ask before running this.
 * `npm test` empties the test database; use `npm run test:pglite` beside it.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const envOf = (name) => {
  const file = path.join(repo, name);
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, 'utf8').split('\n')
    .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, '')]));
};
const l = envOf('.env');
const t = envOf('.env.test');
const live = l.CONTESORA_DATABASE_URL || l.STORYTIME_DATABASE_URL;
const test = t.CONTESORA_TEST_DATABASE_URL || t.STORYTIME_TEST_DATABASE_URL;
if (!live || !test) {
  console.error('Needs the live database in .env and the test database in .env.test. In a worktree, run this from the main checkout.');
  process.exit(1);
}
if (live === test) {
  console.error('Refusing: .env.test names the same database as .env.');
  process.exit(1);
}
const args = process.argv.slice(2);
const replace = args.includes('--replace');
const U = args.find((a) => !a.startsWith('--')) ?? 'de11bcbe-9c8f-4378-a299-c8be3d07c0af';

const src = new pg.Client({ connectionString: live });
await src.connect();
await src.query('BEGIN READ ONLY');
const dst = new pg.Client({ connectionString: test });
await dst.connect();
await dst.query('BEGIN');
if (!(await src.query('SELECT 1 FROM stories WHERE id = $1', [U])).rowCount) {
  console.error('No such universe in the live database.');
  await src.query('ROLLBACK'); await dst.query('ROLLBACK'); await src.end(); await dst.end();
  process.exit(1);
}
if (replace) console.log('removed from the test database first:', (await dst.query('DELETE FROM stories WHERE id = $1', [U])).rowCount);
const types = new Map((await dst.query(`SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = current_schema()`)).rows
  .map((r) => [`${r.table_name}.${r.column_name}`, r.data_type]));
/** Columns that point at rows this copy does not bring (accounts, cross-universe shares), or are filled in afterwards. */
const OUTSIDE = new Set(['shared_character_id', 'shared_bestiary_id', 'filed_by', 'active_work_id']);
async function copy(table, rows) {
  let n = 0;
  for (const row of rows) {
    const cols = Object.keys(row).filter((c) => types.has(`${table}.${c}`));
    const vals = cols.map((c) => (/_draft_id$/.test(c) || OUTSIDE.has(c) ? null : /json/.test(types.get(`${table}.${c}`)) && row[c] !== null ? JSON.stringify(row[c]) : row[c]));
    const r = await dst.query(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) ON CONFLICT DO NOTHING`, vals);
    n += r.rowCount;
  }
  return n;
}
/** Rows whose own-table parent must exist first, inserted parents first. */
function parentsFirst(rows, ...keys) {
  const ids = new Set(rows.map((r) => r.id)); const done = new Set(); const out = [];
  let left = rows;
  for (let pass = 0; left.length && pass < 20; pass += 1) {
    const ready = left.filter((r) => keys.every((k) => !r[k] || !ids.has(r[k]) || done.has(r[k])));
    ready.forEach((r) => { out.push(r); done.add(r.id); });
    left = left.filter((r) => !done.has(r.id));
  }
  return out.concat(left);
}
const q = async (sql, ...a) => (await src.query(sql, a)).rows;
const report = {};
report.stories = await copy('stories', await q('SELECT * FROM stories WHERE id = $1', U));
report.locations = await copy('locations', parentsFirst(await q('SELECT * FROM locations WHERE project_id = $1', U), 'parent_id'));
for (const table of ['characters', 'factions', 'bestiary', 'technologies', 'timeline_events']) {
  report[table] = await copy(table, parentsFirst(await q(`SELECT * FROM ${table} WHERE project_id = $1`, U), 'parent_id'));
}
report.story_arcs = await copy('story_arcs', await q('SELECT * FROM story_arcs WHERE project_id = $1', U));
report.arc_acts = await copy('arc_acts', await q('SELECT a.* FROM arc_acts a JOIN story_arcs s ON s.id = a.arc_id WHERE s.project_id = $1', U));
report.derivative_works = await copy('derivative_works', parentsFirst(await q('SELECT * FROM derivative_works WHERE project_id = $1', U), 'parent_id', 'adapted_from_id'));
report.media_assets = await copy('media_assets', await q('SELECT * FROM media_assets WHERE project_id = $1', U));
report.canon_relationships = await copy('canon_relationships', await q('SELECT * FROM canon_relationships WHERE project_id = $1', U));
report.image_sources = await copy('image_sources', await q('SELECT * FROM image_sources WHERE project_id = $1', U));
for (const table of ['cultures', 'religions', 'languages', 'world_building', 'mystery_signals', 'map_terrain', 'map_paths']) {
  report[table] = await copy(table, await q(`SELECT * FROM ${table} WHERE project_id = $1`, U));
}
report.bestiary_ranges = await copy('bestiary_ranges', await q('SELECT r.* FROM bestiary_ranges r JOIN bestiary b ON b.id = r.bestiary_id WHERE b.project_id = $1', U));
report.location_maps = await copy('location_maps', await q('SELECT * FROM location_maps WHERE project_id = $1', U));
report.location_pins = await copy('location_pins', await q('SELECT * FROM location_pins WHERE project_id = $1', U));
report.work_characters = await copy('work_characters', await q('SELECT x.* FROM work_characters x JOIN derivative_works w ON w.id = x.work_id WHERE w.project_id = $1', U));
report.work_drafts = await copy('work_drafts', await q('SELECT x.* FROM work_drafts x JOIN derivative_works w ON w.id = x.work_id WHERE w.project_id = $1', U));
report.work_pages = await copy('work_pages', await q('SELECT x.* FROM work_pages x JOIN derivative_works w ON w.id = x.work_id WHERE w.project_id = $1', U));
report.work_panels = await copy('work_panels', await q('SELECT n.* FROM work_panels n JOIN work_pages p ON p.id = n.page_id JOIN derivative_works w ON w.id = p.work_id WHERE w.project_id = $1', U));
report.generated_drafts = await copy('generated_drafts', await q('SELECT * FROM generated_drafts WHERE project_id = $1', U));
report.reader_annotations = await copy('reader_annotations', await q('SELECT * FROM reader_annotations WHERE project_id = $1', U));
const [story] = await q('SELECT active_work_id FROM stories WHERE id = $1', U);
if (story?.active_work_id) await dst.query('UPDATE stories SET active_work_id = $1 WHERE id = $2', [story.active_work_id, U]);
await dst.query('COMMIT');
await src.query('ROLLBACK');
await src.end();
await dst.end();
console.log(report);
