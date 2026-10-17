/**
 * The universe's new view (docs/story-shaping-plan.md, step 1): the tree the
 * left navigation shows, whatever the author has chosen in view, and the one
 * conversation that follows what is in view.
 *
 *   GET  /api/universe-view/:id/tree                 every story and every part of the universe, nested
 *   GET  /api/universe-view/:id/item/:kind/:itemId   one thing in view, as it is recorded
 *   POST /api/universe-view/:id/converse             talk about what is in view, pictures included
 *
 * The operator's instance and Desk only.
 */
import { Router } from 'express';
import db from '../db.js';
import { agentEnabled, agentLabel, runAgent } from '../canonAgent.js';
import { describeRecord } from '../recordContext.js';
import { MEDIA_ROUTE, readKept } from '../mediaStore.js';
import { buildViewPrompt, readViewAnswer } from '../universeViewAgent.js';
import { fairShare, nameMatch, recordsMentioning } from '../deskLookup.js';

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
};
/** A tie's entity type, as the tree's kind. */
const TIE_KIND = { character: 'character', faction: 'society', location: 'place', event: 'event', creature: 'creature', technology: 'technology' };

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
    SELECT id, title, type, adapted_from_id AS "adaptedFromId", parent_id AS "parentId", part_number AS "partNumber"
    FROM derivative_works WHERE project_id = ? ORDER BY created_at`, universeId);
  const roots = works.filter((w) => !w.parentId);
  const rootIds = new Set(roots.map((w) => w.id));
  return roots.filter((w) => !w.adaptedFromId || !rootIds.has(w.adaptedFromId)).map((w) => ({
    id: w.id,
    title: w.title,
    type: w.type,
    chapters: works.filter((p) => p.parentId === w.id)
      .sort((a, b) => (a.partNumber ?? 0) - (b.partNumber ?? 0))
      .map((p) => ({ id: p.id, title: p.title, number: p.partNumber })),
    tellings: roots.filter((t) => t.adaptedFromId === w.id).map((t) => ({ id: t.id, title: t.title, type: t.type })),
  }));
}

router.get('/:id/tree', async (req, res) => {
  const universe = await db.get('SELECT id, title FROM stories WHERE id = ? AND type = \'universe\'', req.params.id);
  if (!universe) return res.status(404).json({ error: 'There is no such universe.' });
  const u = universe.id;
  const [universes, stories, characters, places, events, societies, creatures, technologies, pictures] = await Promise.all([
    db.all('SELECT id, title FROM stories WHERE type = \'universe\' ORDER BY title'),
    storiesOf(u),
    db.all('SELECT id, name, role AS detail FROM characters WHERE project_id = ? ORDER BY name', u),
    db.all('SELECT id, name, replace(region_type, \'_\', \' \') AS detail, parent_id AS "parentId" FROM locations WHERE project_id = ? ORDER BY name', u),
    db.all('SELECT id, title AS name, date AS detail, parent_id AS "parentId" FROM timeline_events WHERE project_id = ? ORDER BY year NULLS LAST, title', u),
    db.all('SELECT id, name FROM factions WHERE project_id = ? ORDER BY name', u),
    db.all('SELECT id, name, category AS detail FROM bestiary WHERE project_id = ? ORDER BY name', u),
    db.all('SELECT id, name, classification AS detail FROM technologies WHERE project_id = ? ORDER BY name', u),
    db.all(`SELECT id, title, caption, kind, subject_type AS "subjectType", subject_id AS "subjectId" FROM media_assets
      WHERE project_id = ? AND kind <> 'panel' ORDER BY created_at DESC`, u),
  ]);
  for (const p of pictures) p.name = await pictureName(p);
  const slim = ({ id, name }) => ({ id, name });
  const maps = pictures.filter((p) => p.kind === 'map').map(slim);
  const others = pictures.filter((p) => p.kind !== 'map').map(slim);
  return res.json({
    universe,
    universes,
    stories,
    groups: [
      { kind: 'character', label: 'Characters', items: characters },
      { kind: 'place', label: 'Places', items: nest(places), count: places.length },
      { kind: 'map', label: 'Maps', items: maps },
      { kind: 'event', label: 'Timeline', items: nest(events), count: events.length },
      { kind: 'society', label: 'Societies', items: societies },
      { kind: 'creature', label: 'Creatures', items: creatures },
      { kind: 'technology', label: 'Technologies', items: technologies },
      { kind: 'picture', label: 'Pictures', items: others },
    ].map((g) => ({ ...g, count: g.count ?? g.items.length })),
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

/** A stored kind ("asteroid_cluster") as words ("asteroid cluster"). */
const words = (value) => (value == null || value === '' ? null : String(value).replace(/_/g, ' '));

/** One thing in view, as it is recorded: what is written, its pictures, ties, where it turns up. */
export async function viewItem(universeId, kind, itemId) {
  if (RECORDS[kind]) {
    const spec = RECORDS[kind];
    const row = await db.get(`SELECT id, ${spec.name} AS name${spec.extra ? `, ${spec.extra} AS detail` : ''} FROM ${spec.table} WHERE id = ? AND project_id = ?`, itemId, universeId);
    if (!row) return null;
    const record = await describeRecord(kind, itemId);
    const names = [row.name, kind === 'character' ? await firstNameOf(universeId, row.name) : null];
    const item = {
      kind, id: row.id, name: row.name, detail: words(row.detail),
      written: (record?.fields ?? []).map((f) => (f.label === 'Kind' ? { ...f, value: words(f.value) } : f)),
      pictures: await picturesOf(universeId, spec.pictures, row.id),
      ties: await tiesOf(row.id),
      mentionedIn: await mentionedIn(universeId, names),
    };
    if (kind === 'place') {
      item.parent = await db.get('SELECT p.id, p.name FROM locations l JOIN locations p ON p.id = l.parent_id WHERE l.id = ?', row.id) ?? null;
      item.inside = await db.all('SELECT id, name, region_type AS detail FROM locations WHERE parent_id = ? ORDER BY name', row.id);
      item.events = await db.all('SELECT id, title AS name, date AS detail FROM timeline_events WHERE location_id = ? ORDER BY year NULLS LAST, title', row.id);
    }
    if (kind === 'event') {
      item.parent = await db.get('SELECT p.id, p.title AS name FROM timeline_events e JOIN timeline_events p ON p.id = e.parent_id WHERE e.id = ?', row.id) ?? null;
      item.inside = await db.all('SELECT id, title AS name, date AS detail FROM timeline_events WHERE parent_id = ? ORDER BY year NULLS LAST, title', row.id);
      item.place = await db.get('SELECT l.id, l.name FROM timeline_events e JOIN locations l ON l.id = e.location_id WHERE e.id = ?', row.id) ?? null;
    }
    if (kind === 'character') {
      item.events = await db.all(`SELECT id, title AS name, date AS detail FROM timeline_events
        WHERE project_id = ? AND (characters::text ILIKE ? OR characters::text ILIKE ?) ORDER BY year NULLS LAST, title`,
      universeId, `%${row.id}%`, `%${row.name}%`);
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
    return {
      kind: row.kind === 'map' ? 'map' : 'picture', id: row.id, name: await pictureName(row),
      picture: { url: row.url, width: row.width, height: row.height }, caption: row.caption || '',
      subject: subject ? { kind: subjectKind, id: subject.id, name: subject.name } : null,
    };
  }
  if (kind === 'story') {
    const w = await db.get(`SELECT id, title, type, description, metadata FROM derivative_works WHERE id = ? AND project_id = ? AND parent_id IS NULL`, itemId, universeId);
    if (!w) return null;
    const shape = (parseJson(w.metadata, {}) ?? {}).shape ?? {};
    const story = (await storiesOf(universeId)).find((s) => s.id === w.id);
    const chapters = await db.all(`SELECT id, part_number AS number, title, description, length(content)::int AS "proseLength"
      FROM derivative_works WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at`, w.id);
    return {
      kind, id: w.id, name: w.title, detail: w.type,
      seed: shape.seed ?? '', premise: shape.premise || w.description || '',
      decisions: Array.isArray(shape.decisions) ? shape.decisions : [],
      openQuestions: Array.isArray(shape.openQuestions) ? shape.openQuestions : [],
      startedFrom: Array.isArray(shape.startedFrom) ? shape.startedFrom.filter((s) => s.id) : [],
      chapters, tellings: story?.tellings ?? [],
    };
  }
  if (kind === 'chapter') {
    const p = await db.get(`SELECT p.id, p.title, p.description, p.content, p.part_number AS number, p.parent_id AS "storyId",
        w.title AS "storyTitle", a.act_number AS "actNumber", a.title AS "actTitle"
      FROM derivative_works p JOIN derivative_works w ON w.id = p.parent_id LEFT JOIN arc_acts a ON a.id = p.act_id
      WHERE p.id = ? AND p.project_id = ?`, itemId, universeId);
    if (!p) return null;
    const siblings = await db.all('SELECT id, title FROM derivative_works WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at', p.storyId);
    const at = siblings.findIndex((s) => s.id === p.id);
    return {
      kind, id: p.id, name: p.title, detail: p.number ? `Chapter ${p.number}` : null,
      summary: p.description || '', prose: p.content || '',
      story: { id: p.storyId, name: p.storyTitle },
      act: p.actNumber ? `Act ${p.actNumber}${p.actTitle ? `, ${p.actTitle}` : ''}` : null,
      previous: siblings[at - 1] ?? null, next: siblings[at + 1] ?? null,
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
    const urls = item?.picture ? [item.picture.url] : (item?.pictures ?? []).slice(0, 2).map((p) => p.url);
    const pictures = [];
    for (const url of urls) {
      const got = await pictureBytes(url);
      if (got) pictures.push(got);
    }
    const index = await indexWithIds(universe.id);
    // What else the universe says about it: the subject a picture shows, and the
    // records that mention it, so an answer can draw on more than the one record.
    const subject = item?.subject ? await describeRecord(item.subject.kind, item.subject.id) : null;
    const named = item?.subject?.name ?? (['picture', 'map', 'chapter', 'story'].includes(item?.kind) ? null : item?.name);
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
    const known = new Map(index.flatMap(({ kind, rows }) => rows.map((r) => [`${kind}:${r.id}`, r.name])));
    const answer = readViewAnswer(raw, known);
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

export default router;
