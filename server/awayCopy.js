/**
 * Taking a copy away, and bringing it back: "I'm about to head to vacation,
 * and may like to continue working on this. how can we setup a local storage
 * option that can resync with my postgres when I'm back from vacation?"; "yes,
 * build the take-a-copy way" (the operator, 2026-10-20).
 *
 * Taking a copy: every universe in the author's Postgres is copied, in one
 * consistent read, into a database of Desk's own on this Mac (PGlite), with
 * what its rows point to outside it (the author's account, the shared
 * characters and creatures). A fingerprint of every row as taken (the base) is
 * kept in a file beside it. Desk then runs on the copy; pictures stay where
 * they are (R2), reachable wherever there is a connection.
 *
 * Bringing it back is a three-way merge, row by row, against the base:
 * - a row changed (or added, or deleted) here, and unchanged at home, is
 *   written home;
 * - a row changed at home only (on the site, by a background job) stays as
 *   it is at home, and comes into the copy;
 * - a row changed in both places is one row when they changed different
 *   things in it (the later time it was updated wins); when they changed the
 *   same thing differently it is a conflict. A universe with a conflict is
 *   held, all of it, and left as it is in both places until the author says
 *   which to use where both changed the same thing: theirs, or the one at
 *   home; everything else in it then merges as above. A universe deleted here
 *   is held the same way: it is never deleted at home without that word. One
 *   that cannot be brought back at all (a row it needs is gone at home) can be
 *   settled whole: home becomes the copy, or the copy becomes home's.
 * Each universe goes home in one transaction that reads and writes at one
 * snapshot, so a change made at home meanwhile stops it, and it is tried
 * again, rather than being written over. After it, the copy of that universe
 * is made the same as home and its base moves on, so the author can go on
 * working on the copy and bring it back again. Every row written over by a
 * choice, in either place, is kept in a file first.
 *
 * Nothing about people is written back: accounts are copied so the copy holds
 * together, and a universe's picture services and members
 * (server/universeTables.js LEFT_OUT) are not copied at all.
 */
import { createHash } from 'node:crypto';
import { appendFile, readFile, rename, writeFile } from 'node:fs/promises';
import { migrateWith, openDriver, positional, statusWith } from './dbDrivers.js';
import { CHILDREN, LEFT_OUT } from './universeTables.js';

export const AWAY_FORMAT = 'contesora.away';
export const AWAY_VERSION = 2;

/** Tables that belong to a universe through a column named for it other than project_id. */
const BY_UNIVERSE = { editions: 'universe_id' };
// Rows tied to a universe that are not its content (jobs for a runner), or not the author's to carry (LEFT_OUT).
const NOT_CONTENT = new Set([...LEFT_OUT, 'runner_jobs', 'schema_migrations']);
/** Rows about people: copied as far as the universes point to them, never written back. */
const PEOPLE = new Set(['accounts']);
/** Columns that only say when a row last changed: changed in both places, the later one is kept. */
const LATEST = new Set(['updated_at']);
/** Where a unique number is put while rows trade numbers (pages reordered); no real row has one this large. */
const PARKED = 1_000_000_000;

/** What a thing in each table is, to the author. */
const KINDS = {
  stories: 'universe', assets: 'imported file', bestiary: 'creature', canon_relationships: 'relationship',
  characters: 'character', cultures: 'culture', derivative_works: 'work', exploration_branches: 'exploration',
  exploration_events: 'exploration step', exploration_threads: 'exploration thread', factions: 'faction',
  generated_drafts: 'draft', languages: 'language', location_maps: 'map', location_pins: 'pin on a map',
  locations: 'place', map_paths: 'path on a map', map_terrain: 'terrain on a map', media_assets: 'picture',
  mystery_signals: 'mystery', overnight_runs: 'overnight run', reader_annotations: 'reader note', religions: 'religion',
  repair_proposals: 'suggested repair', story_arcs: 'arc', technologies: 'technology', timeline_events: 'event on the timeline',
  world_building: 'world-building note', arc_acts: 'act', bestiary_ranges: 'where a creature lives',
  work_characters: 'character in a work', work_drafts: 'draft of a work', work_pages: 'page', work_panels: 'panel',
  editions: 'edition', shared_characters: 'shared character', shared_bestiary: 'shared creature',
};

/** Something only the author can settle: `reason` says what, for Desk to put in words. */
export class AwayError extends Error {
  constructor(reason, message, detail = {}) {
    super(message);
    this.reason = reason;
    Object.assign(this, detail);
  }
}

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;

/** A database to use: a connection string is opened here and closed after; a driver given is left open. */
async function reach(target) {
  if (typeof target !== 'string') return { db: target, done: async () => {} };
  const db = await openDriver(target);
  return { db, done: () => db.close().catch(() => {}) };
}

/**
 * What a universe is made of in this database: its tables, parents before children, the columns written empty first
 * to get round a loop, what its rows point to outside it, and the unique numbers rows may trade.
 */
export async function shapeOf(db) {
  const q = async (sql, params = []) => (await db.query(sql, params)).rows;
  const columnRows = await q(`SELECT table_name AS t, column_name AS c, data_type AS type, is_nullable AS nullable
    FROM information_schema.columns WHERE table_schema = current_schema() ORDER BY table_name, ordinal_position`);
  const types = new Map(columnRows.map((r) => [`${r.t}.${r.c}`, r.type]));
  const nullable = new Set(columnRows.filter((r) => r.nullable === 'YES').map((r) => `${r.t}.${r.c}`));
  const columns = new Map();
  for (const r of columnRows) columns.set(r.t, [...(columns.get(r.t) ?? []), r.c]);
  const owned = [...new Set(columnRows.filter((r) => r.c === 'project_id').map((r) => r.t))].filter((t) => !NOT_CONTENT.has(t)).sort();
  const set = [...new Set(['stories', ...owned, ...Object.keys(CHILDREN), ...Object.keys(BY_UNIVERSE)])].filter((t) => columns.has(t));
  const keyRows = await q(`SELECT tc.table_name AS t, kcu.column_name AS c FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = current_schema() ORDER BY kcu.ordinal_position`);
  const keys = new Map();
  for (const r of keyRows) keys.set(r.t, [...(keys.get(r.t) ?? []), r.c]);
  const links = await q(`SELECT tc.table_name AS t, kcu.column_name AS c, ccu.table_name AS rt, ccu.column_name AS rc
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
    JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = current_schema()`);
  const uniqueInts = new Map();
  for (const r of await q(`SELECT DISTINCT c.relname AS t, a.attname AS c FROM pg_index i
    JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey)
    WHERE i.indisunique AND NOT i.indisprimary AND n.nspname = current_schema()
      AND format_type(a.atttypid, NULL) IN ('smallint', 'integer', 'bigint')`)) uniqueInts.set(r.t, [...(uniqueInts.get(r.t) ?? []), r.c]);

  // Parents before children. A table pointing at itself, or a loop between tables (a universe names its current
  // work; the work names its universe), is written with that column empty first and filled in after.
  const inSet = new Set(set);
  const deferred = new Set();
  const edges = links.filter((l) => inSet.has(l.t) && inSet.has(l.rt));
  for (const l of edges) if (l.t === l.rt) deferred.add(`${l.t}.${l.c}`);
  const order = [];
  const left = new Set(set);
  const waiting = (t) => edges.filter((l) => l.t === t && l.rt !== t && left.has(l.rt) && !deferred.has(`${l.t}.${l.c}`));
  while (left.size) {
    const ready = [...left].filter((t) => waiting(t).length === 0).sort();
    if (ready.length) {
      for (const t of ready) { order.push(t); left.delete(t); }
      continue;
    }
    // A loop: let go of a link whose column may be empty for a moment.
    const loose = [...left].flatMap(waiting).find((l) => nullable.has(`${l.t}.${l.c}`));
    if (!loose) throw new Error(`The universe's tables point at one another in a loop that cannot be written: ${[...left].join(', ')}.`);
    deferred.add(`${loose.t}.${loose.c}`);
  }
  const outside = links.filter((l) => inSet.has(l.t) && !inSet.has(l.rt));
  // What the universes point to outside themselves that is not about people: libraries every universe draws on.
  const shared = [...new Set(outside.map((l) => l.rt))].filter((t) => !PEOPLE.has(t) && !NOT_CONTENT.has(t)).sort();
  return { types, nullable, columns, set, owned, keys, links, order, deferred, outside, shared, uniqueInts };
}

/** The universes in this database, by name. */
export async function universesIn(db) {
  return (await db.query(`SELECT id, title FROM stories WHERE type = 'universe' ORDER BY title, id`)).rows;
}

/** Every row of a universe, by table. */
export async function readUniverse(db, shape, id) {
  const q = async (sql, params) => (await db.query(sql, params)).rows;
  const tables = { stories: await q(`SELECT * FROM stories WHERE id = $1 AND type = 'universe'`, [id]) };
  for (const t of shape.owned) tables[t] = await q(`SELECT * FROM ${quote(t)} WHERE project_id = $1`, [id]);
  for (const [t, column] of Object.entries(BY_UNIVERSE)) if (shape.set.includes(t)) tables[t] = await q(`SELECT * FROM ${quote(t)} WHERE ${quote(column)} = $1`, [id]);
  for (const [t, sql] of Object.entries(CHILDREN)) if (shape.set.includes(t)) tables[t] = await q(positional(sql), [id]);
  return tables;
}

async function readShared(db, shape) {
  const tables = {};
  for (const t of shape.shared) tables[t] = (await db.query(`SELECT * FROM ${quote(t)}`)).rows;
  return tables;
}

/** Bytes as a Buffer, however a database or the base file holds them (Postgres gives a Buffer; PGlite a Uint8Array). */
function bytesOf(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value?.__bytes === 'string') return Buffer.from(value.__bytes, 'base64');
  if (typeof value === 'string' && value.startsWith('\\x')) return Buffer.from(value.slice(2), 'hex');
  return null;
}

const pad = (n) => String(n).padStart(2, '0');

/** A value as it compares, whichever database read it (a date as its day, a time as its instant, JSON by its keys in order). */
function normal(value, type) {
  if (value === null || value === undefined) return null;
  if (type === 'bytea') return bytesOf(value)?.toString('base64') ?? String(value);
  if (type === 'date') return value instanceof Date ? `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}` : String(value).slice(0, 10);
  if (type && type.startsWith('timestamp')) return new Date(value).getTime();
  if (type === 'json' || type === 'jsonb') return stable(value);
  if (Array.isArray(value)) return value.map((v) => normal(v, null));
  if (value instanceof Date) return value.getTime();
  return value;
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object' && !(value instanceof Date)) return Object.fromEntries(Object.keys(value).sort().map((k) => [k, stable(value[k])]));
  return value;
}

/** A row's fingerprint: one short hash per column, in the order given; '-' for a column the row does not have. */
export function fingerprint(types, table, row, columns) {
  return columns.map((c) => (c in row
    ? createHash('sha256').update(JSON.stringify(normal(row[c], types.get(`${table}.${c}`)))).digest('hex').slice(0, 16)
    : '-'));
}
const same = (a, b) => (a === null || b === null ? a === b : a.join() === b.join());

const keyOf = (keys, row) => keys.map((c) => String(row[c])).join('\u0001');

/** A value as a query takes it: JSON written out, bytes as bytes. */
function asParam(value, type) {
  if (value === null || value === undefined) return null;
  if (type === 'json' || type === 'jsonb') return JSON.stringify(value);
  if (type === 'bytea') return bytesOf(value);
  return value;
}

/**
 * Writes rows into a table, each inserted or updated where its key is already there. `careful`: inside a
 * transaction, a row refused because another row still holds a unique name it is taking waits for that row and is
 * tried again.
 */
async function writeRows(query, shape, table, rows, { hold = new Set(), careful = false, keepExisting = false } = {}) {
  const keys = shape.keys.get(table) ?? ['id'];
  const one = async (row) => {
    const columns = Object.keys(row).filter((c) => shape.types.has(`${table}.${c}`));
    if (!columns.length) return;
    const values = columns.map((c) => (hold.has(`${table}.${c}`) ? null : asParam(row[c], shape.types.get(`${table}.${c}`))));
    const updates = columns.filter((c) => !keys.includes(c)).map((c) => `${quote(c)} = EXCLUDED.${quote(c)}`);
    await query(`INSERT INTO ${quote(table)} (${columns.map(quote).join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})
      ON CONFLICT (${keys.map(quote).join(', ')}) ${updates.length && !keepExisting ? `DO UPDATE SET ${updates.join(', ')}` : 'DO NOTHING'}`, values);
  };
  if (!careful) {
    for (const row of rows) await one(row);
    return;
  }
  let waiting = rows;
  while (waiting.length) {
    const stuck = [];
    let why = null;
    for (const row of waiting) {
      await query('SAVEPOINT away_row');
      try {
        await one(row);
        await query('RELEASE SAVEPOINT away_row');
      } catch (error) {
        await query('ROLLBACK TO SAVEPOINT away_row');
        if (error.code !== '23505') throw error;
        stuck.push(row);
        why = error;
      }
    }
    if (stuck.length === waiting.length) throw why;
    waiting = stuck;
  }
}

/** Fills in the columns written empty to get round a loop, now that what they point at is there. */
async function fillHeld(query, shape, table, rows) {
  const held = [...shape.deferred].filter((d) => d.startsWith(`${table}.`)).map((d) => d.slice(table.length + 1));
  if (!held.length) return;
  const keys = shape.keys.get(table) ?? ['id'];
  for (const row of rows) {
    const set = held.filter((c) => row[c] !== null && row[c] !== undefined && shape.types.has(`${table}.${c}`));
    if (!set.length) continue;
    const values = [...set.map((c) => asParam(row[c], shape.types.get(`${table}.${c}`))), ...keys.map((k) => row[k])];
    await query(`UPDATE ${quote(table)} SET ${set.map((c, i) => `${quote(c)} = $${i + 1}`).join(', ')}
      WHERE ${keys.map((k, i) => `${quote(k)} = $${set.length + i + 1}`).join(' AND ')}`, values);
  }
}

/**
 * Makes rows what they are to be, inside a transaction already open: `changes` are { table, row, target }, `row`
 * what it is to be (null: deleted) and `target` what it is now (null: not there). Deleted first, children before
 * parents; then written, parents first, with a unique number two rows trade moved out of the way before.
 */
async function applyChanges(query, shape, order, changes) {
  const of = (t) => changes.filter((c) => c.table === t);
  for (const t of [...order].reverse()) {
    const keys = shape.keys.get(t) ?? ['id'];
    for (const c of of(t)) {
      if (c.row || !c.target) continue;
      await query(`DELETE FROM ${quote(t)} WHERE ${keys.map((k, i) => `${quote(k)} = $${i + 1}`).join(' AND ')}`, keys.map((k) => c.target[k]));
    }
  }
  let parked = 0;
  for (const t of order) {
    const numbers = (shape.uniqueInts.get(t) ?? []).filter((col) => shape.types.has(`${t}.${col}`));
    if (!numbers.length) continue;
    const keys = shape.keys.get(t) ?? ['id'];
    for (const c of of(t)) {
      if (!c.row || !c.target || numbers.every((col) => String(c.row[col]) === String(c.target[col]))) continue;
      await query(`UPDATE ${quote(t)} SET ${numbers.map((col, i) => `${quote(col)} = $${i + 1}`).join(', ')}
        WHERE ${keys.map((k, i) => `${quote(k)} = $${numbers.length + i + 1}`).join(' AND ')}`,
      [...numbers.map(() => PARKED + (parked += 1)), ...keys.map((k) => c.target[k])]);
    }
  }
  for (const t of order) await writeRows(query, shape, t, of(t).filter((c) => c.row).map((c) => c.row), { hold: shape.deferred, careful: true });
  for (const t of order) await fillHeld(query, shape, t, of(t).filter((c) => c.row).map((c) => c.row));
}

const later = (a, b) => new Date(a ?? 0).getTime() > new Date(b ?? 0).getTime();

/** A row changed in both places, as one, when they changed different things in it; null when they changed the same thing differently. */
/**
 * A row changed in both places, as one, when they changed different things in it. When they changed the same thing
 * differently, the clashes, and the row each choice makes: everything else in it merged either way, so a choice
 * settles only the things that clash (choosing never loses another field either place changed).
 */
function mergeRow(columns, base, mine, theirs, hereRow, homeRow) {
  const row = { ...homeRow };
  const clashes = [];
  for (const [i, c] of columns.entries()) {
    if (mine[i] === base[i]) continue;
    if (theirs[i] === base[i]) row[c] = hereRow[c];
    else if (mine[i] !== theirs[i]) {
      if (LATEST.has(c)) { if (later(hereRow[c], homeRow[c])) row[c] = hereRow[c]; } else clashes.push(c);
    }
  }
  if (!clashes.length) return { row };
  const ifMine = { ...row };
  for (const c of clashes) ifMine[c] = hereRow[c];
  return { clashes, ifMine, ifHome: row };
}

/**
 * Three ways, table by table: what to write home, what changed only at home, and what changed in both places alike
 * or not. `base` is { table: { key: fingerprint } }; `here` and `home` are { table: rows }.
 */
export function planTables({ types, keysOf, columnsOf, tables, base, here, home }) {
  const plan = { write: [], remove: [], conflicts: [], fromHome: 0, merged: 0 };
  for (const t of tables) {
    const columns = columnsOf(t);
    const keys = keysOf(t);
    const index = (rows) => new Map((rows ?? []).map((row) => [keyOf(keys, row), { row, print: fingerprint(types, t, row, columns) }]));
    const b = base?.[t] ?? {};
    const h = index(here[t]);
    const m = index(home[t]);
    for (const key of new Set([...Object.keys(b), ...h.keys(), ...m.keys()])) {
      const was = b[key] ?? null;
      const mine = h.get(key)?.print ?? null;
      const theirs = m.get(key)?.print ?? null;
      if (same(mine, was)) { if (!same(theirs, was)) plan.fromHome += 1; continue; }
      if (same(theirs, mine)) continue;
      const hereRow = h.get(key)?.row ?? null;
      const homeRow = m.get(key)?.row ?? null;
      if (same(theirs, was)) {
        (hereRow ? plan.write : plan.remove).push({ table: t, key, row: hereRow, target: homeRow });
        continue;
      }
      const merged = hereRow && homeRow && was ? mergeRow(columns, was, mine, theirs, hereRow, homeRow) : { clashes: [] };
      if (merged.row) {
        plan.merged += 1;
        plan.write.push({ table: t, key, row: merged.row, target: homeRow });
        continue;
      }
      // Deleted on one side, or added on both: no row to merge, so a choice takes one side's row as it is.
      plan.conflicts.push({ table: t, key, here: hereRow, home: homeRow, fields: merged.clashes, ifMine: merged.ifMine ?? hereRow, ifHome: merged.ifHome ?? homeRow });
    }
  }
  return plan;
}

/** The clashes a universe waits on, as a short fingerprint: a choice made on these settles only these. */
function printOfClashes(conflicts, printRow) {
  return createHash('sha256').update(JSON.stringify(conflicts.map((c) => [c.table, c.key, c.fields ?? [], c.here && printRow(c.table, c.here), c.home && printRow(c.table, c.home)]))).digest('hex').slice(0, 12);
}

/** The changes that make `to`'s rows the same as `from`'s, table by table. */
function differences({ types, keysOf, columnsOf, tables, from, to }) {
  const changes = [];
  for (const t of tables) {
    const columns = columnsOf(t);
    const keys = keysOf(t);
    const there = new Map((to[t] ?? []).map((row) => [keyOf(keys, row), row]));
    for (const row of from[t] ?? []) {
      const key = keyOf(keys, row);
      const target = there.get(key) ?? null;
      there.delete(key);
      if (!target || !same(fingerprint(types, t, row, columns), fingerprint(types, t, target, columns))) changes.push({ table: t, key, row, target });
    }
    for (const [key, target] of there) changes.push({ table: t, key, row: null, target });
  }
  return changes;
}

/** Fingerprints of a set of tables, for the base. */
function printsOf({ types, keysOf, columnsOf, tables, rows }) {
  const prints = {};
  for (const t of tables) {
    const columns = columnsOf(t);
    prints[t] = Object.fromEntries((rows[t] ?? []).map((row) => [keyOf(keysOf(t), row), fingerprint(types, t, row, columns)]));
  }
  return prints;
}

/** How a row is named to the author. */
const nameOf = (row) => {
  if (!row) return null;
  for (const c of ['name', 'title', 'label', 'heading', 'slug', 'filename']) if (typeof row[c] === 'string' && row[c].trim()) return row[c].trim().slice(0, 80);
  if (row.page_number !== undefined && row.page_number !== null) return `page ${row.page_number}`;
  return null;
};
const kindOf = (table) => KINDS[table] ?? table.replace(/_/g, ' ');

/** A value as the author reads it, kept short: what each place has, so a choice is never made blind. */
function shown(value, most = 140) {
  if (value === null || value === undefined || value === '') return null;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return `a file of ${value.length} bytes`;
  const text = typeof value === 'string' ? value : value instanceof Date ? value.toISOString().slice(0, 10) : JSON.stringify(value);
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > most ? `${flat.slice(0, most - 1)}…` : flat;
}

/**
 * Two long texts, each shown from a little before where they first differ: cut at the same place from the start,
 * two biographies that part ways late would read the same.
 */
function contrasted(a, b) {
  const [x, y] = [shown(a, Infinity), shown(b, Infinity)];
  if (x === null || y === null || (x.length <= 140 && y.length <= 140)) return [shown(a), shown(b)];
  let first = 0;
  while (first < x.length && first < y.length && x[first] === y[first]) first += 1;
  const from = Math.max(0, first - 40);
  const cut = (text) => `${from ? '…' : ''}${text.slice(from, from + 139)}${text.length > from + 139 ? '…' : ''}`;
  return [cut(x), cut(y)];
}

const describe = (conflicts) => conflicts.slice(0, 20).map((c) => ({
  table: c.table,
  kind: kindOf(c.table),
  name: nameOf(c.here ?? c.home),
  how: !c.here ? 'deleted here, changed at home' : !c.home ? 'changed here, deleted at home' : c.fields?.length ? 'changed in both places' : 'added in both places',
  fields: (c.fields ?? []).map((f) => {
    const [here, home] = contrasted(c.here?.[f], c.home?.[f]);
    return { field: f.replace(/_/g, ' '), here, home };
  }),
}));

/** A value written out whole, for the record of what a choice replaced. */
function written(value) {
  if (value === null || value === undefined) return 'empty';
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return `a file of ${value.length} bytes (whole in written-over.jsonl)`;
  const text = typeof value === 'string' ? value : value instanceof Date ? value.toISOString() : JSON.stringify(value);
  return text.replace(/\n/g, '\n        ');
}
// Not worth a line in the record: they say which row it is, or when it last changed.
const BOOKKEEPING = new Set(['id', 'project_id', 'universe_id', 'created_at', 'updated_at']);

/** What broke, in the author's words, when a universe could not go home as it is. */
function brokeOf(error) {
  if (error?.code === '23503') {
    const missing = String(error.detail ?? '').match(/is not present in table "([^"]+)"/)?.[1];
    return `${capital(an(kindOf(error.table ?? 'thing')))} in it points to ${missing ? an(kindOf(missing)) : 'something'} that was deleted at home.`;
  }
  if (error?.code === '23505') {
    const column = String(error.detail ?? '').match(/^Key \(([^)]+)\)/)?.[1];
    return `Another ${kindOf(error.table ?? 'thing')} already has that ${column ? column.replace(/_/g, ' ').replace(/^lower\(|\)$/g, '') : 'name'} at home.`;
  }
  return `Postgres said: ${error?.message ?? 'nothing'}`;
}
const an = (word) => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** A failure that is the connection's (try again), not the universe's (it cannot be merged as it is). */
const lostConnection = (error) => /^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EHOSTUNREACH|ENETUNREACH|57P01|57P02|57P03|08000|08001|08003|08004|08006)$/.test(String(error?.code))
  || /connection terminated|connection (was )?closed|connection error/i.test(String(error?.message));

/** The file in words beside the file of rows a choice replaced. */
export const readableOf = (keptFile) => keptFile.replace(/\.jsonl$/, '') + '.txt';

/** JSON for the files kept, with bytes as text. */
const toFile = (value) => JSON.stringify(value, (_key, v) => {
  if (v && v.type === 'Buffer' && Array.isArray(v.data)) return { __bytes: Buffer.from(v.data).toString('base64') };
  if (v instanceof Uint8Array) return { __bytes: Buffer.from(v).toString('base64') };
  return v;
});

async function writeBase(baseFile, base) {
  const temp = `${baseFile}.tmp`;
  await writeFile(temp, toFile(base), { mode: 0o600 });
  await rename(temp, baseFile);
}

/** Reads what the copy was when taken (or last brought back). */
export async function readBase(baseFile) {
  const base = JSON.parse(await readFile(baseFile, 'utf8'));
  if (base?.format !== AWAY_FORMAT) throw new AwayError('format', 'That is not a copy Desk took.');
  if (base.version !== AWAY_VERSION) throw new AwayError('format', 'This copy was taken by another version of Desk. Bring it back with that version.');
  return base;
}

/** Where a database's schema stands, as something only the author can settle when it is not current. */
async function mustBeCurrent(db) {
  const status = await statusWith(db);
  if (status.state === 'ahead') throw new AwayError('ahead', 'Your Postgres was set up by a newer Contesora. Update Contesora Desk first.');
  if (status.state === 'empty') throw new AwayError('empty', 'Your Postgres has no Contesora database in it.');
  if (status.state === 'behind') {
    throw new AwayError('behind', `Your Postgres is behind this version of Contesora by ${status.pending.length} update${status.pending.length === 1 ? '' : 's'}.`, { pending: status.pending.length });
  }
}

/**
 * Copies every universe from `home` (the author's Postgres) into `here` (Desk's own database, new: a copy is never
 * taken over another), and writes the base to `baseFile`. Either may be a connection string or an open driver.
 * Resolves with what was taken.
 */
export async function takeCopy({ home, here, baseFile, now = new Date() }) {
  const from = await reach(home);
  const to = await reach(here);
  try {
    await mustBeCurrent(from.db);
    await migrateWith(to.db);
    if ((await to.db.query('SELECT count(*)::int AS n FROM stories')).rows[0].n) throw new AwayError('occupied', 'There is already a copy here.');
    // One consistent read, touching nothing.
    const taken = await from.db.exclusive(async (query) => {
      await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const db = { query };
      const shape = await shapeOf(db);
      const universes = [];
      for (const u of await universesIn(db)) universes.push({ ...u, tables: await readUniverse(db, shape, u.id) });
      const shared = await readShared(db, shape);
      // The accounts the universes point to, and the operator's always: what the author makes on the copy is made in
      // their name at home.
      const wanted = new Map();
      for (const tables of [...universes.map((u) => u.tables), shared]) {
        for (const [t, rows] of Object.entries(tables)) {
          for (const l of shape.links) {
            if (l.t !== t || !PEOPLE.has(l.rt)) continue;
            for (const row of rows) if (row[l.c] !== null && row[l.c] !== undefined) wanted.set(`${l.rt}\u0001${l.rc}\u0001${row[l.c]}`, [l.rt, l.rc, row[l.c]]);
          }
        }
      }
      const people = {};
      const add = (t, rows) => {
        const keys = shape.keys.get(t) ?? ['id'];
        const known = new Set((people[t] ?? []).map((r) => keyOf(keys, r)));
        people[t] = [...(people[t] ?? []), ...rows.filter((r) => !known.has(keyOf(keys, r)))];
      };
      for (const [rt, rc, value] of wanted.values()) add(rt, (await query(`SELECT * FROM ${quote(rt)} WHERE ${quote(rc)} = $1`, [value])).rows);
      const operator = (await query('SELECT * FROM accounts WHERE is_operator')).rows[0] ?? null;
      if (operator) add('accounts', [operator]);
      return { shape, universes, shared, people, operatorId: operator?.id ?? null };
    });

    const mine = await shapeOf(to.db);
    await to.db.exclusive(async (query) => {
      // This copy's own operator, made with it, gives way to the author's.
      if (taken.operatorId) await query('DELETE FROM accounts WHERE is_operator AND id <> $1', [taken.operatorId]);
      for (const [t, rows] of Object.entries(taken.people)) await writeRows(query, mine, t, rows, { keepExisting: true });
      for (const [t, rows] of Object.entries(taken.shared)) await writeRows(query, mine, t, rows);
      for (const t of mine.order) for (const u of taken.universes) await writeRows(query, mine, t, u.tables[t] ?? [], { hold: mine.deferred });
      for (const t of mine.order) for (const u of taken.universes) await fillHeld(query, mine, t, u.tables[t] ?? []);
    });

    const { shape } = taken;
    const columns = Object.fromEntries([...shape.set, ...shape.shared].map((t) => [t, shape.columns.get(t) ?? []]));
    const ways = { types: shape.types, keysOf: (t) => shape.keys.get(t) ?? ['id'], columnsOf: (t) => columns[t] ?? [] };
    const base = {
      format: AWAY_FORMAT,
      version: AWAY_VERSION,
      takenAt: now.toISOString(),
      operatorId: taken.operatorId,
      columns,
      universes: taken.universes.map((u) => ({ id: u.id, title: u.title, rows: printsOf({ ...ways, tables: shape.set, rows: u.tables }) })),
      shared: printsOf({ ...ways, tables: shape.shared, rows: taken.shared }),
    };

    // The copy reads back as Postgres had it, every row, or it is not used: a value that changed on the way (bytes,
    // a time, a list) would later look like the author's change and be written home.
    const unlike = new Set();
    const compare = (prints, rows) => {
      for (const [t, byKey] of Object.entries(printsOf({ ...ways, tables: Object.keys(prints), rows }))) {
        const want = prints[t] ?? {};
        if (Object.keys(byKey).length !== Object.keys(want).length) unlike.add(t);
        for (const [key, print] of Object.entries(byKey)) if (!same(print, want[key] ?? null)) unlike.add(t);
      }
    };
    for (const u of base.universes) compare(u.rows, await readUniverse(to.db, mine, u.id));
    compare(base.shared, await readShared(to.db, { shared: Object.keys(base.shared).filter((t) => mine.columns.has(t)) }));
    if (unlike.size) {
      throw new AwayError('unfaithful', `The copy did not read back the same as your Postgres (${[...unlike].map(kindOf).join(', ')}), so it was not kept.`, { tables: [...unlike] });
    }
    await writeBase(baseFile, base);
    return {
      takenAt: base.takenAt,
      universes: taken.universes.map((u) => ({ id: u.id, title: u.title, rows: Object.values(u.tables).reduce((n, rows) => n + rows.length, 0) })),
    };
  } finally {
    await from.done();
    await to.done();
  }
}

/**
 * Whether `home` is the database the copy came from, before Desk keeps a connection string the author entered again
 * (a password changed at home, say): how many of the copy's universes it holds, and where its schema stands.
 */
export async function checkHome({ home, baseFile }) {
  const base = await readBase(baseFile);
  const to = await reach(home);
  try {
    const status = await statusWith(to.db);
    if (status.state === 'empty') return { state: 'empty', found: 0, of: base.universes.length };
    const ids = base.universes.map((u) => u.id);
    const found = ids.length ? (await to.db.query("SELECT count(*)::int AS n FROM stories WHERE type = 'universe' AND id = ANY($1)", [ids])).rows[0].n : 0;
    return { state: status.state, found, of: ids.length };
  } finally {
    await to.done();
  }
}

/** Runs `fn` in one transaction that reads and writes at one snapshot, again when a change made meanwhile stops it. */
async function atOneSnapshot(db, fn) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await db.exclusive(async (query, script) => {
        await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        return fn(query, script);
      });
    } catch (error) {
      if (error.code !== '40001' || attempt >= 4) throw error;
    }
  }
}

/**
 * Brings the copy back (see the top of this file). The author settles a universe that waits with `mine` or `homes`:
 * wherever both places changed the same thing, theirs or the one at home; everything else merges as it would have.
 * A universe deleted in one place is deleted in the other (`mine` for one deleted here, `homes` for one deleted at
 * home) or put back from it. A universe that could not be brought back at all is settled whole with `wholeMine` (the
 * one at home becomes the copy) or `wholeHome` (the copy becomes the one at home). Every row a choice writes over is
 * kept first, a line each, in `keptFile`. Either database may be a connection string or an open driver. Resolves
 * with what happened to each universe.
 */
export async function bringBack({ here, home, baseFile, keptFile, mine = [], homes = [], wholeMine = [], wholeHome = [], now = () => new Date() }) {
  const base = await readBase(baseFile);
  const from = await reach(here);
  const to = await reach(home);
  try {
    await mustBeCurrent(to.db);
    await migrateWith(from.db);
    const hereShape = await shapeOf(from.db);
    const homeShape = await shapeOf(to.db);
    const types = new Map([...hereShape.types, ...homeShape.types]);
    const keysOf = (t) => homeShape.keys.get(t) ?? hereShape.keys.get(t) ?? ['id'];
    const columnsOf = (t) => base.columns[t] ?? (hereShape.columns.get(t) ?? []).filter((c) => homeShape.types.has(`${t}.${c}`));
    const ways = { types, keysOf, columnsOf };
    // Every row a choice replaces: whole, a line each, to restore from; and in words beside it, for the author, with
    // what each replaced field said, whole.
    let keptRows = 0;
    const keep = async (universe, title, side, changes) => {
      const kept = changes.filter((c) => c.target);
      if (!kept.length || !keptFile) return;
      keptRows += kept.length;
      const at = now();
      await appendFile(keptFile, `${kept.map((c) => toFile({ at: at.toISOString(), universe, title, side, table: c.table, row: c.target })).join('\n')}\n`, { mode: 0o600 });
      const when = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
      const words = kept.map((c) => {
        const where = c.row ? (side === 'home' ? 'replaced at home' : 'replaced in your copy') : (side === 'home' ? 'deleted at home' : 'deleted from your copy');
        const columns = columnsOf(c.table).filter((col) => !BOOKKEEPING.has(col) && col in c.target);
        const changed = c.row
          ? columns.filter((col) => fingerprint(types, c.table, c.target, [col])[0] !== fingerprint(types, c.table, c.row, [col])[0])
          : columns.filter((col) => c.target[col] !== null && c.target[col] !== '');
        return [`${when}  ${title}, ${where}: the ${kindOf(c.table)}${nameOf(c.target) ? ` "${nameOf(c.target)}"` : ''}`,
          ...changed.map((col) => `    ${col.replace(/_/g, ' ')} was: ${written(c.target[col])}`)].join('\n');
      });
      await appendFile(readableOf(keptFile), `${words.join('\n')}\n\n`, { mode: 0o600 });
    };

    // The shared characters and creatures first, so a universe's rows can point to one made here. Only added to or
    // changed at home, never deleted there; then the copy takes what home has.
    const sharedTables = homeShape.shared.filter((t) => hereShape.shared.includes(t));
    const sharedHere = await readShared(from.db, { shared: sharedTables });
    await atOneSnapshot(to.db, async (query) => {
      const sharedHome = await readShared({ query }, { shared: sharedTables });
      const plan = planTables({ ...ways, tables: sharedTables, base: base.shared, here: sharedHere, home: sharedHome });
      for (const t of sharedTables) await writeRows(query, homeShape, t, plan.write.filter((c) => c.table === t).map((c) => c.row), { careful: true });
    });
    const sharedNow = await readShared(to.db, { shared: sharedTables });
    await from.db.exclusive(async (query) => {
      for (const t of sharedTables) await writeRows(query, hereShape, t, sharedNow[t] ?? [], { careful: true });
    });
    base.shared = printsOf({ ...ways, tables: sharedTables, rows: sharedNow });
    await writeBase(baseFile, base);

    const known = new Map(base.universes.map((u) => [u.id, u]));
    const ids = [...new Set([...base.universes.map((u) => u.id), ...(await universesIn(from.db)).map((u) => u.id), ...(await universesIn(to.db)).map((u) => u.id)])];
    const tables = [...new Set([...homeShape.order, ...hereShape.order])];

    const bringOne = async (id) => {
      const was = known.get(id) ?? null;
      const whole = wholeMine.includes(id) ? 'mine' : wholeHome.includes(id) ? 'home' : null;
      // A choice can name the clashes it was made on (id@print): if they have changed since, the universe waits again.
      const named = (list) => list.map((entry) => String(entry).split('@')).find(([chosen]) => chosen === id) ?? null;
      const pickedMine = named(mine);
      const pickedHome = named(homes);
      const choice = whole ?? (pickedMine ? 'mine' : pickedHome ? 'home' : null);
      const promised = (pickedMine ?? pickedHome)?.[1] ?? null;
      const outcome = await atOneSnapshot(to.db, async (query) => {
        const hereRows = await readUniverse(from.db, hereShape, id);
        const homeRows = await readUniverse({ query }, homeShape, id);
        const title = hereRows.stories[0]?.title ?? homeRows.stories[0]?.title ?? was?.title ?? 'A universe';
        const flags = {
          newHere: !was && hereRows.stories.length > 0,
          newAtHome: !was && homeRows.stories.length > 0,
          deletedHere: Boolean(was) && !hereRows.stories.length && homeRows.stories.length > 0,
          deletedAtHome: Boolean(was) && hereRows.stories.length > 0 && !homeRows.stories.length,
        };
        // Whole: one place becomes the other, nothing merged (the copy taking home's is done below, as it always is).
        const replace = async () => {
          const changes = differences({ ...ways, tables, from: hereRows, to: homeRows });
          await keep(id, title, 'home', changes);
          await applyChanges(query, homeShape, homeShape.order, changes);
          return { title, flags, chose: 'mine', whole: true, wrote: changes.filter((c) => c.row).length, removed: changes.filter((c) => !c.row).length, fromHome: 0 };
        };
        if (whole === 'home') return { title, flags, chose: 'home', whole: true, wrote: 0, removed: 0, fromHome: 0 };
        if (whole === 'mine') return replace();

        const plan = planTables({ ...ways, tables, base: was?.rows ?? {}, here: hereRows, home: homeRows });
        const changedHere = plan.write.length + plan.remove.length;
        const held = plan.conflicts.length ? 'conflicts'
          : flags.deletedHere ? 'deleted here'
            : flags.deletedAtHome && changedHere ? 'deleted at home'
              : null;
        const print = held === 'conflicts' ? printOfClashes(plan.conflicts, (t, r) => fingerprint(types, t, r, columnsOf(t)).join()) : held;
        const stale = Boolean(choice && promised && promised !== print);
        if (held && (!choice || stale)) {
          return { title, flags, held, print, stale, conflicts: describe(plan.conflicts), more: Math.max(0, plan.conflicts.length - 20), waiting: changedHere, fromHome: plan.fromHome };
        }
        // Deleted in one place: deleted in the other too, or put back from it, all of it.
        if (held === 'deleted here' || held === 'deleted at home') {
          if (choice === 'mine') return replace();
          return { title, flags, chose: 'home', wrote: 0, removed: 0, fromHome: plan.fromHome };
        }
        // Wherever both changed the same thing, theirs or home's; everything else in those rows, and in the
        // universe, as it merges.
        const settled = choice === 'mine'
          ? plan.conflicts.map((c) => ({ table: c.table, key: c.key, row: c.ifMine, target: c.home }))
          : plan.conflicts.filter((c) => c.ifHome && c.home && c.ifHome !== c.home).map((c) => ({ table: c.table, key: c.key, row: c.ifHome, target: c.home }));
        if (choice === 'mine') await keep(id, title, 'home', settled);
        await applyChanges(query, homeShape, homeShape.order, [...plan.write, ...plan.remove, ...settled]);
        return {
          title, flags, chose: choice, wrote: plan.write.length + settled.filter((c) => c.row).length, removed: plan.remove.length + settled.filter((c) => !c.row).length,
          merged: plan.merged, fromHome: plan.fromHome, settled: choice ? plan.conflicts.length : 0,
        };
      });
      if (outcome.held) return { id, state: 'held', ...outcome };

      // The copy of the universe becomes what home has now, and its base moves on.
      const homeNow = await readUniverse(to.db, homeShape, id);
      const hereNow = await readUniverse(from.db, hereShape, id);
      const changes = differences({ ...ways, tables, from: homeNow, to: hereNow });
      if (outcome.chose === 'home') await keep(id, outcome.title, 'here', changes);
      if (changes.length) await from.db.exclusive((query) => applyChanges(query, hereShape, hereShape.order, changes));
      base.universes = base.universes.filter((u) => u.id !== id);
      if (homeNow.stories.length) base.universes.push({ id, title: homeNow.stories[0].title, rows: printsOf({ ...ways, tables, rows: homeNow }) });
      await writeBase(baseFile, base);
      const quiet = !outcome.chose && !outcome.wrote && !outcome.removed && !outcome.fromHome;
      return { id, state: quiet ? 'unchanged' : 'brought', ...outcome };
    };

    // A universe not brought back: the connection's fault (try again), or its own (it cannot be merged as it is: what
    // broke, and how much making one place match the other would replace in each).
    const failed = async (id, error) => {
      const title = known.get(id)?.title ?? 'A universe';
      if (lostConnection(error)) return { id, state: 'failed', why: 'connection', title, error: error.message };
      let counts = null;
      try {
        const hereRows = await readUniverse(from.db, hereShape, id);
        const homeRows = await readUniverse(to.db, homeShape, id);
        const plan = planTables({ ...ways, tables, base: known.get(id)?.rows ?? {}, here: hereRows, home: homeRows });
        counts = { changedHere: plan.write.length + plan.remove.length + plan.conflicts.length, changedAtHome: plan.fromHome + plan.conflicts.length };
      } catch { /* the counts are a help, not a need */ }
      return { id, state: 'failed', why: 'data', title, error: error.message, broke: brokeOf(error), ...counts };
    };
    const done = [];
    const again = [];
    for (const id of ids) {
      try {
        done.push(await bringOne(id));
      } catch (error) {
        // A row pointing to one in a universe not brought back yet: tried again after the others.
        if (error.code === '23503') again.push(id);
        else done.push(await failed(id, error));
      }
    }
    for (const id of again) {
      try {
        done.push(await bringOne(id));
      } catch (error) {
        done.push(await failed(id, error));
      }
    }
    return { takenAt: base.takenAt, universes: done, kept: keptRows };
  } finally {
    await from.done();
    await to.done();
  }
}
