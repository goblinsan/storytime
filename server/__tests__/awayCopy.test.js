/**
 * Taking a copy of every universe away from the author's Postgres, and
 * bringing it back (server/awayCopy.js). Home is a schema of its own in the
 * test Postgres (Postgres and PGlite hand back some values differently, bytes
 * among them, and that difference is the one that matters), or PGlite under
 * `npm run test:pglite`; the copy is PGlite, as Desk keeps it.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AwayError, bringBack, readableOf, readUniverse, shapeOf, takeCopy } from '../awayCopy.js';
import { migrateWith, openDriver } from '../dbDrivers.js';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
const onPostgres = !connectionString.startsWith('pglite:');
const schema = `away_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

let home;
let here;
let admin;
let dir;
let baseFile;
let keptFile;
const ids = { a: randomUUID(), b: randomUUID(), c: randomUUID() };
const row = async (db, sql, params = []) => (await db.query(sql, params)).rows[0] ?? null;

/** Every row of a universe, as fingerprints, to say two databases hold the same universe. */
async function snapshot(db, id) {
  const shape = await shapeOf(db);
  const tables = await readUniverse(db, shape, id);
  const out = {};
  for (const [t, rows] of Object.entries(tables)) {
    if (!rows.length) continue;
    const keys = shape.keys.get(t) ?? ['id'];
    out[t] = rows.map((r) => {
      const plain = {};
      for (const [c, v] of Object.entries(r)) {
        plain[c] = v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v instanceof Date ? v.toISOString() : v;
      }
      return plain;
    }).sort((x, y) => keys.map((k) => String(x[k])).join().localeCompare(keys.map((k) => String(y[k])).join()));
  }
  return out;
}

const pages = async (db, work) => (await db.query('SELECT id, page_number FROM work_pages WHERE work_id = $1 ORDER BY page_number', [work])).rows.map((r) => `${r.id}:${r.page_number}`);
const take = () => takeCopy({ home, here, baseFile });
const bring = (choices = {}) => bringBack({ here, home, baseFile, keptFile, ...choices });
const stateOf = (result, id) => result.universes.find((u) => u.id === id);

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'contesora-away-'));
  baseFile = path.join(dir, 'base.json');
  keptFile = path.join(dir, 'written-over.jsonl');
  if (onPostgres) {
    admin = await openDriver(connectionString);
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(connectionString);
    url.searchParams.set('options', `-c search_path=${schema}`);
    home = await openDriver(url.toString());
  } else {
    home = await openDriver('pglite:memory');
  }
  await migrateWith(home);
  here = await openDriver('pglite:memory');

  const operator = await row(home, 'SELECT id FROM accounts WHERE is_operator');
  const q = (sql, params) => home.query(sql, params);
  await q(`INSERT INTO stories (id, title, type) VALUES ($1, 'Atlas of Brass', 'universe'), ($2, 'Brine Choir', 'universe')`, [ids.a, ids.b]);
  await q(`INSERT INTO shared_characters (id, name) VALUES ('shared-1', 'The Ferryman')`);
  await q(`INSERT INTO characters (id, project_id, name, role, description, updated_at, shared_character_id) VALUES
    ('c1', $1, 'Lyra', 'pilot', 'Sits on the railing.', '2026-10-01T00:00:00.000Z', 'shared-1'),
    ('c2', $1, 'Malakor', 'captain', 'Half machine.', '2026-10-01T00:00:00.000Z', NULL),
    ('c3', $1, 'Mara', 'smuggler', 'Knows the Warrens.', '2026-10-01T00:00:00.000Z', NULL),
    ('c9', $2, 'Tide Singer', 'singer', '', '2026-10-01T00:00:00.000Z', NULL)`, [ids.a, ids.b]);
  await q(`INSERT INTO locations (id, project_id, name) VALUES ('l1', $1, 'The Warrens'), ('l2', $1, 'Lamp Sky')`, [ids.a]);
  await q(`INSERT INTO derivative_works (id, project_id, type, title) VALUES ('w1', $1, 'picture_book', 'The Iron Dirge')`, [ids.a]);
  await q(`UPDATE stories SET active_work_id = 'w1' WHERE id = $1`, [ids.a]);
  for (const n of [1, 2, 3, 4]) {
    await q(`INSERT INTO work_pages (id, work_id, page_number, created_at, updated_at) VALUES ($1, 'w1', $2, '2026-10-01', '2026-10-01')`, [`p${n}`, n]);
  }
  await q(`INSERT INTO timeline_events (id, project_id, title, parent_id) VALUES ('e1', $1, 'The Fall', NULL)`, [ids.a]);
  await q(`INSERT INTO timeline_events (id, project_id, title, parent_id) VALUES ('e2', $1, 'The Long Night', 'e1')`, [ids.a]);
  await q(`INSERT INTO assets (id, project_id, filename, original_path, file_type, data, size) VALUES ('f1', $1, 'map.png', 'map.png', 'image', $2, 4)`,
    [ids.a, Buffer.from([0x89, 0x50, 0x4e, 0x47])]);
  await q(`INSERT INTO editions (id, work_id, universe_id, slug, title, type, snapshot, pictures, published_by) VALUES
    ('ed1', 'w1', $1, 'iron-dirge', 'The Iron Dirge', 'picture_book', '{"pages": 4}', ARRAY['one.png', 'two.png'], $2)`, [ids.a, operator.id]);
  await q(`INSERT INTO generated_drafts (id, project_id, artifact_type, payload, filed_by) VALUES ('g1', $1, 'character', '{"name": "Wren"}', $2)`, [ids.a, operator.id]);
}, 120_000);

afterAll(async () => {
  await here?.close();
  await home?.close();
  if (admin) {
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.close();
  }
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('taking a copy away and bringing it back', () => {
  it('copies every universe, in the author\'s name, and finds nothing to do when nothing changed', async () => {
    const taken = await take();
    expect(taken.universes.map((u) => u.title)).toEqual(['Atlas of Brass', 'Brine Choir']);
    expect(await snapshot(here, ids.a)).toEqual(await snapshot(home, ids.a));
    expect(await snapshot(here, ids.b)).toEqual(await snapshot(home, ids.b));
    // The copy's operator is the author's, so what is made on it in their name is theirs at home.
    expect((await row(here, 'SELECT id FROM accounts WHERE is_operator')).id).toBe((await row(home, 'SELECT id FROM accounts WHERE is_operator')).id);
    expect(await row(here, `SELECT name FROM shared_characters WHERE id = 'shared-1'`)).toEqual({ name: 'The Ferryman' });
    expect(Buffer.from((await row(here, `SELECT data FROM assets WHERE id = 'f1'`)).data)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const back = await bring();
    expect(back.universes.map((u) => u.state)).toEqual(['unchanged', 'unchanged']);
  }, 60_000);

  it('never takes a copy over another', async () => {
    await expect(take()).rejects.toMatchObject({ reason: 'occupied' });
  });

  it('writes home what changed here, keeps what changed at home, and makes the copy match', async () => {
    const h = (sql, params) => here.query(sql, params);
    const m = (sql, params) => home.query(sql, params);
    // Here, on vacation.
    await h(`UPDATE characters SET description = 'Sits on the railing, and moves with it.', updated_at = '2026-10-05T00:00:00.000Z' WHERE id = 'c1'`);
    await h(`DELETE FROM locations WHERE id = 'l2'`);
    await h(`INSERT INTO characters (id, project_id, name, role) VALUES ('c4', $1, 'Wren', 'stowaway')`, [ids.a]);
    await h(`INSERT INTO shared_characters (id, name) VALUES ('shared-2', 'The Lamplighter')`);
    await h(`UPDATE characters SET shared_character_id = 'shared-2' WHERE id = 'c4'`);
    // The last page moved to the front: four pages trade numbers, with no free number to pass through.
    await h(`UPDATE work_pages SET page_number = page_number + 10 WHERE work_id = 'w1'`);
    await h(`UPDATE work_pages SET page_number = CASE id WHEN 'p4' THEN 1 WHEN 'p1' THEN 2 WHEN 'p2' THEN 3 WHEN 'p3' THEN 4 END WHERE work_id = 'w1'`);
    await h(`UPDATE assets SET filename = 'atlas-map.png' WHERE id = 'f1'`);
    await h(`UPDATE editions SET pictures = ARRAY['two.png', 'three.png'] WHERE id = 'ed1'`);
    await h(`UPDATE characters SET description = 'Knows the Warrens, and the way out.', updated_at = '2026-10-06T00:00:00.000Z' WHERE id = 'c3'`);
    // At home, meanwhile, on the site.
    await m(`UPDATE characters SET role = 'admiral', updated_at = '2026-10-04T00:00:00.000Z' WHERE id = 'c2'`);
    await m(`UPDATE characters SET role = 'fence', updated_at = '2026-10-07T00:00:00.000Z' WHERE id = 'c3'`);
    await m(`UPDATE stories SET description = 'A sea that sings.' WHERE id = $1`, [ids.b]);

    const back = await bring();
    const a = stateOf(back, ids.a);
    expect(a).toMatchObject({ state: 'brought', removed: 1, merged: 1, fromHome: 1 });
    expect(stateOf(back, ids.b)).toMatchObject({ state: 'brought', wrote: 0, fromHome: 1 });

    expect(await row(home, `SELECT description FROM characters WHERE id = 'c1'`)).toEqual({ description: 'Sits on the railing, and moves with it.' });
    expect(await row(home, `SELECT id FROM locations WHERE id = 'l2'`)).toBeNull();
    expect(await row(home, `SELECT name, shared_character_id FROM characters WHERE id = 'c4'`)).toEqual({ name: 'Wren', shared_character_id: 'shared-2' });
    expect(await row(home, `SELECT name FROM shared_characters WHERE id = 'shared-2'`)).toEqual({ name: 'The Lamplighter' });
    expect(await pages(home, 'w1')).toEqual(['p4:1', 'p1:2', 'p2:3', 'p3:4']);
    // The bytes go home as they are: an imported file is never emptied on the way.
    const file = await row(home, `SELECT filename, data FROM assets WHERE id = 'f1'`);
    expect(file.filename).toBe('atlas-map.png');
    expect(Buffer.from(file.data)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect((await row(home, `SELECT pictures FROM editions WHERE id = 'ed1'`)).pictures).toEqual(['two.png', 'three.png']);
    // Changed in both places, different things: both kept, and the later time it was updated.
    const mara = await row(home, `SELECT role, description, updated_at FROM characters WHERE id = 'c3'`);
    expect(mara).toMatchObject({ role: 'fence', description: 'Knows the Warrens, and the way out.' });
    expect(new Date(mara.updated_at).toISOString()).toBe('2026-10-07T00:00:00.000Z');
    expect(await row(home, `SELECT role FROM characters WHERE id = 'c2'`)).toEqual({ role: 'admiral' });

    // The copy is what home is now, so work can go on on it.
    expect(await snapshot(here, ids.a)).toEqual(await snapshot(home, ids.a));
    expect(await snapshot(here, ids.b)).toEqual(await snapshot(home, ids.b));
    expect((await bring()).universes.map((u) => u.state)).toEqual(['unchanged', 'unchanged']);
  }, 60_000);

  it('holds a universe changed the same way in both places until the author chooses, and keeps what a choice writes over', async () => {
    const kept = async () => (await readFile(keptFile, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    await here.query(`UPDATE characters SET description = 'Chose the railing.' WHERE id = 'c1'`);
    await here.query(`UPDATE characters SET role = 'navigator' WHERE id = 'c2'`);
    await home.query(`UPDATE characters SET description = 'Chose the ladder.' WHERE id = 'c1'`);
    await home.query(`UPDATE characters SET role = 'broker' WHERE id = 'c3'`);

    const held = await bring();
    expect(stateOf(held, ids.a)).toMatchObject({
      state: 'held', held: 'conflicts', waiting: 1, fromHome: 1,
      conflicts: [{ kind: 'character', name: 'Lyra', how: 'changed in both places', fields: [{ field: 'description', here: 'Chose the railing.', home: 'Chose the ladder.' }] }],
    });
    // Nothing is written either way while it waits.
    expect(await row(home, `SELECT role FROM characters WHERE id = 'c2'`)).toEqual({ role: 'admiral' });
    expect(await row(here, `SELECT description FROM characters WHERE id = 'c1'`)).toEqual({ description: 'Chose the railing.' });

    // Theirs where both changed the same thing; everything else merges: their other change goes home, home's stays.
    const mine = await bring({ mine: [ids.a] });
    expect(stateOf(mine, ids.a)).toMatchObject({ state: 'brought', chose: 'mine', settled: 1 });
    expect(await row(home, `SELECT description FROM characters WHERE id = 'c1'`)).toEqual({ description: 'Chose the railing.' });
    expect(await row(home, `SELECT role FROM characters WHERE id = 'c2'`)).toEqual({ role: 'navigator' });
    expect(await row(home, `SELECT role FROM characters WHERE id = 'c3'`)).toEqual({ role: 'broker' });
    expect(await row(here, `SELECT role FROM characters WHERE id = 'c3'`)).toEqual({ role: 'broker' });
    expect((await kept()).filter((k) => k.side === 'home').map((k) => k.row.description)).toEqual(['Chose the ladder.']);
    // And in words beside it, with what was replaced, whole.
    expect(await readFile(readableOf(keptFile), 'utf8')).toMatch(/Atlas of Brass, replaced at home: the character "Lyra"\n {4}description was: Chose the ladder\./);

    // The one at home where both changed the same thing; their other change still goes home.
    await here.query(`UPDATE characters SET description = 'Back to the railing.' WHERE id = 'c1'`);
    await here.query(`UPDATE characters SET role = 'helmsman' WHERE id = 'c2'`);
    await home.query(`UPDATE characters SET description = 'Back to the ladder.' WHERE id = 'c1'`);
    const homes = await bring({ homes: [ids.a] });
    expect(stateOf(homes, ids.a)).toMatchObject({ state: 'brought', chose: 'home' });
    expect(await row(here, `SELECT description FROM characters WHERE id = 'c1'`)).toEqual({ description: 'Back to the ladder.' });
    expect(await row(home, `SELECT role FROM characters WHERE id = 'c2'`)).toEqual({ role: 'helmsman' });
    expect((await kept()).some((k) => k.side === 'here' && k.row.description === 'Back to the railing.')).toBe(true);
    expect(await snapshot(here, ids.a)).toEqual(await snapshot(home, ids.a));
  }, 60_000);

  it('settles only what clashes in a row: other edits to the same row, in either place, survive the choice', async () => {
    await here.query(`UPDATE characters SET description = 'Here, the railing.', background = 'Grew up on the Slipway.' WHERE id = 'c1'`);
    await home.query(`UPDATE characters SET description = 'At home, the ladder.', role = 'quartermaster' WHERE id = 'c1'`);
    const first = stateOf(await bring(), ids.a);
    expect(first).toMatchObject({ state: 'held', conflicts: [{ name: 'Lyra', fields: [{ field: 'description', here: 'Here, the railing.', home: 'At home, the ladder.' }] }] });
    expect(stateOf(await bring({ mine: [`${ids.a}@${first.print}`] }), ids.a)).toMatchObject({ state: 'brought', chose: 'mine' });
    expect(await row(home, `SELECT description, role, background FROM characters WHERE id = 'c1'`))
      .toEqual({ description: 'Here, the railing.', role: 'quartermaster', background: 'Grew up on the Slipway.' });

    await here.query(`UPDATE characters SET description = 'Here again.', motivation = 'To see the sea.' WHERE id = 'c1'`);
    await home.query(`UPDATE characters SET description = 'Home again.', location = 'The Warrens' WHERE id = 'c1'`);
    const second = stateOf(await bring(), ids.a);
    expect(stateOf(await bring({ homes: [`${ids.a}@${second.print}`] }), ids.a)).toMatchObject({ state: 'brought', chose: 'home' });
    const merged = { description: 'Home again.', motivation: 'To see the sea.', location: 'The Warrens' };
    expect(await row(home, `SELECT description, motivation, location FROM characters WHERE id = 'c1'`)).toEqual(merged);
    expect(await row(here, `SELECT description, motivation, location FROM characters WHERE id = 'c1'`)).toEqual(merged);
  }, 60_000);

  it('shows two long texts from where they part, so they never read the same', async () => {
    const shared = 'Lyra grew up on the Slipway, where the lamps burn all night and the tide brings in the wrecks of older ships. '.repeat(3);
    await here.query(`UPDATE characters SET description = $1 WHERE id = 'c1'`, [`${shared}She keeps the railing.`]);
    await home.query(`UPDATE characters SET description = $1 WHERE id = 'c1'`, [`${shared}She keeps the ladder.`]);
    const waiting = stateOf(await bring(), ids.a);
    const [{ fields: [field] }] = waiting.conflicts;
    expect(field.here).toMatch(/^….*She keeps the railing\.$/);
    expect(field.home).toMatch(/^….*She keeps the ladder\.$/);
    expect(stateOf(await bring({ homes: [`${ids.a}@${waiting.print}`] }), ids.a)).toMatchObject({ state: 'brought' });
  }, 60_000);

  it('keeps a universe waiting when it changed after the author chose', async () => {
    await here.query(`UPDATE characters SET description = 'First thought.' WHERE id = 'c1'`);
    await home.query(`UPDATE characters SET description = 'Home thought.' WHERE id = 'c1'`);
    const shown = stateOf(await bring(), ids.a);
    await here.query(`UPDATE characters SET description = 'Second thought.' WHERE id = 'c1'`);
    const result = stateOf(await bring({ mine: [`${ids.a}@${shown.print}`] }), ids.a);
    expect(result).toMatchObject({ state: 'held', stale: true });
    expect(result.print).not.toBe(shown.print);
    expect(await row(home, `SELECT description FROM characters WHERE id = 'c1'`)).toEqual({ description: 'Home thought.' });
    expect(stateOf(await bring({ homes: [`${ids.a}@${result.print}`] }), ids.a)).toMatchObject({ state: 'brought', chose: 'home' });
  }, 60_000);

  it('says what broke when a universe cannot go home as it is, and settles it whole on the author\'s word', async () => {
    await home.query(`INSERT INTO derivative_works (id, project_id, type, title) VALUES ('w2', $1, 'story', 'The Second Book')`, [ids.a]);
    await bring();
    await here.query(`INSERT INTO work_pages (id, work_id, page_number, created_at, updated_at) VALUES ('p9', 'w2', 1, '2026-10-02', '2026-10-02')`);
    await home.query(`DELETE FROM derivative_works WHERE id = 'w2'`);
    const failed = stateOf(await bring(), ids.a);
    expect(failed).toMatchObject({ state: 'failed', why: 'data', broke: 'A page in it points to a work that was deleted at home.', changedHere: 1, changedAtHome: 1 });
    expect(await row(home, `SELECT id FROM work_pages WHERE id = 'p9'`)).toBeNull();
    expect(stateOf(await bring({ wholeMine: [ids.a] }), ids.a)).toMatchObject({ state: 'brought', chose: 'mine', whole: true });
    expect(await row(home, `SELECT title FROM derivative_works WHERE id = 'w2'`)).toEqual({ title: 'The Second Book' });
    expect(await row(home, `SELECT work_id FROM work_pages WHERE id = 'p9'`)).toEqual({ work_id: 'w2' });
  }, 60_000);

  it('settles whole a universe that could not be brought back: one place becomes the other', async () => {
    await here.query(`UPDATE characters SET description = 'All of mine.' WHERE id = 'c1'`);
    await home.query(`UPDATE characters SET role = 'only at home' WHERE id = 'c3'`);
    expect(stateOf(await bring({ wholeMine: [ids.a] }), ids.a)).toMatchObject({ state: 'brought', chose: 'mine', whole: true });
    expect(await row(home, `SELECT description FROM characters WHERE id = 'c1'`)).toEqual({ description: 'All of mine.' });
    expect(await row(home, `SELECT role FROM characters WHERE id = 'c3'`)).toEqual({ role: 'broker' });

    await here.query(`UPDATE characters SET role = 'only here' WHERE id = 'c2'`);
    expect(stateOf(await bring({ wholeHome: [ids.a] }), ids.a)).toMatchObject({ state: 'brought', chose: 'home', whole: true });
    expect(await row(here, `SELECT role FROM characters WHERE id = 'c2'`)).toEqual({ role: 'helmsman' });
    const kept = (await readFile(keptFile, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    expect(kept.some((k) => k.side === 'home' && k.row.role === 'only at home')).toBe(true);
    expect(kept.some((k) => k.side === 'here' && k.row.role === 'only here')).toBe(true);
    expect(await snapshot(here, ids.a)).toEqual(await snapshot(home, ids.a));
  }, 60_000);

  it('brings home a universe made here, and never deletes one at home without the author\'s word', async () => {
    await here.query(`INSERT INTO stories (id, title, type) VALUES ($1, 'Cinder Reach', 'universe')`, [ids.c]);
    await here.query(`INSERT INTO characters (id, project_id, name) VALUES ('c10', $1, 'Ash')`, [ids.c]);
    expect(stateOf(await bring(), ids.c)).toMatchObject({ state: 'brought', wrote: 2, flags: { newHere: true } });
    expect(await row(home, `SELECT name FROM characters WHERE id = 'c10'`)).toEqual({ name: 'Ash' });

    await here.query('DELETE FROM stories WHERE id = $1', [ids.b]);
    expect(stateOf(await bring(), ids.b)).toMatchObject({ state: 'held', held: 'deleted here' });
    expect(await row(home, 'SELECT title FROM stories WHERE id = $1', [ids.b])).toEqual({ title: 'Brine Choir' });
    expect(stateOf(await bring({ mine: [ids.b] }), ids.b)).toMatchObject({ state: 'brought', chose: 'mine' });
    expect(await row(home, 'SELECT title FROM stories WHERE id = $1', [ids.b])).toBeNull();
    expect(await row(home, `SELECT id FROM characters WHERE id = 'c9'`)).toBeNull();
  }, 60_000);

  it('says so when the Postgres needs updating first, and changes nothing', async () => {
    const last = await row(home, 'SELECT name, applied_at FROM schema_migrations ORDER BY name DESC LIMIT 1');
    await home.query('DELETE FROM schema_migrations WHERE name = $1', [last.name]);
    try {
      const error = await bring().catch((e) => e);
      expect(error).toBeInstanceOf(AwayError);
      expect(error).toMatchObject({ reason: 'behind', pending: 1 });
    } finally {
      await home.query('INSERT INTO schema_migrations (name, applied_at) VALUES ($1, $2)', [last.name, last.applied_at]);
    }
  }, 60_000);
});
