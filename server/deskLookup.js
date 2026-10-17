import { Router } from 'express';
import db from './db.js';
import { SPECS, canonIndex, clip, describeRecord } from './recordContext.js';

/**
 * Reading the universe, for the author's agent (docs/desk-first-version-plan.md,
 * step 3.2), in the desk profile only: /api/desk/lookup. Every answer is read
 * only, and carries `text`, written for an agent to read; server/mcpUniverse.js
 * hands these to the agent as MCP tools.
 */
const KINDS = Object.keys(SPECS);
const PROSE_LIMIT = 150_000;

/** The universe named, by id or by title, or null. */
async function universeOf(named) {
  if (!named) return null;
  return db.get(
    "SELECT id, title FROM stories WHERE type = 'universe' AND (id = ? OR lower(title) = lower(?)) ORDER BY updated_at DESC LIMIT 1",
    String(named), String(named),
  );
}

const like = (term) => `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** A few words either side of where a term was found. */
function snippet(body, terms) {
  // Empty list and object fields ([] and {}) are nothing to show.
  const text = String(body ?? '').replace(/(^|\s)(\[\]|\{\}|null)(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();
  const at = Math.min(...terms.map((t) => lower.indexOf(t.toLowerCase())).filter((i) => i >= 0));
  if (!Number.isFinite(at)) return clip(text, 160);
  const start = Math.max(0, at - 70);
  return `${start > 0 ? '…' : ''}${clip(text.slice(start), 200)}`;
}

/** The kinds of record that hold canon, as against stories and arcs: what happened and who did it first. */
const CANON_KINDS = ['event', 'society', 'place', 'technology', 'creature', 'character'];

/**
 * How a name is found in what is written: as a whole word ("Bo" in "Bo's
 * lamp", never in "boat"), and with its capital when it is one word, so that
 * a name like Will is not found in "will". So a name of two or three letters
 * can be looked for as safely as a long one. In Postgres, \m and \M are where
 * a word starts and ends; `at` finds the same place in JavaScript.
 */
export function nameMatch(name) {
  const text = String(name ?? '').trim();
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const oneWord = !/\s/.test(text);
  const starts = /^[\p{L}\p{N}_]/u.test(text);
  const ends = /[\p{L}\p{N}_]$/u.test(text);
  const found = new RegExp(`${starts ? '(?<![\\p{L}\\p{N}_])' : ''}${escaped}${ends ? '(?![\\p{L}\\p{N}_])' : ''}`, oneWord ? 'u' : 'iu');
  return {
    op: oneWord ? '~' : '~*',
    pattern: `${starts ? '\\m' : ''}${escaped}${ends ? '\\M' : ''}`,
    at: (body) => found.exec(body)?.index ?? -1,
  };
}

/**
 * The records in a universe that mention a name, each with the passage around
 * the mention: what an agent needs to know what else is said about something
 * (the event that mentions a place, the group that disputes who did it).
 */
export async function recordsMentioning(universeId, phrase, { exclude = null, limit = 24, around = 220 } = {}) {
  const name = String(phrase ?? '').trim();
  if (name.length < 2) return [];
  const match = nameMatch(name);
  const found = [];
  for (const kind of CANON_KINDS) {
    const spec = SPECS[kind];
    const columns = spec.fields.map(([column]) => column);
    const body = `concat_ws(' ', ${columns.map((c) => `${c}::text`).join(', ')})`;
    // The records that name it soonest first: "Lyra's older brother" is about her; a passing mention is not.
    const rows = await db.all(`
      SELECT id, ${spec.name} AS name, ${body} AS body
      FROM ${spec.table}
      WHERE project_id = ? AND id <> ? AND (${columns.map((c) => `${c}::text ${match.op} ?`).join(' OR ')})
      ORDER BY ${match.op === '~' ? `strpos(${body}, ?)` : `strpos(lower(${body}), lower(?))`}, ${spec.name}
      LIMIT 8
    `, universeId, exclude ?? '', ...columns.map(() => match.pattern), name);
    for (const row of rows) {
      const text = String(row.body ?? '').replace(/\s+/g, ' ');
      const at = Math.max(0, match.at(text));
      const start = Math.max(0, at - Math.round(around / 3));
      found.push({ kind, id: row.id, name: row.name, excerpt: `${start > 0 ? '…' : ''}${clip(text.slice(start), around)}` });
    }
  }
  return fairShare(found, limit);
}

/** At most `limit` of them, taking each kind in turn, so that no kind crowds out the rest. */
export function fairShare(found, limit) {
  const byKind = new Map();
  for (const m of found) byKind.set(m.kind, [...(byKind.get(m.kind) ?? []), m]);
  const lists = [...byKind.values()];
  const out = [];
  for (let i = 0; out.length < limit && lists.some((list) => i < list.length); i += 1) {
    for (const list of lists) if (i < list.length && out.length < limit) out.push(list[i]);
  }
  return out;
}

export function deskLookupRouter() {
  const router = Router();

  router.get('/universes', async (_req, res) => {
    const rows = await db.all(`
      SELECT s.id, s.title,
        (SELECT count(*)::int FROM characters c WHERE c.project_id = s.id) AS characters,
        (SELECT count(*)::int FROM locations l WHERE l.project_id = s.id) AS places,
        (SELECT count(*)::int FROM derivative_works w WHERE w.project_id = s.id AND w.parent_id IS NULL) AS works
      FROM stories s WHERE s.type = 'universe' ORDER BY s.updated_at DESC
    `);
    const text = rows.length
      ? rows.map((u) => `- ${u.title} (id ${u.id}): ${u.characters} characters, ${u.places} places, ${u.works} works`).join('\n')
      : 'There are no universes yet.';
    res.json({ universes: rows, text });
  });

  router.get('/search', async (req, res) => {
    const terms = String(req.query.q ?? '').split(/\s+/).map((t) => t.replace(/['’]s$/i, '')).filter((t) => t.length > 1).slice(0, 8);
    if (!terms.length) return res.status(400).json({ error: 'Say what to search for.', text: 'Say what to search for.' });
    const universe = req.query.universe ? await universeOf(req.query.universe) : null;
    if (req.query.universe && !universe) return res.status(404).json({ error: 'No such universe.', text: `There is no universe called "${req.query.universe}".` });
    const kinds = req.query.kind && KINDS.includes(req.query.kind) ? [req.query.kind] : KINDS;
    const found = [];
    for (const kind of kinds) {
      const spec = SPECS[kind];
      const columns = [spec.name, ...spec.fields.map(([column]) => column), ...(kind === 'work' ? ['content'] : [])];
      const params = [];
      const everyTerm = terms.map((term) => {
        const any = columns.map((column) => { params.push(like(term)); return `t.${column}::text ILIKE ?`; });
        return `(${any.join(' OR ')})`;
      });
      if (universe) params.push(universe.id);
      const rows = await db.all(`
        SELECT t.id, t.project_id AS "universeId", s.title AS "universeTitle", t.${spec.name} AS name,
               concat_ws(' ', ${columns.map((c) => `t.${c}::text`).join(', ')}) AS body
        FROM ${spec.table} t JOIN stories s ON s.id = t.project_id
        WHERE ${everyTerm.join(' AND ')} ${universe ? 'AND t.project_id = ?' : ''}
        LIMIT 12
      `, ...params);
      for (const row of rows) found.push({ kind, id: row.id, universeId: row.universeId, universeTitle: row.universeTitle, name: row.name, snippet: snippet(row.body, terms) });
    }
    const text = found.length
      ? found.map((r) => `- ${r.kind} "${r.name}" (id ${r.id}) in ${r.universeTitle}: ${r.snippet}`).join('\n')
      : `Nothing recorded matches "${terms.join(' ')}"${universe ? ` in ${universe.title}` : ''}.`;
    return res.json({ results: found, text });
  });

  router.get('/record/:kind/:id', async (req, res) => {
    const record = await describeRecord(req.params.kind, req.params.id);
    if (!record) return res.status(404).json({ error: 'No such record.', text: `There is no ${req.params.kind} with id ${req.params.id}.` });
    const lines = [`${record.word[0].toUpperCase()}${record.word.slice(1)}: ${record.name}`];
    for (const field of record.fields) lines.push(`${field.label}: ${field.value}`);
    if (record.ties?.length) {
      lines.push('Ties:');
      for (const tie of record.ties) lines.push(`- ${tie.source} ${tie.type} ${tie.target}${tie.notes ? ` (${tie.notes})` : ''}`);
    }
    return res.json({ record, text: lines.join('\n') });
  });

  router.get('/index/:universe', async (req, res) => {
    const universe = await universeOf(req.params.universe);
    if (!universe) return res.status(404).json({ error: 'No such universe.', text: `There is no universe called "${req.params.universe}".` });
    const index = await canonIndex(universe.id);
    return res.json({ text: [`Everything recorded in ${universe.title}:`, ...index.lines].join('\n') });
  });

  router.get('/work/:id', async (req, res) => {
    const work = await db.get('SELECT id, title, type, content, parent_id AS "parentId" FROM derivative_works WHERE id = ?', req.params.id);
    if (!work) return res.status(404).json({ error: 'No such work.', text: `There is no work with id ${req.params.id}.` });
    const parts = await db.all(`
      SELECT id, part_number AS number, title, content FROM derivative_works
      WHERE parent_id = ? AND part_number IS NOT NULL ORDER BY part_number
    `, work.id);
    const wanted = req.query.part ? parts.filter((p) => String(p.number) === String(req.query.part)) : parts;
    if (req.query.part && !wanted.length) return res.status(404).json({ error: 'No such part.', text: `"${work.title}" has no part ${req.query.part}.` });
    const pieces = [`${work.title} (${work.type})`];
    if (!req.query.part && String(work.content ?? '').trim()) pieces.push(work.content.trim());
    for (const part of wanted) pieces.push(`\n## ${part.number}. ${part.title}\n\n${String(part.content ?? '').trim() || '(no prose yet)'}`);
    let text = pieces.join('\n\n');
    if (text.length > PROSE_LIMIT) {
      text = `${text.slice(0, PROSE_LIMIT)}\n\n[The rest is cut: ask for one part at a time with its number.]`;
    }
    return res.json({ parts: parts.map((p) => ({ id: p.id, number: p.number, title: p.title })), text });
  });

  return router;
}
