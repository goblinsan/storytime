/**
 * The universe's new view (docs/story-shaping-plan.md, step 1): the tree the
 * left navigation shows, whatever the author has chosen in view, and the one
 * conversation that follows what is in view.
 *
 *   GET  /api/universe-view/:id/tree                 every story and every part of the universe, nested
 *   GET  /api/universe-view/:id/item/:kind/:itemId   one thing in view, as it is recorded
 *   POST /api/universe-view/:id/converse             talk about what is in view, pictures included
 *   GET  /api/universe-view/:id/inspiration          its pictures for Inspiration, each with whether its layers are made
 *   GET  /api/universe-view/:id/inspiration/:pictureId/:which   a picture, the outline of what is near in it, or its far scene
 *   POST /api/universe-view/:id/inspiration/:pictureId/layers   give a picture depth: its outline and far scene, drawn by ChatGPT
 *   POST /api/universe-view/:id/inspiration/:pictureId/layers/stop   stop giving it depth
 *
 * The operator's instance and Desk only.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import db from '../db.js';
import { agentEnabled, agentLabel, runAgent } from '../canonAgent.js';
import { describeRecord } from '../recordContext.js';
import { MEDIA_ROUTE, keepBytes, readKept } from '../mediaStore.js';
import { BoundaryError } from '../../runner/boundary.js';
import { NotDrawn, cannotDraw, codexReady, drawWithCodex } from '../codexDraw.js';
import { FAR_PROMPT, OUTLINE_PROMPT, depthOffer } from '../pictureLayers.js';
import { CHANGEABLE, LIST_FIELDS, buildViewPrompt, chapterWords, readChanges, readViewAnswer } from '../universeViewAgent.js';
import { parseList } from '../arcActs.js';
import { actName, planIsEmpty, planOf, plansIn } from '../storyPlan.js';
import { audienceOf, formOf } from '../workForms.js';
import { buildMovementPrompt, chapterLines, fingerprintOf, readMovement } from '../storyMovement.js';
import { beatsToPlace, buildPlacingPrompt, keptStructure, plannedLength, readPlacing, structureByKey, structureChoices, structureView } from '../storyStructures.js';
import { fairShare, nameMatch, recordsMentioning } from '../deskLookup.js';
import { buildFamilyTrees } from '../story-harness/familyTree.js';
import { readEdge } from '../tieWords.js';
import { SHELVES, onShelf, shelfOf } from '../technologyShelf.js';
import { placeInYear } from '../placeInYear.js';

const router = Router();

const parseJson = (value, fallback) => {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return fallback; }
};

/** The record kinds, as the tree names them, with where each is kept. */
const RECORDS = {
  character: { table: 'characters', name: 'name', extra: 'role', pictures: ['character'] },
  place: { table: 'locations', name: 'name', extra: 'region_type', pictures: ['location', 'place'] },
  event: { table: 'timeline_events', name: 'title', extra: 'date', pictures: ['event', 'timeline_event'] },
  society: { table: 'factions', name: 'name', extra: null, pictures: ['faction', 'faction_crest', 'society'] },
  creature: { table: 'bestiary', name: 'name', extra: 'category', pictures: ['creature', 'bestiary'] },
  technology: { table: 'technologies', name: 'name', extra: 'classification', pictures: ['technology'] },
  religion: { table: 'religions', name: 'name', extra: null, pictures: ['religion'] },
};
/** A tie's entity type, as the tree's kind. */
const TIE_KIND = { character: 'character', faction: 'society', location: 'place', event: 'event', creature: 'creature', technology: 'technology', religion: 'religion' };
/** The tree's kind, as a tie's entity type: the other way round. */
const TIE_ENTITY = { character: 'character', society: 'faction', place: 'location', religion: 'religion' };
/**
 * The ties the author sets directly on a record, not through the conversation, each with who may stand at its
 * first end and what stands at its second: a society, a place or a person follows a faith; a society or a
 * person rules a place, or contests it.
 */
const SET_TIES = {
  follows: { from: ['society', 'place', 'character'], to: 'religion' },
  rules: { from: ['society', 'character'], to: 'place' },
  contests: { from: ['society', 'character'], to: 'place' },
};
/** The record kinds kept in the first app's tables, which have no protection flag and no time of change. */
const PLAIN = new Set(['religion']);
const protectionOf = (kind) => (PLAIN.has(kind) ? 'false AS protected' : 'is_protected AS protected');

/** Rows with a parent among them, as a tree; orphans at the top. */
function nest(rows) {
  const byId = new Map(rows.map((r) => [r.id, { ...r, children: [] }]));
  const top = [];
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : null;
    if (parent) parent.children.push(node); else top.push(node);
  }
  const strip = (n) => ({ id: n.id, name: n.name, detail: n.detail ?? null, ...(n.children.length ? { children: n.children.map(strip) } : {}) });
  return top.map(strip);
}

/** The stories: works that are not a part of another or a telling of another, each with its chapters and tellings. */
async function storiesOf(universeId) {
  const works = await db.all(`
    SELECT id, title, type, adapted_from_id AS "adaptedFromId", parent_id AS "parentId", part_number AS "partNumber",
      description, metadata, length(content)::int AS "proseLength", updated_at AS "updatedAt"
    FROM derivative_works WHERE project_id = ? ORDER BY created_at`, universeId);
  const roots = works.filter((w) => !w.parentId);
  const rootIds = new Set(roots.map((w) => w.id));
  return roots.filter((w) => !w.adaptedFromId || !rootIds.has(w.adaptedFromId)).map((w) => {
    const parts = works.filter((p) => p.parentId === w.id).sort((a, b) => (a.partNumber ?? 0) - (b.partNumber ?? 0));
    const shape = (parseJson(w.metadata, {}) ?? {}).shape ?? {};
    return {
      id: w.id,
      title: w.title,
      type: w.type,
      chapters: parts.map((p) => ({ id: p.id, title: p.title, number: p.partNumber })),
      tellings: roots.filter((t) => t.adaptedFromId === w.id).map((t) => ({ id: t.id, title: t.title, type: t.type })),
      // Where it stands, for the stories side by side.
      written: parts.filter((p) => p.proseLength > 0).length,
      openQuestions: Array.isArray(shape.openQuestions) ? shape.openQuestions.length : 0,
      decisions: Array.isArray(shape.decisions) ? shape.decisions.length : 0,
      seed: shape.seed ?? '',
      premise: shape.premise || w.description || '',
      touched: [w.updatedAt, ...parts.map((p) => p.updatedAt)].filter(Boolean).sort().at(-1) ?? null,
    };
  });
}

router.get('/:id/tree', async (req, res) => {
  const universe = await db.get('SELECT id, title FROM stories WHERE id = ? AND type = \'universe\'', req.params.id);
  if (!universe) return res.status(404).json({ error: 'There is no such universe.' });
  const u = universe.id;
  const [universes, stories, characters, places, events, societies, creatures, technologies, pictures, religions] = await Promise.all([
    db.all('SELECT id, title FROM stories WHERE type = \'universe\' ORDER BY title'),
    storiesOf(u),
    db.all(`SELECT id, name, role AS detail, (importance = 'principal') AS main FROM characters WHERE project_id = ? ORDER BY name`, u),
    db.all('SELECT id, name, replace(region_type, \'_\', \' \') AS detail, parent_id AS "parentId" FROM locations WHERE project_id = ? ORDER BY name', u),
    db.all('SELECT id, title AS name, date AS detail, parent_id AS "parentId", year, before_event_ids AS before FROM timeline_events WHERE project_id = ? ORDER BY year NULLS LAST, date, title', u),
    db.all('SELECT id, name FROM factions WHERE project_id = ? ORDER BY name', u),
    db.all('SELECT id, name, category AS detail FROM bestiary WHERE project_id = ? ORDER BY name', u),
    db.all('SELECT id, name, classification AS detail FROM technologies WHERE project_id = ? ORDER BY name', u),
    db.all(`SELECT id, title, caption, kind, subject_type AS "subjectType", subject_id AS "subjectId" FROM media_assets
      WHERE project_id = ? AND kind <> 'panel' ORDER BY created_at DESC`, u),
    db.all('SELECT id, name FROM religions WHERE project_id = ? ORDER BY name', u),
  ]);
  // Maps are not a part of their own: a place shows its own map, and the universe's own map is where Places opens.
  const others = pictures.filter((p) => p.kind !== 'map');
  for (const p of others) p.name = await pictureName(p);
  const slim = ({ id, name }) => ({ id, name });
  return res.json({
    universe,
    universes,
    stories,
    universeMap: await universeMapOf(u),
    // The parts, in the two sections the list shows them under. From the operator: "Societies, Religions,
    // Politics, and Technologies ... could all be grouped in a category for the left nav": that category is
    // Culture, the name his first app gave the same four. Creatures sit beside Places, where they are found.
    groups: [
      // `main`: recorded as a principal. The list shows these, and whoever belongs to what is in view, before everyone.
      { kind: 'character', label: 'Characters', section: 'universe', items: characters.map((c) => ({ id: c.id, name: c.name, detail: c.detail, main: Boolean(c.main) })) },
      { kind: 'place', label: 'Places', section: 'universe', items: nest(places), count: places.length },
      { kind: 'creature', label: 'Creatures', section: 'universe', items: creatures },
      { kind: 'event', label: 'Timeline', section: 'universe', items: nest(asTheyHappened(events)), count: events.length },
      { kind: 'picture', label: 'Pictures', section: 'universe', items: others.map(slim) },
      { kind: 'society', label: 'Societies', section: 'culture', items: societies },
      // Religions and Politics each open on a page of their own, so their rows work with nothing listed under them.
      { kind: 'religion', label: 'Religions', section: 'culture', items: religions, opensOn: 'religions' },
      { kind: 'politics', label: 'Politics', section: 'culture', items: [], count: null, opensOn: 'politics' },
      // `category`: the shelf a technology sits on (vehicle, medicine, weapon), or none, read from how its Kind begins.
      { kind: 'technology', label: 'Technologies', section: 'culture', items: technologies.map((t) => ({ id: t.id, name: t.name, detail: shelfOf(t.detail).rest, category: shelfOf(t.detail).shelf })) },
    ].map((g) => ({ ...g, count: g.count === undefined ? g.items.length : g.count })),
  });
});

/**
 * What to call a picture: its title, unless it has none or the title is a file
 * name; then its caption; then what it is a picture of.
 */
async function pictureName(p) {
  const title = String(p.title ?? '').trim();
  if (title && !/\.(png|jpe?g|webp|gif)$/i.test(title)) return title;
  if (String(p.caption ?? '').trim()) return String(p.caption).trim().slice(0, 80);
  const kind = Object.entries(RECORDS).find(([, spec]) => spec.pictures.includes(p.subjectType))?.[0];
  const spec = kind ? RECORDS[kind] : null;
  const subject = spec ? await db.get(`SELECT ${spec.name} AS name FROM ${spec.table} WHERE id = ?`, p.subjectId) : null;
  if (subject) return p.kind === 'map' ? `Map of ${subject.name}` : subject.name;
  if (p.subjectType === 'universe') return p.kind === 'map' ? 'Map of the universe' : 'The universe';
  return 'A picture';
}

/** The pictures recorded of something, newest first. */
async function picturesOf(universeId, subjectTypes, subjectId) {
  const rows = await db.all(`
    SELECT id, url, kind, title, caption, width, height, subject_type AS "subjectType", subject_id AS "subjectId"
    FROM media_assets WHERE project_id = ? AND subject_id = ? AND subject_type = ANY(?::text[]) AND kind <> 'panel'
    ORDER BY created_at DESC`, universeId, subjectId, subjectTypes);
  const out = [];
  for (const r of rows) out.push({ id: r.id, url: r.url, kind: r.kind, title: await pictureName(r), caption: r.caption, width: r.width, height: r.height });
  return out;
}

/** A record's ties, each with the other side named and kinded so it can be put in view. */
async function tiesOf(id) {
  const rows = await db.all(`
    SELECT source_entity_id AS source, source_entity_type AS "sourceType", target_entity_id AS target,
           target_entity_type AS "targetType", relationship_type AS type, notes
    FROM canon_relationships WHERE source_entity_id = ? OR target_entity_id = ? LIMIT 40`, id, id);
  const out = [];
  for (const r of rows) {
    const outward = r.source === id;
    const otherId = outward ? r.target : r.source;
    const kind = TIE_KIND[outward ? r.targetType : r.sourceType];
    const spec = RECORDS[kind];
    const other = spec ? await db.get(`SELECT ${spec.name} AS name FROM ${spec.table} WHERE id = ?`, otherId) : null;
    if (other) out.push({ type: r.type, outward, notes: r.notes || '', other: { kind, id: otherId, name: other.name } });
  }
  return out;
}

/** The stories whose chapters mention a name: where something turns up, said plainly as "mentioned in". */
async function mentionedIn(universeId, names) {
  const wanted = names.filter((n) => n && n.length >= 2).map(nameMatch);
  if (!wanted.length) return [];
  return db.all(`
    SELECT w.id, w.title, count(p.id)::int AS chapters
    FROM derivative_works w JOIN derivative_works p ON p.parent_id = w.id
    WHERE w.project_id = ? AND (${wanted.map(({ op }) => `p.content ${op} ? OR p.description ${op} ?`).join(' OR ')})
    GROUP BY w.id, w.title ORDER BY w.title`, universeId, ...wanted.flatMap(({ pattern }) => [pattern, pattern]));
}

/** A character's first name, when no one else in the universe has it in their name: how prose usually calls them. */
async function firstNameOf(universeId, name) {
  const first = String(name).replace(/^(Lord|Lady|Sir|Captain|Commander)\s+/i, '').split(/\s+/)[0];
  if (!first || first.length < 2 || first === name) return null;
  const shared = await db.get('SELECT count(*)::int AS n FROM characters WHERE project_id = ? AND name ~ ?', universeId, nameMatch(first).pattern);
  return shared?.n === 1 ? first : null;
}

/** The first sentence of a passage, for a summary in brief. */
const firstSentence = (text) => {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^.+?[.!?](?=\s|$)/);
  return (m ? m[0] : t).slice(0, 200);
};

/** What something is, in a line: its first sentence when that is short, otherwise its opening words, ended on a whole word. */
const inBrief = (text, most = 160) => {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  const first = t.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? t;
  if (first.length <= most) return first;
  return `${first.slice(0, most).replace(/\s+\S*$/, '').replace(/[,;:]$/, '')}…`;
};

/** A stored kind ("asteroid_cluster") as words ("asteroid cluster"). */
const words = (value) => (value == null || value === '' ? null : String(value).replace(/_/g, ' '));

/** The places a place is inside, outermost first: the way back up, level by level. */
async function trailOf(placeId) {
  return db.all(`
    WITH RECURSIVE up AS (
      SELECT id, name, parent_id, 0 AS depth FROM locations WHERE id = ?
      UNION ALL
      SELECT l.id, l.name, l.parent_id, up.depth + 1 FROM locations l JOIN up ON l.id = up.parent_id WHERE up.depth < 32
    )
    SELECT id, name FROM up WHERE depth > 0 ORDER BY depth DESC`, placeId);
}

/** The universe's own map, the one that opens first, as the picture the tree lists; null when it has none. */
const universeMapOf = (universeId) => db.get(`
  SELECT m.media_asset_id AS id FROM location_maps m
  WHERE m.project_id = ? AND m.location_id IS NULL ORDER BY m.is_primary DESC, m.created_at LIMIT 1`, universeId).then((row) => row ?? null);

/**
 * The maps drawn of a place, or of the universe itself (placeId null), the one that opens first leading.
 * Each carries its pins (a place inside, where it sits as fractions of the picture, whether anyone chose
 * that spot, and whether it has a map of its own to step down into) and what is inside the place but
 * drawn nowhere on it. `only` keeps one map: the picture chosen from the tree.
 */
async function mapsOf(universeId, placeId, only = null) {
  const maps = await db.all(`
    SELECT m.id, m.media_asset_id AS "pictureId", m.purpose, m.is_primary AS "opensFirst", a.url, a.title, a.width, a.height
    FROM location_maps m JOIN media_assets a ON a.id = m.media_asset_id
    WHERE m.project_id = ? AND ${placeId ? 'm.location_id = ?' : 'm.location_id IS NULL'}${only ? ' AND m.media_asset_id = ?' : ''}
    ORDER BY m.is_primary DESC, m.created_at`, ...[universeId, ...(placeId ? [placeId] : []), ...(only ? [only] : [])]);
  if (!maps.length) return [];
  const pins = await db.all(`
    SELECT p.map_id AS "mapId", l.id, l.name, l.region_type AS detail, left(l.description, 400) AS summary, p.x, p.y, p.status,
      (SELECT count(*)::int FROM locations c WHERE c.parent_id = l.id) AS inside,
      EXISTS (SELECT 1 FROM location_maps own WHERE own.location_id = l.id) AS "hasMap"
    FROM location_pins p JOIN locations l ON l.id = p.location_id
    WHERE p.map_id = ANY(?::text[]) ORDER BY l.name`, maps.map((m) => m.id));
  // What sits directly in the place; for the universe, the places nothing else holds.
  const within = placeId
    ? await db.all('SELECT id, name, region_type AS detail FROM locations WHERE parent_id = ? ORDER BY name', placeId)
    : await db.all(`SELECT l.id, l.name, l.region_type AS detail FROM locations l
        WHERE l.project_id = ? AND (l.parent_id IS NULL OR NOT EXISTS (SELECT 1 FROM locations p WHERE p.id = l.parent_id)) ORDER BY l.name`, universeId);
  return maps.map((m) => {
    const on = pins.filter((p) => p.mapId === m.id);
    return {
      id: m.id, pictureId: m.pictureId, title: m.title || '', purpose: m.purpose || '', opensFirst: Boolean(m.opensFirst),
      url: m.url, width: m.width ?? null, height: m.height ?? null,
      pins: on.map((p) => ({
        id: p.id, name: p.name, detail: words(p.detail), summary: inBrief(p.summary), x: Number(p.x), y: Number(p.y),
        guessed: p.status === 'proposed', inside: p.inside, hasMap: Boolean(p.hasMap),
      })),
      off: within.filter((c) => !on.some((p) => p.id === c.id)).map((c) => ({ id: c.id, name: c.name, detail: words(c.detail) })),
    };
  });
}

/** A character's name as prose usually says it: without a title, the first word. */
const calledBy = (name) => String(name).replace(/^(Lord|Lady|Sir|Captain|Commander)\s+/i, '').split(/\s+/)[0];

/**
 * The people a passage names, in the order it first names them, for the list of who belongs to what is in view.
 * A whole name counts; so does a first name, for the one person who has it, or, when several share it, for the
 * one of them recorded as a principal (prose says "Lyra" and means the Lyra the story is about).
 */
async function peopleNamedIn(universeId, text) {
  const body = String(text ?? '');
  if (!body.trim()) return [];
  const cast = await db.all(`SELECT id, name, role AS detail, (importance = 'principal') AS main FROM characters WHERE project_id = ?`, universeId);
  const sharing = new Map();
  for (const c of cast) {
    const first = calledBy(c.name);
    sharing.set(first, [...(sharing.get(first) ?? []), c]);
  }
  const found = [];
  for (const c of cast) {
    const first = calledBy(c.name);
    const others = sharing.get(first) ?? [];
    const mains = others.filter((o) => o.main);
    const byFirst = first.length >= 2 && first !== c.name && (others.length === 1 || (mains.length === 1 && mains[0].id === c.id));
    const at = [nameMatch(c.name).at(body), byFirst ? nameMatch(first).at(body) : -1].filter((n) => n >= 0);
    if (at.length) found.push({ id: c.id, name: c.name, detail: c.detail || null, at: Math.min(...at) });
  }
  return found.sort((a, b) => a.at - b.at).map(({ at, ...person }) => person);
}

/** The people an event lists (by id, or by name in older records). */
async function peopleOfEvent(universeId, listed) {
  const named = parseJson(listed, []);
  if (!Array.isArray(named) || !named.length) return [];
  const keys = named.map((n) => String(n));
  return db.all(`SELECT id, name, role AS detail FROM characters WHERE project_id = ? AND (id = ANY(?::text[]) OR name = ANY(?::text[])) ORDER BY name`, universeId, keys, keys);
}

/** The people recorded as being at a place, or anywhere inside it. */
const peopleAt = (universeId, placeId) => db.all(`
  WITH RECURSIVE within AS (
    SELECT id, 0 AS depth FROM locations WHERE id = ?
    UNION ALL
    SELECT l.id, within.depth + 1 FROM locations l JOIN within ON l.parent_id = within.id WHERE within.depth < 32
  )
  SELECT c.id, c.name, c.role AS detail FROM characters c
  WHERE c.project_id = ? AND c.current_location_id IN (SELECT id FROM within) ORDER BY (c.importance = 'principal') DESC, c.name`, placeId, universeId);

/**
 * Events that share a year, with the ones whose dates say where in the year they fall put in that order. The
 * others keep their places: sorted by the wording of their dates, "fifth day" came before "first day".
 */
function byPlaceInYear(group) {
  const placed = group.map((e, i) => ({ e, i, at: placeInYear(e.date) })).filter((x) => x.at !== null);
  if (placed.length < 2) return group;
  const inOrder = [...placed].sort((a, b) => a.at - b.at || a.i - b.i);
  const out = [...group];
  placed.forEach((slot, n) => { out[slot.i] = inOrder[n].e; });
  return out;
}

/** Whether anything records the order of events that share a year: a place in the year in their dates, or what comes before what. */
const orderRecorded = (group) => group.length < 2
  || group.some((e) => placeInYear(e.date) !== null)
  || group.some((e) => e.before.some((next) => next !== e.id && group.some((o) => o.id === next)));

/** Events that share a year, in the order they happened: each records what it comes before; a loop keeps the order given. */
function byWhatComesBefore(group) {
  if (group.length < 2) return group;
  const byId = new Map(group.map((e) => [e.id, e]));
  const waiting = new Map(group.map((e) => [e.id, 0]));
  for (const e of group) for (const next of e.before) if (byId.has(next) && next !== e.id) waiting.set(next, waiting.get(next) + 1);
  const ready = group.filter((e) => waiting.get(e.id) === 0);
  const out = [];
  while (ready.length) {
    const e = ready.shift();
    out.push(e);
    for (const next of e.before) {
      if (!byId.has(next) || next === e.id) continue;
      waiting.set(next, waiting.get(next) - 1);
      if (waiting.get(next) === 0) ready.push(byId.get(next));
    }
  }
  for (const e of group) if (!out.includes(e)) out.push(e);
  return out;
}

/**
 * The events of the left list in the order the timeline draws them, so the list and the drawing never disagree:
 * by year (those with none last), and within a year as the drawing orders them. The rows come by year already.
 */
function asTheyHappened(rows) {
  const events = rows.map((e) => ({ ...e, date: e.detail, before: (Array.isArray(parseJson(e.before, [])) ? parseJson(e.before, []) : []).map(String) }));
  const years = [...new Set(events.map((e) => e.year ?? null))];
  return years.flatMap((y) => byWhatComesBefore(byPlaceInYear(events.filter((e) => (e.year ?? null) === y))))
    .map(({ id, name, detail, parentId }) => ({ id, name, detail, parentId }));
}

/**
 * The timeline at one level, for drawing: the events directly inside an event, or the outermost ones (within
 * null), in the order they happened. Each carries the years it runs over (its own, and those of whatever is
 * inside it, so an event that holds others is a span), how many events are directly inside it, and what it was
 * in a line. Events with no year anywhere in them come apart, as undated.
 */
async function timelineOf(universeId, within = null) {
  const all = (await db.all(`SELECT id, title AS name, date, year, parent_id AS "parentId", description, before_event_ids AS before
    FROM timeline_events WHERE project_id = ? ORDER BY year NULLS LAST, date, title`, universeId))
    .map((e) => ({ ...e, before: (Array.isArray(parseJson(e.before, [])) ? parseJson(e.before, []) : []).map(String) }));
  const ids = new Set(all.map((e) => e.id));
  const under = new Map();
  for (const e of all) {
    const key = e.parentId && ids.has(e.parentId) ? e.parentId : null;
    under.set(key, [...(under.get(key) ?? []), e]);
  }
  const spans = new Map();
  const spanOf = (e, depth = 0) => {
    if (spans.has(e.id)) return spans.get(e.id);
    const years = e.year === null || e.year === undefined ? [] : [Number(e.year)];
    if (depth < 32) for (const c of under.get(e.id) ?? []) { const s = spanOf(c, depth + 1); if (s.from !== null) years.push(s.from, s.to); }
    const span = years.length ? { from: Math.min(...years), to: Math.max(...years) } : { from: null, to: null };
    spans.set(e.id, span);
    return span;
  };
  const level = under.get(within) ?? [];
  const deepOf = (e, depth = 0) => (depth < 32 ? (under.get(e.id) ?? []).reduce((n, c) => n + 1 + deepOf(c, depth + 1), 0) : 0);
  const moment = (e) => ({
    id: e.id, name: e.name, date: e.date || '', year: e.year ?? null, ...spanOf(e),
    inside: (under.get(e.id) ?? []).length, summary: inBrief(e.description),
  });
  const dated = level.filter((e) => spanOf(e).from !== null);
  const years = [...new Set(dated.map((e) => spanOf(e).from))].sort((a, b) => a - b);
  const inYear = (y) => dated.filter((e) => spanOf(e).from === y);
  return {
    // Within a year: by where in the year the dates' own words place them, then by what is recorded as coming
    // before what, which has the last word.
    events: years.flatMap((y) => byWhatComesBefore(byPlaceInYear(inYear(y)))).map(moment),
    undated: level.filter((e) => spanOf(e).from === null).map(moment),
    total: all.length,
    // How many events lie inside the ones at this level, at any depth: the list counts 28 where the line draws
    // 10, and the other 18 are these.
    more: level.reduce((n, e) => n + deepOf(e), 0),
    // The years holding several events with nothing recorded of their order: those are shown by name, and the
    // page says so sooner than draw an order nobody wrote down.
    unordered: years.filter((y) => !orderRecorded(inYear(y))),
  };
}

/** The events an event is inside, outermost first: the way back out of the timeline, level by level. */
const eventTrailOf = (eventId) => db.all(`
  WITH RECURSIVE up AS (
    SELECT id, title, parent_id, 0 AS depth FROM timeline_events WHERE id = ?
    UNION ALL
    SELECT e.id, e.title, e.parent_id, up.depth + 1 FROM timeline_events e JOIN up ON e.id = up.parent_id WHERE up.depth < 32
  )
  SELECT id, title AS name FROM up WHERE depth > 0 ORDER BY depth DESC`, eventId);

/**
 * The cast, for the page the Characters part of the list opens on. The main characters are the ones recorded as
 * principals, each with a picture when one is recorded of them. Everyone is grouped by house, the same houses
 * today's Characters page shows (family ties and shared names), with the years the canon gives each of them so
 * the page can say who was alive in a year. `open` is a life the canon says has no end, which is not the same as
 * an end nobody has written down.
 */
async function castOf(universeId) {
  const [people, ties] = await Promise.all([
    db.all(`SELECT id, name, role, importance, is_protected AS "isProtected", active_timeframe_open AS open,
        active_timeframe_start AS "activeTimeframeStart", active_timeframe_end AS "activeTimeframeEnd"
      FROM characters WHERE project_id = ? ORDER BY name`, universeId),
    db.all(`SELECT source_entity_id AS "sourceEntityId", target_entity_id AS "targetEntityId", relationship_type AS "relationshipType"
      FROM canon_relationships WHERE project_id = ? AND source_entity_type = 'character' AND target_entity_type = 'character'`, universeId),
  ]);
  const year = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  const cast = new Map(people.map((p) => [p.id, {
    id: p.id, name: p.name, detail: p.role || '', main: p.importance === 'principal',
    from: year(p.activeTimeframeStart), to: year(p.activeTimeframeEnd), open: p.open === true || p.open === 'true' || p.open === 1,
  }]));
  const earliestFirst = (a, b) => (a.from ?? Infinity) - (b.from ?? Infinity) || a.name.localeCompare(b.name);
  const housed = new Set();
  const houses = buildFamilyTrees(people, ties).lineages.map((l) => {
    const members = l.members.map((m) => cast.get(m.id)).filter(Boolean).sort(earliestFirst);
    for (const m of members) housed.add(m.id);
    return { id: l.id, name: l.name, members };
  });
  const main = [];
  for (const person of cast.values()) {
    if (!person.main) continue;
    const pictures = await picturesOf(universeId, RECORDS.character.pictures, person.id);
    const picture = pictures.find((x) => x.kind === 'portrait') ?? pictures[0] ?? null;
    main.push({ ...person, picture: picture ? { url: picture.url, width: picture.width, height: picture.height } : null });
  }
  const years = [...cast.values()].flatMap((p) => [p.from, p.to]).filter((n) => n !== null);
  return {
    main, houses, total: cast.size,
    apart: [...cast.values()].filter((p) => !housed.has(p.id)).sort(earliestFirst),
    years: years.length ? { from: Math.min(...years), to: Math.max(...years) } : null,
  };
}

/** Whoever stands at the first end of a tie of one kind that ends at this record, by name: who follows a faith, who rules a place. */
async function tiesTo(id, type) {
  const rows = await db.all(`SELECT id, source_entity_id AS "fromId", source_entity_type AS "fromType" FROM canon_relationships
    WHERE target_entity_id = ? AND relationship_type = ? ORDER BY created_at, id`, id, type);
  const out = [];
  for (const r of rows) {
    const kind = TIE_KIND[r.fromType];
    const spec = RECORDS[kind];
    const row = spec ? await db.get(`SELECT ${spec.name} AS name FROM ${spec.table} WHERE id = ?`, r.fromId) : null;
    if (row) out.push({ tieId: r.id, kind, id: r.fromId, name: row.name });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** A list kept as JSON text (the first app's beliefs and deities), or as plain words, as its lines. */
const linesOf = (value) => {
  const parsed = parseJson(value, null);
  if (Array.isArray(parsed)) return parsed.map((x) => (typeof x === 'string' ? x : x?.name ?? x?.text ?? '')).map((x) => String(x).trim()).filter(Boolean);
  const said = String(value ?? '').trim();
  return said && said !== '[]' ? [said] : [];
};

/**
 * Belief, for the page Religions opens on: the faiths recorded as records of their own (the first app's
 * religions: what each teaches, who or what it worships), and what each society believes, which is where the
 * September rebuild wrote belief (a society's doctrine) when the faiths' own table was empty.
 */
async function beliefOf(universeId) {
  const [faiths, societies] = await Promise.all([
    db.all('SELECT id, name, beliefs, deities FROM religions WHERE project_id = ? ORDER BY name', universeId),
    db.all('SELECT id, name, doctrine FROM factions WHERE project_id = ? ORDER BY name', universeId),
  ]);
  const kept = [];
  for (const f of faiths) kept.push({ id: f.id, name: f.name, teaches: linesOf(f.beliefs), worships: linesOf(f.deities), held: await tiesTo(f.id, 'follows') });
  return {
    faiths: kept,
    societies: societies.map((x) => ({ id: x.id, name: x.name, believes: String(x.doctrine ?? '').trim() })),
  };
}

/**
 * Politics, for the page Politics opens on, from what is already recorded and nothing else: how the societies
 * stand to each other and to people (the ties in the relationship graph with a society at one end, each read
 * from its first end: "in cold war with"), how power works in the universe as a whole when that is written
 * (the first app's politics type and description), and the places with a political note.
 */
async function politicsOf(universeId) {
  const [edges, system, places] = await Promise.all([
    db.all(`SELECT id, relationship_type AS type, notes, source_entity_id AS "aId", source_entity_type AS "aType",
        target_entity_id AS "bId", target_entity_type AS "bType"
      FROM canon_relationships WHERE project_id = ? AND (source_entity_type = 'faction' OR target_entity_type = 'faction')`, universeId),
    db.get('SELECT politics_type AS type, politics_description AS description FROM cultures WHERE project_id = ?', universeId),
    db.all(`SELECT id, name, political_notes AS notes FROM locations WHERE project_id = ? AND coalesce(political_notes, '') <> '' ORDER BY name`, universeId),
  ]);
  const named = async (type, id) => {
    const kind = TIE_KIND[type];
    const spec = RECORDS[kind];
    const row = spec ? await db.get(`SELECT ${spec.name} AS name FROM ${spec.table} WHERE id = ?`, id) : null;
    return row ? { kind, id, name: row.name } : null;
  };
  const standing = [];
  for (const e of edges) {
    // Following a faith is belief, and ruling or contesting a place has its own part of the page.
    if (SET_TIES[e.type]) continue;
    const a = await named(e.aType, e.aId);
    const b = await named(e.bType, e.bId);
    if (a && b) standing.push({ id: e.id, a, b, type: e.type, reads: readEdge(e.type, true), notes: e.notes || '' });
  }
  // Who rules each place, and who contests it: every place with either recorded, by name.
  const held = await db.all(`SELECT DISTINCT l.id, l.name FROM canon_relationships r JOIN locations l ON l.id = r.target_entity_id
    WHERE r.project_id = ? AND r.relationship_type IN ('rules', 'contests') ORDER BY l.name`, universeId);
  const ruled = [];
  for (const place of held) ruled.push({ id: place.id, name: place.name, rules: await tiesTo(place.id, 'rules'), contests: await tiesTo(place.id, 'contests') });
  const powers = (x) => x.a.kind === 'society' && x.b.kind === 'society';
  const byName = (x, y) => x.a.name.localeCompare(y.a.name) || x.b.name.localeCompare(y.b.name);
  const type = String(system?.type ?? '').trim();
  const description = String(system?.description ?? '').trim();
  return {
    system: type || description ? { type, description } : null,
    between: standing.filter(powers).sort(byName),
    withOthers: standing.filter((x) => !powers(x)).sort(byName),
    ruled,
    places: places.map((p) => ({ id: p.id, name: p.name, notes: p.notes })),
  };
}

/**
 * The creatures found at a place or anywhere inside it. Where a creature is found is recorded once, at the place
 * it was met (bestiary_ranges); "and everything inside there" is worked out from the places' own tree, so each
 * creature comes with the places it is recorded at, the nearest first.
 */
async function creaturesAt(universeId, placeId) {
  const rows = await db.all(`
    WITH RECURSIVE within AS (
      SELECT id, name, 0 AS depth FROM locations WHERE id = ?
      UNION ALL
      SELECT l.id, l.name, within.depth + 1 FROM locations l JOIN within ON l.parent_id = within.id WHERE within.depth < 32
    )
    SELECT b.id, b.name, b.category AS detail, w.id AS "atId", w.name AS "atName", r.notes, r.id AS "rangeId"
    FROM bestiary_ranges r JOIN within w ON w.id = r.location_id JOIN bestiary b ON b.id = r.bestiary_id
    WHERE b.project_id = ? ORDER BY b.name, w.depth, w.name`, placeId, universeId);
  const found = new Map();
  for (const r of rows) {
    if (!found.has(r.id)) found.set(r.id, { id: r.id, name: r.name, detail: words(r.detail), at: [] });
    found.get(r.id).at.push({ rangeId: r.rangeId, id: r.atId, name: r.atName, notes: r.notes || '' });
  }
  return [...found.values()];
}

/**
 * Every work in the universe, for the page the Stories heading opens on: each with its form and who it is for,
 * how much of it is written, the story it retells when it is a telling, and its own tellings. From the operator:
 * works "are the derivative consumable media of the universe... several of them could retell the same story".
 */
async function worksOf(universeId) {
  const rows = await db.all(`SELECT w.id, w.title, w.type, w.audience, w.adapted_from_id AS "retellsId", w.description, w.metadata,
      (SELECT count(*)::int FROM derivative_works p WHERE p.parent_id = w.id) AS parts,
      (SELECT count(*)::int FROM derivative_works p WHERE p.parent_id = w.id AND length(p.content) > 0) AS written
    FROM derivative_works w WHERE w.project_id = ? AND w.parent_id IS NULL ORDER BY w.created_at`, universeId);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const brief = (w) => {
    const text = String(shapeOf(w).premise || w.description || '').replace(/\s+/g, ' ').trim();
    const first = (text.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? text).trim();
    return first.length > 240 ? `${first.slice(0, 239)}…` : first;
  };
  return rows.map((w) => ({
    id: w.id, title: w.title, type: w.type, form: formTitle(w.type), audience: audienceOf(w.audience)?.label ?? '',
    parts: w.parts, written: w.written, partWord: partWord(w.type), partsWord: formOf(w.type).parts, brief: brief(w),
    retells: w.retellsId && byId.has(w.retellsId) ? { id: w.retellsId, title: byId.get(w.retellsId).title } : null,
    tellings: rows.filter((t) => t.retellsId === w.id).map((t) => ({ id: t.id, title: t.title, type: t.type, form: formTitle(t.type) })),
  }));
}

/** One thing in view, as it is recorded: what is written, its pictures, ties, where it turns up. */
export async function viewItem(universeId, kind, itemId) {
  // Every work, by form: where the Stories heading of the list opens.
  if (kind === 'works') {
    const works = await worksOf(universeId);
    const tellings = works.filter((w) => w.retells).length;
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    return {
      kind, id: 'all', name: 'Stories', works,
      detail: [count(works.length - tellings, 'work of its own', 'works of their own'), tellings ? count(tellings, 'telling', 'tellings') : ''].filter(Boolean).join(', '),
    };
  }
  // Belief as a whole: where the Religions part of the list opens.
  if (kind === 'religions') {
    const belief = await beliefOf(universeId);
    const written = belief.societies.filter((x) => x.believes).length;
    return {
      kind, id: 'all', name: 'Religions', belief,
      detail: `${belief.faiths.length} ${belief.faiths.length === 1 ? 'faith' : 'faiths'} recorded, ${written} of ${belief.societies.length} ${belief.societies.length === 1 ? 'society' : 'societies'} with a creed`,
    };
  }
  // Politics as a whole: where the Politics part of the list opens.
  if (kind === 'politics') {
    const politics = await politicsOf(universeId);
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    return {
      kind, id: 'all', name: 'Politics', politics,
      detail: [count(politics.ruled.length, 'place with a ruler', 'places with a ruler'), `${count(politics.between.length, 'tie', 'ties')} between powers`,
        politics.withOthers.length ? `${politics.withOthers.length} with people` : ''].filter(Boolean).join(', '),
    };
  }
  // The cast as a whole: where the Characters part of the list opens.
  if (kind === 'cast') {
    const cast = await castOf(universeId);
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    return {
      kind, id: 'all', name: 'Characters', cast,
      detail: [count(cast.total, 'character', 'characters'), cast.main.length ? `${cast.main.length} main` : '', cast.houses.length ? count(cast.houses.length, 'house', 'houses') : '']
        .filter(Boolean).join(', '),
    };
  }
  // The timeline as a whole: where the Timeline part of the list opens.
  if (kind === 'timeline') {
    const timeline = await timelineOf(universeId, null);
    const dated = timeline.events.filter((e) => e.from !== null);
    const first = dated.length ? Math.min(...dated.map((e) => e.from)) : null;
    const last = dated.length ? Math.max(...dated.map((e) => e.to)) : null;
    return {
      kind, id: 'all', name: 'Timeline', timeline,
      detail: `${timeline.total} ${timeline.total === 1 ? 'event' : 'events'} in all${first !== null ? (first === last ? `, ${first}` : `, ${first} to ${last}`) : ''}`,
    };
  }
  if (RECORDS[kind]) {
    const spec = RECORDS[kind];
    const row = await db.get(`SELECT id, ${spec.name} AS name${spec.extra ? `, ${spec.extra} AS detail` : ''} FROM ${spec.table} WHERE id = ? AND project_id = ?`, itemId, universeId);
    if (!row) return null;
    const record = await describeRecord(kind, itemId);
    const names = [row.name, kind === 'character' ? await firstNameOf(universeId, row.name) : null];
    // A technology's Kind is shown without the category written at its front: that is how it is filed, not
    // something the author wrote of it (server/technologyShelf.js).
    const kindOf = (value) => (kind === 'technology' ? shelfOf(value).rest : value);
    const item = {
      kind, id: row.id, name: row.name, detail: words(kindOf(row.detail)),
      written: (record?.fields ?? []).map((f) => (f.label === 'Kind' ? { ...f, value: words(kindOf(f.value)) } : f)).filter((f) => f.value),
      pictures: await picturesOf(universeId, spec.pictures, row.id),
      ties: await tiesOf(row.id),
      mentionedIn: await mentionedIn(universeId, names),
    };
    if (kind === 'place') {
      item.parent = await db.get('SELECT p.id, p.name FROM locations l JOIN locations p ON p.id = l.parent_id WHERE l.id = ?', row.id) ?? null;
      item.inside = await db.all('SELECT id, name, region_type AS detail FROM locations WHERE parent_id = ? ORDER BY name', row.id);
      item.events = await db.all('SELECT id, title AS name, date AS detail FROM timeline_events WHERE location_id = ? ORDER BY year NULLS LAST, title', row.id);
      // Where it sits, level by level, and the maps drawn of it: the middle of the view draws the one that opens first.
      item.path = await trailOf(row.id);
      item.universeMap = await universeMapOf(universeId);
      item.maps = await mapsOf(universeId, row.id);
      item.people = await peopleAt(universeId, row.id);
      item.creatures = await creaturesAt(universeId, row.id);
    }
    // Where a creature is found: the places it is recorded at, each with what it does there when that is written.
    if (kind === 'creature') {
      item.found = await db.all(`SELECT r.id AS "rangeId", l.id, l.name, r.notes FROM bestiary_ranges r
        JOIN locations l ON l.id = r.location_id WHERE r.bestiary_id = ? ORDER BY l.name`, row.id);
    }
    // The shelf a technology sits on in the list: vehicle, medicine, weapon, or none (server/technologyShelf.js).
    if (kind === 'technology') item.category = shelfOf(row.detail).shelf;
    // Who holds a faith: the societies, places and people recorded as following it.
    if (kind === 'religion') {
      item.detail = 'faith';
      item.held = await tiesTo(row.id, 'follows');
    }
    // Who rules a place, and who contests it.
    if (kind === 'place') item.rule = { rules: await tiesTo(row.id, 'rules'), contests: await tiesTo(row.id, 'contests') };
    if (kind === 'event') {
      item.parent = await db.get('SELECT p.id, p.title AS name FROM timeline_events e JOIN timeline_events p ON p.id = e.parent_id WHERE e.id = ?', row.id) ?? null;
      item.inside = await db.all('SELECT id, title AS name, date AS detail FROM timeline_events WHERE parent_id = ? ORDER BY year NULLS LAST, title', row.id);
      item.place = await db.get('SELECT l.id, l.name FROM timeline_events e JOIN locations l ON l.id = e.location_id WHERE e.id = ?', row.id) ?? null;
      item.people = await peopleOfEvent(universeId, (await db.get('SELECT characters FROM timeline_events WHERE id = ?', row.id))?.characters);
      // An event that holds others shows them drawn, as a place shows its map; and the way back out, level by level.
      item.path = await eventTrailOf(row.id);
      item.timeline = item.inside.length ? await timelineOf(universeId, row.id) : null;
    }
    if (kind === 'character') {
      item.events = await db.all(`SELECT id, title AS name, date AS detail FROM timeline_events
        WHERE project_id = ? AND (characters::text ILIKE ? OR characters::text ILIKE ?) ORDER BY year NULLS LAST, title`,
      universeId, `%${row.id}%`, `%${row.name}%`);
      // Others with the same first name, in brief: a record that says only "Lyra" may mean any of them.
      const first = String(row.name).replace(/^(Lord|Lady|Sir|Captain|Commander)\s+/i, '').split(/\s+/)[0];
      item.namesakes = first && first.length >= 2 && first !== row.name
        ? (await db.all(`SELECT id, name, role AS detail, left(background, 240) AS summary FROM characters
            WHERE project_id = ? AND id <> ? AND name ~ ? ORDER BY name`, universeId, row.id, nameMatch(first).pattern))
          .map((n) => ({ kind: 'character', ...n, summary: firstSentence(n.summary) }))
        : [];
    }
    return item;
  }
  if (kind === 'picture' || kind === 'map') {
    const row = await db.get(`SELECT id, url, kind, title, caption, subject_type AS "subjectType", subject_id AS "subjectId", width, height
      FROM media_assets WHERE id = ? AND project_id = ?`, itemId, universeId);
    if (!row) return null;
    const subjectKind = Object.entries(RECORDS).find(([, s]) => s.pictures.includes(row.subjectType))?.[0] ?? null;
    const spec = subjectKind ? RECORDS[subjectKind] : null;
    const subject = spec ? await db.get(`SELECT id, ${spec.name} AS name FROM ${spec.table} WHERE id = ?`, row.subjectId) : null;
    const item = {
      kind: row.kind === 'map' ? 'map' : 'picture', id: row.id, name: await pictureName(row),
      picture: { url: row.url, width: row.width, height: row.height }, caption: row.caption || '',
      subject: subject ? { kind: subjectKind, id: subject.id, name: subject.name } : null,
    };
    if (item.kind === 'map') {
      // A map of a place, or of the universe itself: its pins, and the way back up from the place it draws.
      const ofPlace = subjectKind === 'place' && subject ? subject.id : null;
      if (ofPlace || row.subjectType === 'universe') {
        item.maps = await mapsOf(universeId, ofPlace, row.id);
        item.path = ofPlace ? [...await trailOf(ofPlace), { id: subject.id, name: subject.name }] : [];
        const above = await universeMapOf(universeId);
        item.universeMap = above && above.id !== row.id ? above : null;
      }
    }
    return item;
  }
  if (kind === 'story') {
    const w = await db.get(`SELECT id, title, type, description, metadata, adapted_from_id AS "adaptedFromId", arc_id AS "arcId", audience
      FROM derivative_works WHERE id = ? AND project_id = ? AND parent_id IS NULL`, itemId, universeId);
    if (!w) return null;
    const ordered = await chaptersFor(w.id, { prose: false });
    const shape = shapeOf(w);
    const story = (await storiesOf(universeId)).find((s) => s.id === w.id);
    const chapters = await db.all(`SELECT id, part_number AS number, title, description, length(content)::int AS "proseLength"
      FROM derivative_works WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at`, w.id);
    // Its cast, where one is kept for it; otherwise whoever its chapters name.
    const billed = await db.all(`SELECT c.id, c.name, c.role AS detail FROM work_characters wc JOIN characters c ON c.id = wc.character_id
      WHERE wc.work_id = ? ORDER BY wc.billing, c.name`, w.id);
    const told = billed.length ? [] : await db.all('SELECT description, content FROM derivative_works WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at', w.id);
    const people = billed.length ? billed : await peopleNamedIn(universeId, told.map((p) => `${p.description ?? ''}\n${p.content ?? ''}`).join('\n'));
    return {
      kind, id: w.id, name: w.title, detail: w.type, people,
      seed: shape.seed ?? '', premise: shape.premise || w.description || '',
      decisions: Array.isArray(shape.decisions) ? shape.decisions : [],
      openQuestions: Array.isArray(shape.openQuestions) ? shape.openQuestions : [],
      startedFrom: Array.isArray(shape.startedFrom) ? shape.startedFrom.filter((s) => s.id) : [],
      chapters, tellings: story?.tellings ?? [],
      // The structure it follows, with the chapter that carries each beat: what the conversation paces it by.
      structure: await structureOf(w, ordered),
      // How many chapters it is planned to have, when the author has said.
      planned: plannedLength(shape, ordered.length),
      // Its own plan (the arc it follows), and the plans there are in this universe to follow.
      plan: await planOf(db, universeId, w, ordered),
      plans: await plansIn(db, universeId),
      // Its form by name, and what it is as a telling of another story, when it is one.
      form: formTitle(w.type), partsWord: formOf(w.type).parts,
      telling: await tellingOf(w, ordered),
    };
  }
  if (kind === 'chapter') {
    const p = await db.get(`SELECT p.id, p.title, p.description, p.content, p.part_number AS number, p.parent_id AS "storyId", p.act_id AS "actId",
        p.adapted_from_id AS "retellsId", w.title AS "storyTitle", w.adapted_from_id AS "tellingOf", a.act_number AS "actNumber", a.title AS "actTitle"
      FROM derivative_works p JOIN derivative_works w ON w.id = p.parent_id LEFT JOIN arc_acts a ON a.id = p.act_id
      WHERE p.id = ? AND p.project_id = ?`, itemId, universeId);
    if (!p) return null;
    const siblings = await chaptersFor(p.storyId, { prose: false });
    const at = siblings.findIndex((s) => s.id === p.id);
    const neighbor = (c) => (c ? { id: c.id, title: c.title } : null);
    const work = await db.get('SELECT id, title, metadata, adapted_from_id AS "adaptedFromId", arc_id AS "arcId" FROM derivative_works WHERE id = ?', p.storyId);
    const plan = work ? await planOf(db, universeId, work, siblings) : null;
    return {
      kind, id: p.id, name: p.title, detail: p.number ? `Chapter ${p.number}` : null,
      // Who is in it: the friend in the conversation, the people in the memory.
      people: await peopleNamedIn(universeId, `${p.description ?? ''}\n${p.content ?? ''}`),
      summary: p.description || '', prose: p.content || '',
      story: { id: p.storyId, name: p.storyTitle },
      act: p.actNumber ? `Act ${p.actNumber}${p.actTitle ? `, ${p.actTitle}` : ''}` : null,
      previous: neighbor(siblings[at - 1]), next: neighbor(siblings[at + 1]),
      // Where it sits in its story, and the structure the story follows: which of its beats this chapter carries.
      position: at >= 0 ? { number: at + 1, of: siblings.length } : null,
      structure: work ? await structureOf(work, siblings) : null,
      // The plan its story follows, and the act of it this chapter is placed in (null when in none, or the act is of another plan).
      plan, actId: plan?.acts.some((a) => a.id === p.actId) ? p.actId : null,
      // In a telling: the story it is a telling of, and the chapter of that story this part retells.
      tellingOf: await retoldStory(p.tellingOf),
      retells: await retoldChapter(p.retellsId),
    };
  }
  return null;
}

router.get('/:id/item/:kind/:itemId', async (req, res) => {
  const item = await viewItem(req.params.id, req.params.kind, req.params.itemId);
  if (!item) return res.status(404).json({ error: 'That is not in this universe.' });
  return res.json(item);
});

/** A kept picture's bytes, for showing it to the agent; null for one that is not kept here. */
export async function pictureBytes(url) {
  const text = String(url ?? '');
  if (text.startsWith(`${MEDIA_ROUTE}/`)) {
    const found = await readKept(text.slice(MEDIA_ROUTE.length + 1)).catch(() => null);
    return found ? { bytes: found.bytes, mediaType: found.contentType || 'image/png' } : null;
  }
  const imported = text.match(/\/api\/import\/([\w-]+)$/);
  if (imported) {
    const asset = await db.get('SELECT data, mime_type FROM assets WHERE id = ?', imported[1]).catch(() => null);
    return asset?.data ? { bytes: Buffer.from(asset.data), mediaType: asset.mime_type || 'image/png' } : null;
  }
  return null;
}

/** Every record in the universe with its kind and id, so an answer can say where it found something. */
async function indexWithIds(universeId) {
  const out = [];
  for (const [kind, spec] of Object.entries(RECORDS)) {
    // A character's role often says who they are to someone ("Lyra's Brother").
    const rows = await db.all(`SELECT id, ${spec.name} AS name${kind === 'character' ? ', role AS detail' : ''}
      FROM ${spec.table} WHERE project_id = ? ORDER BY ${spec.name} LIMIT 200`, universeId);
    out.push({ kind, rows });
  }
  const stories = await storiesOf(universeId);
  out.push({ kind: 'story', rows: stories.map((s) => ({ id: s.id, name: s.title })) });
  out.push({ kind: 'chapter', rows: stories.flatMap((s) => s.chapters.map((c) => ({ id: c.id, name: `${s.title}: ${c.title}` }))) });
  return out;
}

/**
 * Everything the conversation may name or change, by "kind:id", with its name: the index, and the universe's
 * plans and their acts. Those are in no list the author browses (a plan is read on its story), so they are
 * not in the index; a change to one still has to land on something this universe has.
 */
async function knownIn(universeId, index) {
  const known = new Map((index ?? await indexWithIds(universeId)).flatMap(({ kind, rows }) => rows.map((r) => [`${kind}:${r.id}`, r.name])));
  for (const arc of await plansIn(db, universeId)) known.set(`arc:${arc.id}`, arc.title);
  const acts = await db.all(`SELECT a.id, a.act_number AS number, a.title, arc.title AS plan FROM arc_acts a JOIN story_arcs arc ON arc.id = a.arc_id
    WHERE arc.project_id = ?`, universeId);
  for (const act of acts) known.set(`act:${act.id}`, `${actName(act)} (${act.plan})`);
  return known;
}

/**
 * The records that mention a name, also by the short name prose often uses
 * ("Oakhaven" for Oakhaven Prime, "Lyra" for Lyra of the Outer Rim); a fair
 * share of each kind. A character's first name is looked for even when other
 * characters have it too: what is found only by it is marked, and the others
 * are named, so the agent can say which of them a record means.
 */
async function mentionsOf(universeId, name, exclude, kind) {
  const found = await recordsMentioning(universeId, name, { exclude, limit: 48 });
  const short = String(name).replace(kind === 'character' ? /^(Lord|Lady|Sir|Captain|Commander)\s+/i : /^(The|Lord|Lady)\s+/i, '').split(/\s+/)[0];
  // A place's or group's first word is often an ordinary one ("Old", "Iron"); a character's first name is a name.
  if (!short || short === name || short.length < (kind === 'character' ? 2 : 5)) return { mentions: fairShare(found, 24), namesakes: [] };
  const word = nameMatch(short).pattern;
  let namesakes = [];
  if (kind === 'character') {
    namesakes = await db.all('SELECT id, name, role FROM characters WHERE project_id = ? AND id <> ? AND name ~ ? ORDER BY name', universeId, exclude ?? '', word);
  } else {
    const sharing = await db.get(`SELECT
        (SELECT count(*) FROM characters WHERE project_id = ? AND name ~ ?) +
        (SELECT count(*) FROM locations WHERE project_id = ? AND name ~ ?) +
        (SELECT count(*) FROM factions WHERE project_id = ? AND name ~ ?) AS n`,
    universeId, word, universeId, word, universeId, word);
    if (Number(sharing?.n) > 1) return { mentions: fairShare(found, 24), namesakes: [] };
  }
  for (const m of await recordsMentioning(universeId, short, { exclude, limit: 48 })) {
    if (found.some((f) => f.kind === m.kind && f.id === m.id)) continue;
    if (m.kind === 'character' && namesakes.some((n) => n.id === m.id)) continue;
    found.push(namesakes.length ? { ...m, maybe: short } : m);
  }
  return { mentions: fairShare(found, 24), namesakes, short };
}

/** A list in words: "a, b and c". */
const listed = (parts) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? '');

/**
 * Talk about what is in view. Asked for as a stream (text/event-stream), it
 * says what it is doing as it goes, and every few seconds that it is still
 * waiting on the agent, so the author can see that something is happening
 * and that it has not stopped; the answer comes last. Otherwise it answers
 * once, as JSON.
 */
/**
 * A new faith, by name: the one kind of record with no route of its own elsewhere, since its screen was retired.
 * What it teaches and who or what it worships are written afterwards, by the author or through the conversation.
 */
router.post('/:id/faiths', async (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  if (!name) return res.status(400).json({ error: 'A faith needs a name.' });
  const universe = await db.get('SELECT id FROM stories WHERE id = ? AND type = \'universe\'', req.params.id);
  if (!universe) return res.status(404).json({ error: 'There is no such universe.' });
  const id = `faith-${randomUUID()}`;
  await db.run('INSERT INTO religions (id, project_id, name) VALUES (?, ?, ?)', id, universe.id, name);
  return res.status(201).json({ id, name });
});

/**
 * Delete a faith, with the ties that say who holds it. Every other kind of record is deleted from its old page,
 * which also tidies what mentions it; a faith has no old page, so without this one made by mistake could not be
 * unmade at all.
 */
router.delete('/:id/faiths/:faithId', async (req, res) => {
  const row = await db.get('SELECT id, name FROM religions WHERE id = ? AND project_id = ?', req.params.faithId, req.params.id);
  if (!row) return res.status(404).json({ error: 'There is no such faith in this universe.' });
  await db.transaction(async (q) => {
    await q.run('DELETE FROM canon_relationships WHERE project_id = ? AND (source_entity_id = ? OR target_entity_id = ?)', req.params.id, row.id, row.id);
    await q.run('DELETE FROM religions WHERE id = ?', row.id);
  });
  return res.json({ ok: true, name: row.name });
});

/**
 * A tie the author sets directly on a record: who follows a faith, who rules a place, who contests it
 * (SET_TIES). Said twice it is one tie. Both ends must be in this universe.
 */
router.post('/:id/tie', async (req, res) => {
  const { type, from, to } = req.body ?? {};
  const rule = SET_TIES[type];
  if (!rule || !from || !to || !rule.from.includes(from.kind) || to.kind !== rule.to) {
    return res.status(400).json({ error: 'That is not a tie that can be set here.' });
  }
  const there = async (ref) => db.get(`SELECT id FROM ${RECORDS[ref.kind].table} WHERE id = ? AND project_id = ?`, ref.id, req.params.id);
  if (!(await there(from)) || !(await there(to))) return res.status(404).json({ error: 'One of those is not in this universe.' });
  const existing = await db.get(`SELECT id FROM canon_relationships WHERE project_id = ? AND source_entity_id = ? AND target_entity_id = ? AND relationship_type = ?`,
    req.params.id, from.id, to.id, type);
  if (existing) return res.json({ id: existing.id });
  const id = `tie-${randomUUID()}`;
  await db.run(`INSERT INTO canon_relationships (id, project_id, source_entity_id, source_entity_type, target_entity_id, target_entity_type, relationship_type, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, '')`, id, req.params.id, from.id, TIE_ENTITY[from.kind], to.id, TIE_ENTITY[to.kind], type);
  return res.status(201).json({ id });
});

/** Take back a tie set that way. Only those: every other tie is the conversation's or the old pages' to change. */
router.delete('/:id/tie/:tieId', async (req, res) => {
  const row = await db.get('SELECT id, relationship_type AS type FROM canon_relationships WHERE id = ? AND project_id = ?', req.params.tieId, req.params.id);
  if (!row) return res.json({ ok: true });
  if (!SET_TIES[row.type]) return res.status(400).json({ error: 'That tie is not one that is taken back here.' });
  await db.run('DELETE FROM canon_relationships WHERE id = ?', row.id);
  return res.json({ ok: true });
});

/**
 * Put a technology on a shelf of the list (vehicle, medicine, weapon), or take it off them all. The author's
 * own choice, made on the technology's record; the shelf is written into how its Kind begins and the Kind's
 * own words are kept (server/technologyShelf.js).
 */
router.post('/:id/shelf/:technologyId', async (req, res) => {
  const shelf = String(req.body?.shelf ?? '').trim().toLowerCase();
  if (shelf && !SHELVES.includes(shelf)) return res.status(400).json({ error: 'A technology is a vehicle, a medicine, a weapon, or none of them.' });
  const row = await db.get('SELECT id, classification FROM technologies WHERE id = ? AND project_id = ?', req.params.technologyId, req.params.id);
  if (!row) return res.status(404).json({ error: 'There is no such technology in this universe.' });
  const kind = onShelf(row.classification, shelf);
  await db.run('UPDATE technologies SET classification = ?, updated_at = ? WHERE id = ?', kind, new Date().toISOString(), row.id);
  return res.json({ id: row.id, shelf, kind });
});

router.post('/:id/converse', async (req, res) => {
  const { inView = null, thread = [], message } = req.body ?? {};
  if (typeof message !== 'string' || !message.trim()) return res.status(400).json({ error: 'Say something first.' });
  const universe = await db.get(`SELECT id, title, description, persistent_goal AS goal, guardrails FROM stories WHERE id = ? AND type = 'universe'`, req.params.id);
  if (!universe) return res.status(404).json({ error: 'There is no such universe.' });
  if (!agentEnabled()) return res.status(503).json({ error: 'No agent is answering. Choose one in Desk settings, or start the workstation\'s.' });

  const streaming = /text\/event-stream/.test(req.get('accept') ?? '');
  const say = (event) => { if (streaming && !res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`); };
  if (streaming) {
    res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
  }
  // The author stopped waiting (Stop, or the page closed): the agent stops too.
  const stopped = new AbortController();
  res.on('close', () => { if (!res.writableFinished) stopped.abort(); });
  let beat = null;
  // Everything from here can take a while; it says where it has got to as it goes.
  const converse = async () => {
    const item = inView?.kind && inView?.id ? await viewItem(universe.id, inView.kind, inView.id) : null;
    say({ stage: 'reading', text: `Reading what is recorded about ${item?.name ?? universe.title}` });
    // What the author is looking at, when it is a picture or has one: shown, not described.
    // A place's map leads: it is what the middle of the view is showing.
    // (A place's pictures list its maps too, so the same picture is shown once.)
    const urls = item?.picture ? [item.picture.url] : [...new Set([...(item?.maps ?? []).slice(0, 1), ...(item?.pictures ?? [])].map((p) => p.url))].slice(0, 2);
    const pictures = [];
    for (const url of urls) {
      const got = await pictureBytes(url);
      if (got) pictures.push(got);
    }
    const index = await indexWithIds(universe.id);
    // What else the universe says about it: the subject a picture shows, and the
    // records that mention it, so an answer can draw on more than the one record.
    const subject = item?.subject ? await describeRecord(item.subject.kind, item.subject.id) : null;
    const named = item?.subject?.name ?? (['picture', 'map', 'chapter', 'story', 'timeline', 'cast', 'religions', 'politics', 'works'].includes(item?.kind) ? null : item?.name);
    const { mentions = [], namesakes = [], short = null } = named ? await mentionsOf(universe.id, named, item?.subject?.id ?? item?.id, item?.subject?.kind ?? item?.kind) : {};
    // Where the people who mention it turn up, so a tie to another work can be raised.
    for (const m of mentions.filter((x) => x.kind === 'character').slice(0, 8)) {
      m.appearsIn = (await mentionedIn(universe.id, [m.name, await firstNameOf(universe.id, m.name)])).map((w) => w.title);
    }
    const prompt = buildViewPrompt({
      universe: { ...universe, guardrails: parseJson(universe.guardrails, []) },
      index,
      item,
      picturesShown: pictures.length,
      subject,
      mentions,
      namesakes,
      short,
      thread: Array.isArray(thread) ? thread.filter((t) => t && typeof t.text === 'string') : [],
      message,
    });
    const reading = listed([
      item ? item.name : `the universe ${universe.title}`,
      ...(pictures.length ? [pictures.length === 1 ? 'the picture' : `${pictures.length} pictures`] : []),
      ...(mentions.length ? [`${mentions.length} ${mentions.length === 1 ? 'record that mentions' : 'records that mention'} ${short ?? named}`] : []),
    ]);
    say({ stage: 'asking', text: `${agentLabel()} is reading ${reading}` });
    const started = Date.now();
    beat = setInterval(() => say({ stage: 'waiting', seconds: Math.round((Date.now() - started) / 1000) }), 5_000);
    const raw = await runAgent(prompt, { pictures, signal: stopped.signal });
    const known = await knownIn(universe.id, index);
    const answer = readViewAnswer(raw, known, await changeContext(universe.id));
    answer.changes = await asTheyStand(universe.id, answer.changes);
    if (!streaming) return res.json(answer);
    say({ stage: 'answer', answer });
    return res.end();
  };
  try {
    return await converse();
  } catch (error) {
    if (stopped.signal.aborted) {
      console.info('universe view converse: stopped by the author');
      return res.destroyed ? undefined : res.end();
    }
    console.warn(`universe view converse: ${error.message}`);
    if (!streaming) return res.status(502).json({ error: error.message });
    say({ stage: 'error', error: error.message });
    return res.end();
  } finally {
    clearInterval(beat);
  }
});

/** A tie's end as the ties table stores it: a society is a faction there. */
const ENTITY = { character: 'character', society: 'faction' };
/** Ties that point one way, with the tie that says the same the other way round, when there is one. */
const DIRECTED = { parent_of: 'child_of', child_of: 'parent_of', ancestor: null, guardian_of: null, member_of: null };

/** The tie already recorded that says the same, if there is one. */
function tieThere(universeId, { from, to, type }, q = db) {
  const sql = `SELECT id FROM canon_relationships WHERE project_id = ? AND (
    (source_entity_id = ? AND target_entity_id = ? AND relationship_type = ?) OR
    (source_entity_id = ? AND target_entity_id = ? AND relationship_type = ?))`;
  // Either way round for a tie that is the same both ways (sibling); for one that points (parent of), its mirror.
  const back = type in DIRECTED ? DIRECTED[type] ?? '' : type;
  return q.get(sql, universeId, from.id, to.id, type, to.id, from.id, back);
}

/** A field kept as a list reads, to the author and the conversation, as text with one item on each line. */
const isList = (kind, field) => Boolean(LIST_FIELDS[kind]?.has(field));
const asLines = (stored) => parseList(stored).map((x) => String(x ?? '').trim()).filter(Boolean).join('\n');
const asList = (text) => JSON.stringify(String(text ?? '').split('\n').map((x) => x.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean));

/**
 * What the conversation may place and add to, across the universe: every beat of every story's structure (by
 * "storyId:beatKey", with the story's chapters), and the plan every story follows (by story id).
 */
async function changeContext(universeId) {
  const beats = new Map();
  const plans = new Map();
  const works = await db.all(`SELECT id, title, metadata, adapted_from_id AS "adaptedFromId", arc_id AS "arcId"
    FROM derivative_works WHERE project_id = ? AND parent_id IS NULL`, universeId);
  const titles = new Map((await plansIn(db, universeId)).map((p) => [p.id, p.title]));
  for (const w of works) {
    if (w.arcId && titles.has(w.arcId)) plans.set(w.id, { arcId: w.arcId, title: titles.get(w.arcId) });
    const chapters = await chaptersFor(w.id, { prose: false });
    const view = await structureOf(w, chapters);
    for (const b of view?.beats ?? []) {
      beats.set(`${w.id}:${b.key}`, { key: b.key, beat: b.name, structure: view.name, story: w.title, chapters: chapters.map((c) => ({ number: c.number, title: c.title })) });
    }
  }
  return { beats, plans };
}

/**
 * A beat of the structure a story follows, as it stands now, read on a given connection (inside a keep, the
 * keep's own, so two beats of one story kept together each see the other's placing). `key` is "storyId:beatKey".
 * Null when this universe has no such story, it follows no structure, or the structure has no such beat.
 */
async function beatState(q, universeId, key) {
  const at = String(key).lastIndexOf(':');
  if (at < 1) return null;
  const work = await q.get(`SELECT id, title, metadata, adapted_from_id AS "adaptedFromId" FROM derivative_works
    WHERE id = ? AND project_id = ? AND parent_id IS NULL`, key.slice(0, at), universeId);
  if (!work) return null;
  let story = work;
  for (let steps = 0; story.adaptedFromId && steps < 5; steps += 1) {
    const above = await q.get('SELECT id, title, metadata, adapted_from_id AS "adaptedFromId" FROM derivative_works WHERE id = ? AND parent_id IS NULL', story.adaptedFromId);
    if (!above) break;
    story = above;
  }
  const structure = structureByKey(keptStructure(shapeOf(story)).key);
  const beat = structure?.beats.find((b) => b.key === key.slice(at + 1));
  if (!beat) return null;
  const chapters = (await q.all('SELECT id, title FROM derivative_works WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at', work.id))
    .map((c, i) => ({ ...c, number: i + 1 }));
  const own = keptStructure(shapeOf(work));
  const placing = own.placed[structure.key] ?? {};
  const placed = placing.beats?.[beat.key] ?? null;
  const on = chapters.find((c) => c.id === placed?.chapterId) ?? null;
  return { work, structure, beat, chapters, own, placing, placed, text: on ? chapterWords(on) : '' };
}

/**
 * The chapter a change's words name ("Chapter 3: Ice on the Bow"): one that reads exactly so now, never whichever
 * has since taken its number.
 */
const chapterNamed = (state, words) => state.chapters.find((c) => chapterWords(c) === String(words ?? '').trim()) ?? null;

/** Puts a beat where a placing says ({ chapterId, how, by }), or takes it off its chapter (none). */
async function writeBeat(q, state, placing) {
  const beats = { ...(state.placing.beats ?? {}) };
  if (placing?.chapterId) beats[state.beat.key] = placing;
  else delete beats[state.beat.key];
  await keepStructure(state.work.id, { ...state.own, placed: { ...state.own.placed, [state.structure.key]: { ...state.placing, beats } } }, q);
}

/** Whether a plan already has the act a change would add: one of that title, or where none was given, of those words. */
async function actThere(q, arcId, adding) {
  const row = adding.title
    ? await q.get('SELECT 1 AS there FROM arc_acts WHERE arc_id = ? AND lower(btrim(title)) = lower(?) LIMIT 1', arcId, adding.title.trim())
    : await q.get(`SELECT 1 AS there FROM arc_acts WHERE arc_id = ? AND btrim(title) = '' AND btrim(summary) = ? LIMIT 1`, arcId, adding.summary.trim());
  return Boolean(row);
}

/**
 * What one changeable field reads now, and whether its record is protected; null when this universe has no
 * such record. An act is found through the plan it belongs to, and is protected when its plan is. A beat's
 * "field" is the chapter that carries it.
 */
async function fieldNow(q, universeId, kind, id, field) {
  if (kind === 'beat') {
    const state = await beatState(q, universeId, id);
    return state ? { value: state.text, protected: false } : null;
  }
  const row = kind === 'act'
    ? await q.get(`SELECT a.${field} AS value, arc.is_protected AS protected FROM arc_acts a JOIN story_arcs arc ON arc.id = a.arc_id
        WHERE a.id = ? AND arc.project_id = ?`, id, universeId)
    : await q.get(`SELECT ${field} AS value, ${protectionOf(kind)} FROM ${CHANGEABLE[kind].table} WHERE id = ? AND project_id = ?`, id, universeId);
  if (!row) return null;
  return { value: isList(kind, field) ? asLines(row.value) : row.value ?? '', protected: Boolean(row.protected) };
}

/** Writes one field; an event's year is re-read from its date, as the events route does. */
function writeField(q, kind, id, field, value) {
  const stamp = `to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
  if (kind === 'event' && field === 'date') {
    const year = value.trim() ? ((value.match(/(\d+)(?!.*\d)/) || [])[1] ?? null) : null;
    return q.run(`UPDATE timeline_events SET date = ?, year = ?::int, updated_at = ${stamp} WHERE id = ?`, value, year, id);
  }
  const kept = isList(kind, field) ? asList(value) : value;
  if (PLAIN.has(kind)) return q.run(`UPDATE ${CHANGEABLE[kind].table} SET ${field} = ? WHERE id = ?`, kept, id);
  return q.run(`UPDATE ${CHANGEABLE[kind].table} SET ${field} = ?, updated_at = ${stamp} WHERE id = ?`, kept, id);
}

/**
 * The changes an answer proposes, as they stand against the records: what each
 * field reads now (shown as what it replaces), whether its record is protected,
 * whether a tie is already there. A change that would change nothing is dropped.
 */
async function asTheyStand(universeId, changes) {
  const out = [];
  for (const c of changes) {
    if (c.kind === 'tie') {
      out.push((await tieThere(universeId, c)) ? { ...c, already: true } : c);
      continue;
    }
    if (c.kind === 'newact') {
      // An act to add replaces nothing. It is a change unless its plan already has it (kept before, or added by
      // hand); on a protected plan it is shown as protected, as a change to the plan's own words is.
      const arc = await db.get('SELECT id, is_protected AS protected FROM story_arcs WHERE id = ? AND project_id = ?', c.id.slice(0, c.id.lastIndexOf(':')), universeId);
      if (!arc || await actThere(db, arc.id, c.adding)) continue;
      out.push({ ...c, before: '', protected: Boolean(arc.protected) });
      continue;
    }
    const row = await fieldNow(db, universeId, c.kind, c.id, c.field);
    if (!row || row.value.trim() === c.value) continue;
    out.push({ ...c, before: row.value, protected: row.protected });
  }
  return out;
}

/**
 * Keeps the changes the author ticked, all or none, in one transaction: a field
 * only if it still reads what the author was shown, on a protected record only
 * when the author saw it was protected and ticked it anyway, a tie only once. What each field read before is kept with the change
 * (a generated draft of its own kind, view_keep), so the whole keep can be undone.
 */
router.post('/:id/keep', async (req, res) => {
  const { changes = [], about = null } = req.body ?? {};
  const universe = await db.get(`SELECT id FROM stories WHERE id = ? AND type = 'universe'`, req.params.id);
  if (!universe) return res.status(404).json({ error: 'There is no such universe.' });
  const list = Array.isArray(changes) ? changes : [];
  const known = await knownIn(universe.id);
  // Read again here, as anything sent is: only what the conversation may change, of what this universe has.
  // A beat placed and an act added come back as the conversation asked for them, and are read again as it was.
  const asAsked = (c) => (c?.kind === 'tie' ? { tie: c } : c?.kind === 'beat' ? { beat: c.placing } : c?.kind === 'newact' ? { act: c.adding } : c);
  const context = await changeContext(universe.id);
  const wanted = readChanges(list.map(asAsked), known, context);
  const shown = new Map(list.filter((c) => c && c.kind !== 'tie').map((c) => [`${c.kind}:${c.id}:${c.field}`, typeof c.before === 'string' ? c.before : null]));
  // The chapter each beat was shown landing on, by its words: it is kept there, or not at all.
  const landing = new Map(list.filter((c) => c?.kind === 'beat').map((c) => [`beat:${c.id}:chapter`, typeof c.value === 'string' ? c.value : null]));
  // Protection keeps agents off a settled record; the author, shown it is protected, may still choose to change it.
  const overProtection = new Set(list.filter((c) => c && c.kind !== 'tie' && c.protected === true).map((c) => `${c.kind}:${c.id}:${c.field}`));
  if (!wanted.length) return res.status(400).json({ error: 'There is nothing to keep.' });
  const keptId = randomUUID();
  const at = new Date().toISOString();
  try {
    const kept = await db.transaction(async (q) => {
      const fields = [];
      const ties = [];
      const acts = [];
      const refused = [];
      for (const c of wanted) {
        if (c.kind === 'newact') {
          // An act added after the plan's last, with what was asked for it. Kept by its own id, so it can be taken back.
          const plan = context.plans.get(String(c.adding.story).replace(/^story:/, ''));
          const arc = plan ? await q.get('SELECT id, is_protected AS protected FROM story_arcs WHERE id = ? AND project_id = ?', plan.arcId, universe.id) : null;
          const key = `${c.kind}:${c.id}:${c.field}`;
          if (!arc) { refused.push({ key, why: `${c.name} is not in this universe any more` }); continue; }
          if (arc.protected && !overProtection.has(key)) { refused.push({ key, why: `${c.name} is protected` }); continue; }
          // An act only once, as a tie is: kept again, or added by hand since, the plan is left as it is.
          if (await actThere(q, arc.id, c.adding)) continue;
          const last = await q.get('SELECT MAX(act_number) AS m FROM arc_acts WHERE arc_id = ?', arc.id);
          const id = randomUUID();
          await q.run(`INSERT INTO arc_acts (id, arc_id, act_number, title, span, summary, beats, created_at, updated_at) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?)`,
            id, arc.id, (last?.m ?? 0) + 1, c.adding.title, c.adding.summary, JSON.stringify(c.adding.beats), at, at);
          acts.push({ id, name: c.name, title: c.adding.title, summary: c.adding.summary, beats: c.adding.beats });
          continue;
        }
        if (c.kind === 'tie') {
          if (await tieThere(universe.id, c, q)) continue;
          const id = randomUUID();
          await q.run(`INSERT INTO canon_relationships (id, project_id, source_entity_id, source_entity_type, target_entity_id, target_entity_type, relationship_type, notes, source_draft_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, universe.id, c.from.id, ENTITY[c.from.kind], c.to.id, ENTITY[c.to.kind], c.type, c.note ?? '', keptId);
          ties.push({ id, from: c.from, to: c.to, type: c.type, words: c.words });
          continue;
        }
        const row = await fieldNow(q, universe.id, c.kind, c.id, c.field);
        const expected = shown.get(`${c.kind}:${c.id}:${c.field}`);
        const key = `${c.kind}:${c.id}:${c.field}`;
        if (!row) { refused.push({ key, why: `${c.name} is not in this universe any more` }); continue; }
        if (row.protected && !overProtection.has(key)) { refused.push({ key, why: `${c.name} is protected` }); continue; }
        if (expected != null && row.value !== expected) { refused.push({ key, why: `${c.name}: ${c.label.toLowerCase()} changed since you saw it` }); continue; }
        let prior;
        if (c.kind === 'beat') {
          // On the chapter itself, found by the words the author was shown; a chapter that no longer reads so
          // (renumbered, renamed, gone) is not guessed at. The author's, since they kept it. How it was placed
          // before is kept whole, so undoing puts back the chapter, the words for how it carries it and who placed it.
          const state = await beatState(q, universe.id, c.id);
          const seen = landing.get(key);
          const chapter = c.value ? chapterNamed(state, c.value) : null;
          if ((seen != null && seen !== c.value) || (c.value && !chapter)) { refused.push({ key, why: `${c.name}: its chapters changed since you saw it` }); continue; }
          prior = state.placed;
          await writeBeat(q, state, chapter ? { chapterId: chapter.id, how: c.placing?.how ?? '', by: 'author' } : null);
        } else await writeField(q, c.kind, c.id, c.field, c.value);
        // A list is kept as its items: what it reads after is what was written, item by item.
        const after = isList(c.kind, c.field) ? asLines(asList(c.value)) : c.value;
        fields.push({ kind: c.kind, id: c.id, name: c.name, field: c.field, label: c.label, before: row.value, after, ...(c.kind === 'beat' ? { prior } : {}) });
      }
      if (refused.length) throw Object.assign(new Error(refused.map((r) => r.why).join('; ')), { refused });
      await q.run(`INSERT INTO generated_drafts (id, project_id, artifact_type, payload, status, prompt_fingerprint) VALUES (?, ?, 'view_keep', ?::jsonb, 'accepted', ?)`,
        keptId, universe.id, JSON.stringify({ fields, ties, acts, about, at }), `view_keep:${keptId}`);
      return { fields, ties, acts };
    });
    return res.json({ kept: { id: keptId, count: kept.fields.length + kept.ties.length + kept.acts.length, at } });
  } catch (error) {
    if (error.refused) {
      return res.status(409).json({
        error: `Nothing was kept: ${error.message}. Uncheck what changed and keep the rest, or ask again to see it as it is now.`,
        refused: error.refused.map((r) => r.key),
      });
    }
    console.warn(`universe view keep: ${error.message}`);
    return res.status(500).json({ error: `Nothing was kept: ${error.message}` });
  }
});

/**
 * Undoes a keep: each field goes back to what it read before, unless it has
 * changed again since (then it is left, and named); the ties it added go.
 */
router.post('/:id/keep/:keptId/undo', async (req, res) => {
  const kept = await db.get(`SELECT id, payload FROM generated_drafts WHERE id = ? AND project_id = ? AND artifact_type = 'view_keep'`, req.params.keptId, req.params.id);
  if (!kept) return res.status(404).json({ error: 'There is no such change to undo.' });
  const payload = parseJson(kept.payload, {}) ?? {};
  if (payload.undone) return res.json({ undone: 0, leftAsIs: payload.leftAsIs ?? [], already: true });
  const leftAsIs = [];
  let undone = 0;
  try {
    await db.transaction(async (q) => {
      for (const f of payload.fields ?? []) {
        if (f.kind !== 'beat' && !CHANGEABLE[f.kind]?.fields.has(f.field)) continue;
        const row = await fieldNow(q, req.params.id, f.kind, f.id, f.field);
        if (!row) continue;
        if (row.value !== f.after) { leftAsIs.push(`${f.name}: ${f.label.toLowerCase()}`); continue; }
        if (f.kind === 'beat') {
          const state = await beatState(q, req.params.id, f.id);
          if ('prior' in f) await writeBeat(q, state, f.prior);
          else {
            // A keep from before placings were recorded whole: back by the chapter's words, if a chapter still reads so.
            const chapter = f.before ? chapterNamed(state, f.before) : null;
            if (f.before && !chapter) { leftAsIs.push(`${f.name}: ${f.label.toLowerCase()}`); continue; }
            await writeBeat(q, state, chapter ? { chapterId: chapter.id, how: '', by: 'author' } : null);
          }
        } else await writeField(q, f.kind, f.id, f.field, f.before);
        undone += 1;
      }
      // An act the keep added goes, unless it has been worked on since: words changed, or a chapter placed in it.
      for (const a of payload.acts ?? []) {
        const act = await q.get('SELECT id, title, summary, beats FROM arc_acts WHERE id = ?', a.id);
        if (!act) continue;
        const placed = await q.get('SELECT count(*)::int AS n FROM derivative_works WHERE act_id = ?', a.id);
        const same = act.title === a.title && act.summary === a.summary && JSON.stringify(parseList(act.beats)) === JSON.stringify(a.beats ?? []);
        if (!same || placed.n > 0) { leftAsIs.push(`${a.name}: the act added`); continue; }
        await q.run('DELETE FROM arc_acts WHERE id = ?', a.id);
        undone += 1;
      }
      for (const t of payload.ties ?? []) undone += (await q.run('DELETE FROM canon_relationships WHERE id = ?', t.id)).changes;
      await q.run(`UPDATE generated_drafts SET status = 'rejected', payload = ?::jsonb, updated_at = now() WHERE id = ?`,
        JSON.stringify({ ...payload, undone: new Date().toISOString(), leftAsIs }), kept.id);
    });
  } catch (error) {
    console.warn(`universe view undo: ${error.message}`);
    return res.status(500).json({ error: `Nothing was undone: ${error.message}` });
  }
  return res.json({ undone, leftAsIs });
});

/**
 * A story's chapters in order, numbered as they stand (1, 2, 3: the numbers the drawing and the conversation
 * use), with what the movement is drawn from. Without their prose when only their order and state are wanted.
 */
async function chaptersFor(storyId, { prose = true } = {}) {
  const rows = await db.all(`SELECT id, title, description, ${prose ? 'content AS prose,' : ''}
      length(content)::int AS length, updated_at AS "updatedAt", act_id AS "actId", adapted_from_id AS "retellsId"
    FROM derivative_works WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at`, storyId);
  return rows.map((c, i) => ({ ...c, number: i + 1 }));
}

/** A form's word for one of its parts: "chapter", "session", "spread". */
const partWord = (type) => formOf(type).parts.replace(/s$/, '');
/** A form as it is named on its own: "Graphic novel". */
const formTitle = (type) => formOf(type).label.replace(/^an? /, '').replace(/^./, (c) => c.toUpperCase());

/** The story a telling retells, by name; null for a work that is no telling. */
async function retoldStory(storyId) {
  if (!storyId) return null;
  const story = await db.get('SELECT id, title FROM derivative_works WHERE id = ? AND parent_id IS NULL', storyId);
  return story ? { id: story.id, name: story.title } : null;
}

/** The chapter a part of a telling retells: which chapter of its story it is, by the number it has now. */
async function retoldChapter(chapterId) {
  if (!chapterId) return null;
  const chapter = await db.get('SELECT id, title, parent_id AS "storyId" FROM derivative_works WHERE id = ? AND parent_id IS NOT NULL', chapterId);
  if (!chapter) return null;
  const at = (await chaptersFor(chapter.storyId, { prose: false })).find((c) => c.id === chapter.id);
  return at ? { id: chapter.id, number: at.number, title: chapter.title } : null;
}

/**
 * What a telling is made of, against the story it retells ("several of them could retell the same story and
 * add specific elements"): its form and who it is for, what was asked of it, each of its parts with the chapter
 * it retells or none (a part of its own), and the story's chapters it has no part for. Null for a work that is
 * no telling.
 */
async function tellingOf(work, parts) {
  if (!work.adaptedFromId) return null;
  const story = await db.get('SELECT id, title FROM derivative_works WHERE id = ? AND parent_id IS NULL', work.adaptedFromId);
  if (!story) return null;
  const chapters = await chaptersFor(story.id, { prose: false });
  const byId = new Map(chapters.map((c) => [c.id, c]));
  const retold = new Set(parts.map((p) => p.retellsId).filter(Boolean));
  const brief = (c) => ({ id: c.id, number: c.number, title: c.title });
  return {
    of: { id: story.id, name: story.title },
    form: formTitle(work.type),
    audience: audienceOf(work.audience)?.label ?? '',
    asked: String((parseJson(work.metadata, {}) ?? {}).adaptation ?? '').trim(),
    partWord: partWord(work.type),
    partsWord: formOf(work.type).parts,
    parts: parts.map((p) => ({ ...brief(p), written: p.length > 0, retells: p.retellsId && byId.has(p.retellsId) ? brief(byId.get(p.retellsId)) : null })),
    leftOut: chapters.filter((c) => !retold.has(c.id)).map(brief),
    // The story's chapters, for saying which one each part retells.
    chapters: chapters.map(brief),
  };
}

/** What is decided about a work, kept with it: its seed, premise, decisions, drawing and structure. */
function shapeOf(work) {
  return (parseJson(work.metadata, {}) ?? {}).shape ?? {};
}

/** The story a work retells, followed back to where it began; the work itself when it is no telling. */
async function storyRetold(work) {
  let at = work;
  for (let steps = 0; at.adaptedFromId && steps < 5; steps += 1) {
    const above = await db.get('SELECT id, title, metadata, adapted_from_id AS "adaptedFromId" FROM derivative_works WHERE id = ? AND parent_id IS NULL', at.adaptedFromId);
    if (!above) break;
    at = above;
  }
  return at;
}

/**
 * The structure a work follows (server/storyStructures.js), with the chapter of its own that carries each beat;
 * null when it follows none. Which structure is the story's choice, and a telling follows its story's; where
 * the beats land is each work's own.
 */
async function structureOf(work, chapters) {
  const story = await storyRetold(work);
  const structure = structureByKey(keptStructure(shapeOf(story)).key);
  if (!structure) return null;
  return structureView(structure, keptStructure(shapeOf(work)).placed[structure.key], chapters, {
    of: story.id === work.id ? null : { id: story.id, title: story.title },
    fingerprint: fingerprintOf(chapters),
    // How long this work is planned to be: a telling's own, since it has its own parts.
    planned: plannedLength(shapeOf(work), chapters.length),
  });
}

/** Writes how long a work is planned to be, leaving the rest of its shape as it is. */
const keepPlanned = (workId, value) => db.run(`UPDATE derivative_works SET metadata = jsonb_set(
    jsonb_set(COALESCE(metadata, '{}'::jsonb), '{shape}', COALESCE(metadata->'shape', '{}'::jsonb), true),
    '{shape,planned}', ?::jsonb, true) WHERE id = ?`, JSON.stringify(value), workId);

/** Writes what is kept of a work's structure, leaving the rest of its shape as it is; on the connection given, when a keep is under way. */
const keepStructure = (workId, value, q = db) => q.run(`UPDATE derivative_works SET metadata = jsonb_set(
    jsonb_set(COALESCE(metadata, '{}'::jsonb), '{shape}', COALESCE(metadata->'shape', '{}'::jsonb), true),
    '{shape,structure}', ?::jsonb, true) WHERE id = ?`, JSON.stringify(value), workId);

/** A story in this universe, with the movement kept for it and whether its chapters have changed since. */
async function storyWithMovement(universeId, storyId) {
  const story = await db.get(`SELECT id, title, metadata, adapted_from_id AS "adaptedFromId"
    FROM derivative_works WHERE id = ? AND project_id = ? AND parent_id IS NULL`, storyId, universeId);
  if (!story) return null;
  const chapters = await chaptersFor(story.id);
  const kept = shapeOf(story).movement ?? null;
  return {
    story,
    chapters,
    body: {
      movement: kept?.movement ?? null,
      drawnAt: kept?.drawnAt ?? null,
      stale: Boolean(kept && kept.fingerprint !== fingerprintOf(chapters)),
      chapters: chapters.map((c) => ({ id: c.id, number: c.number, title: c.title })),
      // The structure it follows, with the chapter that carries each beat, and the ones there are to choose between.
      structure: await structureOf(story, chapters),
      structures: structureChoices(),
      // How many chapters it is planned to have, when the author has said: never fewer than it has.
      planned: plannedLength(shapeOf(story), chapters.length),
    },
  };
}

/** A story zoomed out, as kept: its movement, when it was drawn, and whether its chapters have changed since. */
router.get('/:id/movement/:storyId', async (req, res) => {
  const found = await storyWithMovement(req.params.id, req.params.storyId);
  if (!found) return res.status(404).json({ error: 'There is no such story in this universe.' });
  return res.json(found.body);
});

/**
 * Draws a story's movement from its chapters and keeps it with the story.
 * Asked for as a stream, it says what it is doing as it goes, as the
 * conversation does; the drawing comes last.
 */
router.post('/:id/movement/:storyId', async (req, res) => {
  const universe = await db.get(`SELECT id, title FROM stories WHERE id = ? AND type = 'universe'`, req.params.id);
  const found = universe ? await storyWithMovement(universe.id, req.params.storyId) : null;
  if (!found) return res.status(404).json({ error: 'There is no such story in this universe.' });
  if (!found.chapters.length) return res.status(409).json({ error: 'It has no chapters yet to draw it from.' });
  if (!agentEnabled()) return res.status(503).json({ error: 'No agent is answering. Choose one in Desk settings, or start the workstation\'s.' });

  const streaming = /text\/event-stream/.test(req.get('accept') ?? '');
  const say = (event) => { if (streaming && !res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`); };
  if (streaming) {
    res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
  }
  const stopped = new AbortController();
  res.on('close', () => { if (!res.writableFinished) stopped.abort(); });
  let beat = null;
  try {
    const { story, chapters } = found;
    say({ stage: 'reading', text: `Reading the ${chapters.length} ${chapters.length === 1 ? 'chapter' : 'chapters'} of ${story.title}` });
    const shaped = await viewItem(universe.id, 'story', story.id);
    const characters = await db.all('SELECT id, name, role FROM characters WHERE project_id = ? ORDER BY name', universe.id);
    const prompt = buildMovementPrompt({ universe, story: { title: story.title, ...shaped }, chapters, characters });
    say({ stage: 'asking', text: `${agentLabel()} is drawing how ${story.title} moves across its chapters` });
    const started = Date.now();
    beat = setInterval(() => say({ stage: 'waiting', seconds: Math.round((Date.now() - started) / 1000) }), 5_000);
    const raw = await runAgent(prompt, { signal: stopped.signal });
    const movement = readMovement(raw, { chapterCount: chapters.length, characters: new Map(characters.map((c) => [c.id, c.name])) });
    if (!movement) throw new Error('The drawing that came back named no one whose line runs through it. Draw it again.');
    const drawnAt = new Date().toISOString();
    // Kept with the story, under its shape, beside the rest of what is decided about it.
    await db.run(`UPDATE derivative_works SET metadata = jsonb_set(
        jsonb_set(COALESCE(metadata, '{}'::jsonb), '{shape}', COALESCE(metadata->'shape', '{}'::jsonb), true),
        '{shape,movement}', ?::jsonb, true) WHERE id = ?`,
    JSON.stringify({ drawnAt, fingerprint: fingerprintOf(chapters), movement }), story.id);
    const body = (await storyWithMovement(universe.id, story.id)).body;
    if (!streaming) return res.json(body);
    say({ stage: 'answer', answer: body });
    return res.end();
  } catch (error) {
    if (stopped.signal.aborted) return res.destroyed ? undefined : res.end();
    console.warn(`universe view movement: ${error.message}`);
    if (!streaming) return res.status(502).json({ error: error.message });
    say({ stage: 'error', error: error.message });
    return res.end();
  } finally {
    clearInterval(beat);
  }
});

/**
 * Says how many chapters a story is planned to have, or that no length is planned. Never fewer than it has:
 * a story with five chapters is planned at five (it is all there) or more (some are still to come).
 */
router.put('/:id/length/:storyId', async (req, res) => {
  const found = await storyWithMovement(req.params.id, req.params.storyId);
  if (!found) return res.status(404).json({ error: 'There is no such story in this universe.' });
  const asked = req.body?.chapters ?? null;
  if (asked !== null) {
    if (!Number.isInteger(asked) || asked < 1 || asked > 500) return res.status(400).json({ error: 'A planned length is a whole number of chapters.' });
    if (asked < found.chapters.length) {
      return res.status(400).json({ error: `It already has ${found.chapters.length} chapters. Plan at least that many.` });
    }
  }
  await keepPlanned(found.story.id, asked === null ? null : { chapters: asked });
  return res.json((await storyWithMovement(req.params.id, req.params.storyId)).body);
});

/**
 * Sets the structure a story follows, or none (server/storyStructures.js). Chosen from a telling, it is set on
 * the story the telling retells, since the choice is the story's. Where its beats were placed is kept for each
 * structure, so choosing another and coming back loses nothing.
 */
router.put('/:id/structure/:storyId', async (req, res) => {
  const found = await storyWithMovement(req.params.id, req.params.storyId);
  if (!found) return res.status(404).json({ error: 'There is no such story in this universe.' });
  const key = req.body?.key ?? null;
  if (key !== null && !structureByKey(key)) return res.status(400).json({ error: 'There is no such structure.' });
  const story = await storyRetold(found.story);
  await keepStructure(story.id, { ...keptStructure(shapeOf(story)), key });
  return res.json((await storyWithMovement(req.params.id, req.params.storyId)).body);
});

/**
 * Places a beat on a chapter by hand, or takes it off its chapter ("No chapter yet"). What the author places
 * stays where they put it: the collaborator places only the beats that are on no chapter, or that it placed.
 */
router.put('/:id/structure/:storyId/beats/:beat', async (req, res) => {
  const found = await storyWithMovement(req.params.id, req.params.storyId);
  if (!found) return res.status(404).json({ error: 'There is no such story in this universe.' });
  const view = found.body.structure;
  if (!view) return res.status(409).json({ error: 'It follows no structure yet. Choose one first.' });
  const beat = view.beats.find((b) => b.key === req.params.beat);
  if (!beat) return res.status(404).json({ error: `That is not a beat of ${view.name}.` });
  const chapterId = req.body?.chapterId ?? null;
  const chapter = chapterId === null ? null : found.chapters.find((c) => c.id === chapterId);
  if (chapterId !== null && !chapter) return res.status(400).json({ error: 'That chapter is not in this story.' });
  const own = keptStructure(shapeOf(found.story));
  const placing = own.placed[view.key] ?? {};
  // The collaborator's words for how a chapter carries it stay only while it stays on that chapter.
  const how = chapter && chapter.number === beat.chapter ? beat.how : '';
  const beats = { ...(placing.beats ?? {}) };
  if (chapter) beats[beat.key] = { chapterId, how, by: 'author' };
  else delete beats[beat.key];
  await keepStructure(found.story.id, { ...own, placed: { ...own.placed, [view.key]: { ...placing, beats } } });
  return res.json((await storyWithMovement(req.params.id, req.params.storyId)).body);
});

/**
 * Asks the collaborator which chapter carries each beat the author has not placed, and keeps what it finds
 * with the story. Asked for as a stream, it says what it is doing as it goes, as drawing the movement does.
 * A beat it leaves out is left with no chapter: that is the gap the structure is there to show.
 */
router.post('/:id/structure/:storyId/place', async (req, res) => {
  const universe = await db.get(`SELECT id, title FROM stories WHERE id = ? AND type = 'universe'`, req.params.id);
  const found = universe ? await storyWithMovement(universe.id, req.params.storyId) : null;
  if (!found) return res.status(404).json({ error: 'There is no such story in this universe.' });
  const view = found.body.structure;
  if (!view) return res.status(409).json({ error: 'It follows no structure yet. Choose one first.' });
  if (!found.chapters.length) return res.status(409).json({ error: 'It has no chapters yet to place its beats on.' });
  if (!beatsToPlace(view).length) return res.status(409).json({ error: 'You have placed every beat yourself, so there is nothing left to place.' });
  if (!agentEnabled()) return res.status(503).json({ error: 'No agent is answering. Choose one in Desk settings, or start the workstation\'s. You can still place each beat by hand.' });

  const streaming = /text\/event-stream/.test(req.get('accept') ?? '');
  const say = (event) => { if (streaming && !res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`); };
  if (streaming) {
    res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
  }
  const stopped = new AbortController();
  res.on('close', () => { if (!res.writableFinished) stopped.abort(); });
  let beat = null;
  try {
    const { story, chapters } = found;
    say({ stage: 'reading', text: `Reading the ${chapters.length} ${chapters.length === 1 ? 'chapter' : 'chapters'} of ${story.title}` });
    const shaped = await viewItem(universe.id, 'story', story.id);
    const prompt = buildPlacingPrompt({ universe, story: { title: story.title, ...shaped }, view, chapterLines: chapterLines(chapters) });
    say({ stage: 'asking', text: `${agentLabel()} is finding which chapter carries each beat of ${view.name}` });
    const started = Date.now();
    beat = setInterval(() => say({ stage: 'waiting', seconds: Math.round((Date.now() - started) / 1000) }), 5_000);
    const raw = await runAgent(prompt, { signal: stopped.signal });
    const placed = readPlacing(raw, { view, chapterCount: chapters.length });
    if (!placed) throw new Error('What came back placed nothing that could be read. Ask again, or place each beat by hand.');
    // Read again before writing: the author may have placed one by hand while this was being asked.
    const fresh = await storyWithMovement(universe.id, story.id);
    const own = keptStructure(shapeOf(fresh.story));
    const placing = own.placed[view.key] ?? {};
    const beats = { ...(placing.beats ?? {}) };
    for (const b of beatsToPlace(fresh.body.structure ?? view)) {
      const at = placed.get(b.key);
      if (at) beats[b.key] = { chapterId: chapters[at.chapter - 1].id, how: at.how, by: 'agent' };
      else delete beats[b.key];
    }
    await keepStructure(story.id, { ...own, placed: { ...own.placed, [view.key]: { placedAt: new Date().toISOString(), fingerprint: fingerprintOf(chapters), beats } } });
    const body = (await storyWithMovement(universe.id, story.id)).body;
    if (!streaming) return res.json(body);
    say({ stage: 'answer', answer: body });
    return res.end();
  } catch (error) {
    if (stopped.signal.aborted) return res.destroyed ? undefined : res.end();
    console.warn(`universe view structure: ${error.message}`);
    if (!streaming) return res.status(502).json({ error: error.message });
    say({ stage: 'error', error: error.message });
    return res.end();
  } finally {
    clearInterval(beat);
  }
});

/**
 * Sets the plan a story follows (server/storyPlan.js): one of this universe's, a new one of its own, or none.
 * A plan is an arc, kept as arcs always were; this only says which one the work is told from. Its chapters keep
 * the acts they were placed in, which show again if the plan is followed again.
 */
router.put('/:id/plan/:storyId', async (req, res) => {
  const work = await db.get('SELECT id, title FROM derivative_works WHERE id = ? AND project_id = ? AND parent_id IS NULL', req.params.storyId, req.params.id);
  if (!work) return res.status(404).json({ error: 'There is no such story in this universe.' });
  let arcId = req.body?.arcId ?? null;
  if (arcId === 'new') {
    arcId = randomUUID();
    const last = await db.get('SELECT MAX(arc_number) AS m FROM story_arcs WHERE project_id = ?', req.params.id);
    const now = new Date().toISOString();
    await db.run(`INSERT INTO story_arcs (id, project_id, arc_number, title, description, details, is_protected, created_at, updated_at)
      VALUES (?, ?, ?, ?, '', '[]', false, ?, ?)`, arcId, req.params.id, (last?.m ?? 0) + 1, work.title, now, now);
  } else if (arcId !== null) {
    const arc = await db.get('SELECT id FROM story_arcs WHERE id = ? AND project_id = ?', arcId, req.params.id);
    if (!arc) return res.status(400).json({ error: 'That plan is not in this universe.' });
  }
  const before = (await db.get('SELECT arc_id AS "arcId" FROM derivative_works WHERE id = ?', work.id))?.arcId ?? null;
  await db.run('UPDATE derivative_works SET arc_id = ?, updated_at = ? WHERE id = ?', arcId, new Date().toISOString(), work.id);
  // A plan left behind that was only a name (nothing written of it, no act) and that nothing else is told from is
  // removed, so starting one by mistake leaves nothing in every story's list.
  let removed = false;
  if (before && before !== arcId && await planIsEmpty(db, before)) {
    const others = await db.get('SELECT count(*)::int AS n FROM derivative_works WHERE arc_id = ?', before);
    if (others.n === 0) removed = (await db.run('DELETE FROM story_arcs WHERE id = ? AND project_id = ?', before, req.params.id)).changes > 0;
  }
  return res.json({ arcId, removed });
});

/** Removes an act of the plan a story follows, while it is still empty: no words, no beats, and no chapter placed in it by any work. */
router.delete('/:id/plan/:storyId/acts/:actId', async (req, res) => {
  const work = await db.get('SELECT arc_id AS "arcId" FROM derivative_works WHERE id = ? AND project_id = ? AND parent_id IS NULL', req.params.storyId, req.params.id);
  if (!work) return res.status(404).json({ error: 'There is no such story in this universe.' });
  const act = await db.get('SELECT id, span, summary, beats FROM arc_acts WHERE id = ? AND arc_id = ?', req.params.actId, work.arcId ?? '');
  if (!act) return res.status(404).json({ error: 'That act is not in the plan it follows.' });
  const placed = await db.get('SELECT count(*)::int AS n FROM derivative_works WHERE act_id = ?', act.id);
  if (String(act.summary ?? '').trim() || String(act.span ?? '').trim() || parseList(act.beats).length || placed.n > 0) {
    return res.status(409).json({ error: 'It is not empty: it has words, beats or chapters. Only an act with nothing in it can be removed here.' });
  }
  await db.run('DELETE FROM arc_acts WHERE id = ?', act.id);
  return res.json({ removed: true });
});

/**
 * Says which chapter of the story a part of a telling retells, or that it retells no one chapter. A telling made
 * of a story starts with a part for each chapter, each linked; one reshaped since, or written first, is linked here.
 */
router.put('/:id/chapter/:chapterId/retells', async (req, res) => {
  const part = await db.get(`SELECT p.id, w.adapted_from_id AS "storyId" FROM derivative_works p JOIN derivative_works w ON w.id = p.parent_id
    WHERE p.id = ? AND p.project_id = ?`, req.params.chapterId, req.params.id);
  if (!part) return res.status(404).json({ error: 'There is no such chapter in this universe.' });
  if (!part.storyId) return res.status(409).json({ error: 'It is not part of a telling, so it retells nothing.' });
  const chapterId = req.body?.chapterId ?? null;
  if (chapterId !== null) {
    const chapter = await db.get('SELECT id FROM derivative_works WHERE id = ? AND parent_id = ?', chapterId, part.storyId);
    if (!chapter) return res.status(400).json({ error: 'That is not a chapter of the story it retells.' });
  }
  // Not a change to the part itself: its time of change stays, as when it is placed in an act.
  await db.run('UPDATE derivative_works SET adapted_from_id = ? WHERE id = ?', chapterId, part.id);
  return res.json({ chapterId });
});

/** Adds an act to the plan a story follows, after its last: empty, for the author and the collaborator to shape. */
router.post('/:id/plan/:storyId/acts', async (req, res) => {
  const work = await db.get('SELECT arc_id AS "arcId" FROM derivative_works WHERE id = ? AND project_id = ? AND parent_id IS NULL', req.params.storyId, req.params.id);
  if (!work) return res.status(404).json({ error: 'There is no such story in this universe.' });
  const arc = work.arcId ? await db.get('SELECT id FROM story_arcs WHERE id = ? AND project_id = ?', work.arcId, req.params.id) : null;
  if (!arc) return res.status(409).json({ error: 'It has no plan yet. Start one first.' });
  const last = await db.get('SELECT MAX(act_number) AS m FROM arc_acts WHERE arc_id = ?', arc.id);
  const id = randomUUID();
  const now = new Date().toISOString();
  const number = (last?.m ?? 0) + 1;
  await db.run(`INSERT INTO arc_acts (id, arc_id, act_number, title, span, summary, beats, created_at, updated_at) VALUES (?, ?, ?, ?, '', '', '[]', ?, ?)`,
    id, arc.id, number, String(req.body?.title ?? '').trim().slice(0, 200), now, now);
  return res.status(201).json({ id, number });
});

/** Places a chapter in an act of the plan its story follows, or in none. */
router.put('/:id/chapter/:chapterId/act', async (req, res) => {
  const chapter = await db.get(`SELECT p.id, w.arc_id AS "arcId" FROM derivative_works p JOIN derivative_works w ON w.id = p.parent_id
    WHERE p.id = ? AND p.project_id = ?`, req.params.chapterId, req.params.id);
  if (!chapter) return res.status(404).json({ error: 'There is no such chapter in this universe.' });
  const actId = req.body?.actId ?? null;
  if (actId !== null) {
    const act = await db.get('SELECT id FROM arc_acts WHERE id = ? AND arc_id = ?', actId, chapter.arcId ?? '');
    if (!act) return res.status(400).json({ error: 'That act is not in the plan its story follows.' });
  }
  // Not a change to the chapter itself: its time of change stays, so the story's drawing is not marked out of date.
  await db.run('UPDATE derivative_works SET act_id = ? WHERE id = ?', actId, chapter.id);
  return res.json({ actId });
});

/**
 * Inspiration (docs/story-shaping-intent.md, "Inspiration"): the universe's
 * pictures, each drifting slowly. A picture is given depth by the author's
 * ChatGPT, through Codex (server/pictureLayers.js): the outline of what is
 * near, and the far scene with that taken out and painted in. Both are kept
 * as a generated draft of its own kind (picture_layers), the latest one per
 * picture, so no table changes; the browser makes the near layer.
 */
const keptName = (url) => (String(url ?? '').startsWith(`${MEDIA_ROUTE}/`) ? String(url).slice(MEDIA_ROUTE.length + 1) : null);

/** The depth kept for each picture of a universe, the latest per picture: { outline, far } as kept files. */
async function layersOf(universeId) {
  const rows = await db.all(`SELECT payload FROM generated_drafts
    WHERE project_id = ? AND artifact_type = 'picture_layers' AND status = 'accepted' ORDER BY created_at`, universeId);
  return new Map(rows.map((r) => parseJson(r.payload, {})).filter((p) => p?.pictureId && p.outline && p.far).map((p) => [p.pictureId, p]));
}

/** One picture of a universe (not a comic's panel), as it is recorded. */
const inspirationPicture = (universeId, pictureId) => db.get(`SELECT id, url, title, caption, kind, subject_type AS "subjectType",
    subject_id AS "subjectId", width, height FROM media_assets WHERE id = ? AND project_id = ? AND kind <> 'panel'`, pictureId, universeId);

router.get('/:id/inspiration', async (req, res) => {
  const universe = await db.get(`SELECT id FROM stories WHERE id = ? AND type = 'universe'`, req.params.id);
  if (!universe) return res.status(404).json({ error: 'There is no such universe.' });
  const rows = await db.all(`SELECT id, url, title, caption, kind, subject_type AS "subjectType", subject_id AS "subjectId", width, height
    FROM media_assets WHERE project_id = ? AND kind <> 'panel' ORDER BY created_at DESC`, universe.id);
  const layers = await layersOf(universe.id);
  const pictures = [];
  for (const r of rows) {
    if (!keptName(r.url)) continue;
    pictures.push({ id: r.id, title: await pictureName(r), kind: r.kind, url: r.url, width: r.width, height: r.height, layered: layers.has(r.id), subject: r.subjectType ?? null });
  }
  // Whether Give it depth can be offered here, or why not; the pictures being given depth now; how the last run
  // for a picture ended, when it did not end with depth (so a gallery that was only watching can say); and the
  // pictures whose outline is kept, for which trying again asks ChatGPT for one picture.
  const mine = (m) => [...m.values()].filter((r) => r.universeId === universe.id);
  const now = Date.now();
  const giving = mine(runs).map((r) => ({ pictureId: r.pictureId, started: r.started, stage: r.stage }));
  const ended = mine(endings).filter((e) => now - e.at < ENDED_KEPT_MS).map(({ universeId: _u, ...e }) => e);
  const kept = mine(outlines).filter((o) => now - o.at < OUTLINE_KEPT_MS).map((o) => o.pictureId);
  return res.json({ pictures, ...(await depthOffer()), giving, ended, kept });
});

const FILES = new Set(['picture', 'outline', 'far']);

router.get('/:id/inspiration/:pictureId/:which', async (req, res) => {
  const { which } = req.params;
  if (!FILES.has(which)) return res.status(404).json({ error: 'There is no such file.' });
  const picture = await inspirationPicture(req.params.id, req.params.pictureId);
  if (!picture) return res.status(404).json({ error: 'There is no such picture in this universe.' });
  const url = which === 'picture' ? picture.url : (await layersOf(req.params.id)).get(picture.id)?.[which];
  const kept = url ? await readKept(keptName(url) ?? '') : null;
  if (!kept) return res.status(404).json({ error: which === 'picture' ? 'That picture is not kept here.' : 'It has not been given depth.' });
  return res.type(kept.contentType ?? 'image/png').set('Cache-Control', 'private, max-age=86400').send(kept.bytes);
});

/**
 * Depth being given now, by picture: the universe, when it began, where it
 * has got to, how to stop it, and who is listening. A run outlives the page
 * that began it: leaving the gallery or closing Desk's window no longer throws
 * away the ChatGPT pictures already spent; what it draws is kept when it
 * finishes, and only Stop stops it (both reviews of 2026-10-19).
 */
const runs = new Map();

/**
 * The outline ChatGPT drew for a picture whose far scene then failed, or was
 * stopped, kept for half an hour, so trying again asks for one picture, not two.
 */
const outlines = new Map();
const OUTLINE_KEPT_MS = 30 * 60_000;

/** How the last run for a picture ended, when it did not end with depth, for half an hour. */
const endings = new Map();
const ENDED_KEPT_MS = 30 * 60_000;

function giveDepth({ universeId, picture, ready }) {
  const controller = new AbortController();
  const run = { pictureId: picture.id, universeId, started: Date.now(), stage: 'Asking ChatGPT to give it depth', controller, listeners: new Set() };
  endings.delete(picture.id);
  const emit = (event) => {
    if (event.text) run.stage = event.text;
    for (const listener of run.listeners) listener(event);
  };
  run.done = (async () => {
    const kept = await readKept(keptName(picture.url) ?? '');
    if (!kept) throw new Error('That picture is not kept here.');
    const shown = { bytes: kept.bytes, mediaType: kept.contentType ?? 'image/png' };
    const known = outlines.get(picture.id);
    let outline;
    if (known && Date.now() - known.at < OUTLINE_KEPT_MS) {
      emit({ stage: 'asking', text: '1 of 2: using the outline ChatGPT drew before' });
      outline = known;
    } else {
      emit({ stage: 'asking', text: '1 of 2: ChatGPT is outlining what is near' });
      [outline] = await drawWithCodex(ready.here, OUTLINE_PROMPT, [shown], { signal: controller.signal });
    }
    let far;
    try {
      emit({ stage: 'asking', text: '2 of 2: ChatGPT is painting the scene behind it' });
      [far] = await drawWithCodex(ready.here, FAR_PROMPT, [shown, { bytes: outline.bytes, mediaType: outline.contentType }], { signal: controller.signal });
    } catch (error) {
      outlines.set(picture.id, { pictureId: picture.id, universeId, bytes: outline.bytes, contentType: outline.contentType, at: Date.now() });
      error.outlineKept = true;
      throw error;
    }
    const keptOutline = await keepBytes(outline.bytes, outline.contentType);
    const keptFar = await keepBytes(far.bytes, far.contentType);
    const lost = [keptOutline, keptFar].find((k) => !k.stored);
    if (lost) throw new Error(`What ChatGPT drew could not be kept: ${lost.detail}`);
    const madeAt = new Date().toISOString();
    await db.run(`INSERT INTO generated_drafts (id, project_id, artifact_type, payload, status, prompt_fingerprint)
      VALUES (?, ?, 'picture_layers', ?::jsonb, 'accepted', ?)`,
    randomUUID(), universeId, JSON.stringify({ pictureId: picture.id, outline: keptOutline.url, far: keptFar.url, by: 'ChatGPT through Codex', madeAt }), `picture_layers:${picture.id}:${madeAt}`);
    outlines.delete(picture.id);
    return { pictureId: picture.id, layered: true, madeAt };
  })();
  run.done.catch((error) => {
    const stopped = controller.signal.aborted;
    if (!stopped) console.warn(`inspiration layers: ${error.message}`);
    endings.set(picture.id, {
      pictureId: picture.id, universeId, at: Date.now(), stopped, outlineKept: Boolean(error.outlineKept),
      error: runEnded(error, run), said: stopped ? null : error.message, by: whoseFault(error),
    });
  }).finally(() => runs.delete(picture.id));
  runs.set(picture.id, run);
  return run;
}

/** Whose part of the run failed: ChatGPT drawing, or Contesora keeping what it drew. */
const whoseFault = (error) => (error instanceof NotDrawn || error instanceof BoundaryError ? 'chatgpt' : 'contesora');

/** What went wrong, in the author's words, and whether anything is kept for next time. */
function runEnded(error, run) {
  if (run.controller.signal.aborted) return `Stopped. ${error.outlineKept ? 'The outline ChatGPT drew is kept for half an hour.' : 'Nothing was kept.'}`;
  return `${error.message}${error.outlineKept ? ' The outline ChatGPT drew is kept, so trying again asks for one picture, not two.' : ''}`;
}

router.post('/:id/inspiration/:pictureId/layers', async (req, res) => {
  const universe = await db.get(`SELECT id, title FROM stories WHERE id = ? AND type = 'universe'`, req.params.id);
  const picture = universe ? await inspirationPicture(universe.id, req.params.pictureId) : null;
  if (!picture) return res.status(404).json({ error: 'There is no such picture in this universe.' });
  const ready = await codexReady();
  const why = cannotDraw(ready);
  if (why) return res.status(409).json({ error: why });
  if (runs.has(picture.id)) return res.status(409).json({ error: 'This picture is already being given depth.' });
  const run = giveDepth({ universeId: universe.id, picture, ready });

  const streaming = /text\/event-stream/.test(req.get('accept') ?? '');
  const say = (event) => { if (streaming && !res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`); };
  if (streaming) {
    res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
  }
  run.listeners.add(say);
  say({ stage: 'asking', text: run.stage });
  const beat = setInterval(() => say({ stage: 'waiting', seconds: Math.round((Date.now() - run.started) / 1000) }), 5_000);
  // The page going away stops only the telling: the run carries on and keeps what it draws.
  res.on('close', () => { run.listeners.delete(say); clearInterval(beat); });
  try {
    const body = await run.done;
    if (!streaming) return res.json(body);
    say({ stage: 'answer', answer: body });
    return res.end();
  } catch (error) {
    if (res.destroyed || res.writableEnded) return undefined;
    const stopped = run.controller.signal.aborted;
    const ended = { error: runEnded(error, run), stopped, outlineKept: Boolean(error.outlineKept), said: stopped ? null : error.message, by: whoseFault(error) };
    if (!streaming) return res.status(stopped ? 409 : 502).json(ended);
    say({ stage: 'error', ...ended });
    return res.end();
  } finally {
    clearInterval(beat);
    run.listeners.delete(say);
  }
});

router.post('/:id/inspiration/:pictureId/layers/stop', (req, res) => {
  const run = runs.get(req.params.pictureId);
  if (!run || run.universeId !== req.params.id) return res.status(404).json({ error: 'Nothing is giving that picture depth now.' });
  run.controller.abort();
  return res.json({ stopping: true });
});

export default router;
