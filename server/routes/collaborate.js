import { Router } from 'express';
import db from '../db.js';
import { CANON_REQUEST, agentEnabled, extractJson, runAgent } from '../canonAgent.js';
import { relayed } from '../conversationRelay.js';
import { PLACE_CANON_REQUEST, PLACE_FIELD_NOTES } from '../placeCanonAgent.js';
import { EVENT_CANON_REQUEST, EVENT_FIELD_NOTES } from '../eventAgent.js';
import { SOCIETY_CANON_REQUEST, SOCIETY_FIELD_NOTES } from '../societyAgent.js';
import { CREATURE_CANON_REQUEST, CREATURE_FIELD_NOTES } from '../creatureAgent.js';
import { TECHNOLOGY_CANON_REQUEST, TECHNOLOGY_FIELD_NOTES } from '../technologyAgent.js';
import { ARC_CANON_REQUEST } from '../arcAgent.js';
import { WORK_CANON_REQUEST } from '../workAgent.js';
import { fileRequest } from './generatedDrafts.js';
import { canonIndex, describeRecord } from '../recordContext.js';
import {
  TIED_KINDS, buildChangePlanPrompt, buildConversationPrompt, buildNewRecordsPrompt, checkChangePlan, checkNewRecords,
} from '../conversationAgent.js';
import { readEdge } from '../tieWords.js';
import { randomUUID } from 'node:crypto';

/**
 * A question about a record, answered in words. Nothing is filed and nothing
 * changes: the answer comes back in the same request, because a conversation
 * that has to be polled for is not one.
 */
const router = Router();

async function directionOf(projectId) {
  const universe = await db.get('SELECT persistent_goal AS goal, guardrails FROM stories WHERE id = ?', projectId);
  let guardrails = [];
  try {
    const parsed = typeof universe?.guardrails === 'string' ? JSON.parse(universe.guardrails) : universe?.guardrails;
    guardrails = Array.isArray(parsed) ? parsed : [];
  } catch { guardrails = []; }
  return { goal: universe?.goal ?? '', guardrails };
}

const turnsOf = (thread) => (Array.isArray(thread) ? thread.filter((t) => t && typeof t.text === 'string') : []);

const NOBODY_TO_ASK = () => 'The agent is turned off, so there is nobody to ask.';

router.post('/ask', relayed('ask', async (req, res) => {
  const { kind, id, fields = [], thread = [], question } = req.body ?? {};
  if (typeof question !== 'string' || !question.trim()) {
    return res.status(400).json({ error: 'Ask something first.' });
  }
  const record = await describeRecord(kind, id);
  if (!record) return res.status(404).json({ error: 'There is no such record to talk about.' });
  if (!agentEnabled()) {
    return res.status(503).json({ error: NOBODY_TO_ASK() });
  }

  const universe = await db.get(
    'SELECT persistent_goal AS goal, guardrails FROM stories WHERE id = ?', record.projectId,
  );
  let guardrails = [];
  try {
    const parsed = typeof universe?.guardrails === 'string' ? JSON.parse(universe.guardrails) : universe?.guardrails;
    guardrails = Array.isArray(parsed) ? parsed : [];
  } catch { guardrails = []; }

  const prompt = buildConversationPrompt({
    record,
    index: await canonIndex(record.projectId),
    direction: { goal: universe?.goal ?? '', guardrails },
    focus: Array.isArray(fields) ? fields : [],
    thread: Array.isArray(thread) ? thread.filter((t) => t && typeof t.text === 'string') : [],
    question,
  });

  try {
    const answer = String(await runAgent(prompt)).trim();
    if (!answer) throw new Error('the agent said nothing');
    return res.json({ answer });
  } catch (error) {
    console.warn(`collaborate ask: ${error.message}`);
    return res.status(502).json({ error: error.message });
  }
}));

const BASE_KINDS = ['character', 'place', 'event', 'society', 'creature', 'technology', 'arc', 'work'];

/**
 * Records to make, proposed from a conversation. Nothing is made: the author
 * chooses which, and each is made the way its own surface makes one.
 */
router.post('/propose-records', relayed('propose-records', async (req, res) => {
  const { kind, id, thread = [], request: now = '' } = req.body ?? {};
  const record = await describeRecord(kind, id);
  if (!record) return res.status(404).json({ error: 'There is no such record to talk about.' });
  if (!agentEnabled()) return res.status(503).json({ error: NOBODY_TO_ASK() });

  // An act only belongs to an arc, and a part to a work: they are offered
  // when the conversation is about one.
  const kinds = [...BASE_KINDS,
    ...(kind === 'arc' || kind === 'act' ? ['act'] : []),
    ...(kind === 'work' ? ['part'] : [])];
  const index = await canonIndex(record.projectId);
  const prompt = buildNewRecordsPrompt({
    record, index, direction: await directionOf(record.projectId),
    thread: turnsOf(thread), request: typeof now === 'string' ? now : '', kinds,
  });

  let proposed;
  try {
    proposed = extractJson(await runAgent(prompt));
  } catch (error) {
    console.warn(`collaborate propose-records: ${error.message}`);
    return res.status(502).json({ error: error.message });
  }
  const existing = [...index.names.values()].map((n) => String(n).toLowerCase());
  const kept = checkNewRecords(proposed, { kinds, existing });
  // What it named but will not be offered, and why, so an empty offer is not
  // a mystery: most often a person or place that is already recorded.
  const offered = new Set(kept.map((k) => k.name.toLowerCase()));
  const dropped = (Array.isArray(proposed?.records) ? proposed.records : [])
    .map((x) => ({ name: said(x?.name), kind: said(x?.kind).toLowerCase() }))
    .filter((x) => x.name && !offered.has(x.name.toLowerCase()))
    .map((x) => ({
      name: x.name,
      why: existing.includes(x.name.toLowerCase()) ? 'already recorded' : !kinds.includes(x.kind) ? 'not a kind made here' : 'not offered',
    }))
    .slice(0, 8);

  // Where each goes. A place or an event can sit inside one that exists; an
  // act goes in the arc being talked about, and a part in the work.
  const arcId = kind === 'arc' ? id
    : kind === 'act' ? (await db.get('SELECT arc_id AS "arcId" FROM arc_acts WHERE id = ?', id))?.arcId ?? null
      : null;
  const arcName = arcId ? (await db.get('SELECT title FROM story_arcs WHERE id = ?', arcId))?.title ?? null : null;
  const records = [];
  for (const r of kept) {
    let parent = null;
    if (r.inside && (r.kind === 'place' || r.kind === 'event')) {
      parent = r.kind === 'place'
        ? await db.get('SELECT id, name FROM locations WHERE project_id = ? AND lower(name) = lower(?)', record.projectId, r.inside)
        : await db.get('SELECT id, title AS name FROM timeline_events WHERE project_id = ? AND lower(title) = lower(?)', record.projectId, r.inside);
    }
    if (r.kind === 'act') parent = arcId ? { id: arcId, name: arcName } : null;
    if (r.kind === 'part') parent = { id, name: record.name };
    // Each tie's other end: a person or group that exists, or another record
    // proposed here, made in the same go. Anything else is dropped rather than
    // tied to nothing.
    const ties = [];
    for (const t of r.ties ?? []) {
      const person = await db.get('SELECT id, name FROM characters WHERE project_id = ? AND lower(name) = lower(?)', record.projectId, t.to);
      const group = person ? null : await db.get('SELECT id, name FROM factions WHERE project_id = ? AND lower(name) = lower(?)', record.projectId, t.to);
      const sibling = kept.find((o) => o !== r && TIED_KINDS.has(o.kind) && o.name.toLowerCase() === t.to.toLowerCase());
      const found = person ? { id: person.id, name: person.name, type: 'character' }
        : group ? { id: group.id, name: group.name, type: 'faction' }
          : sibling ? { id: null, name: sibling.name, type: sibling.kind === 'society' ? 'faction' : 'character' } : null;
      if (found) ties.push({ kind: t.kind, reads: readEdge(t.kind, true), toId: found.id, toName: found.name, toType: found.type, note: t.note });
    }
    records.push({
      kind: r.kind, name: r.name, brief: r.brief, parentId: parent?.id ?? null, parentName: parent?.name ?? null, ties,
    });
  }
  return res.json({ projectId: record.projectId, records, dropped });
}));

/**
 * Newly made records, written: the usual request for each field, carrying
 * what the record is meant to be and the conversation it came from. The
 * answers arrive as proposals on each record, to put in force or refuse.
 */
const WRITE = {
  character: {
    type: CANON_REQUEST, table: 'characters', key: 'characterId',
    // All of them, as the cast's own New asks when a character is described.
    fields: ['background', 'description', 'appearance', 'motivation', 'tendencies',
      'traits', 'coreSkills', 'specialAbilities', 'notableMoments'],
  },
  place: { type: PLACE_CANON_REQUEST, table: 'locations', key: 'locationId', fields: Object.keys(PLACE_FIELD_NOTES) },
  event: { type: EVENT_CANON_REQUEST, table: 'timeline_events', key: 'eventId', fields: Object.keys(EVENT_FIELD_NOTES) },
  society: { type: SOCIETY_CANON_REQUEST, table: 'factions', key: 'factionId', fields: Object.keys(SOCIETY_FIELD_NOTES) },
  creature: { type: CREATURE_CANON_REQUEST, table: 'bestiary', key: 'creatureId', fields: Object.keys(CREATURE_FIELD_NOTES) },
  technology: {
    type: TECHNOLOGY_CANON_REQUEST, table: 'technologies', key: 'technologyId', fields: Object.keys(TECHNOLOGY_FIELD_NOTES),
  },
  arc: { type: ARC_CANON_REQUEST, table: 'story_arcs', key: 'arcId', fields: ['description', 'throughline', 'outOfScope'] },
  work: { type: WORK_CANON_REQUEST, table: 'derivative_works', key: 'workId', fields: ['description'] },
  part: { type: WORK_CANON_REQUEST, table: 'derivative_works', key: 'workId', fields: ['description'] },
  act: { type: ARC_CANON_REQUEST, fields: ['summary', 'beats'] },
};

router.post('/write', async (req, res) => {
  const { records = [], thread = [] } = req.body ?? {};
  const talk = turnsOf(thread).slice(-10)
    .map((t) => `${t.role === 'agent' ? 'You' : 'Author'}: ${t.text}`).join('\n');
  let filed = 0;
  const missing = [];
  for (const r of (Array.isArray(records) ? records : []).slice(0, 12)) {
    const plan = WRITE[r?.kind];
    if (!plan || typeof r.id !== 'string') continue;
    const row = r.kind === 'act'
      ? await db.get('SELECT arc.project_id AS "projectId", a.arc_id AS "arcId" FROM arc_acts a JOIN story_arcs arc ON arc.id = a.arc_id WHERE a.id = ?', r.id)
      : await db.get(`SELECT project_id AS "projectId" FROM ${plan.table} WHERE id = ?`, r.id);
    if (!row) { missing.push(r.id); continue; }
    const brief = [
      said(r.brief),
      talk && `It comes from a conversation with the author:\n${talk}`,
    ].filter(Boolean).join('\n\n').slice(0, 6000);
    const record = r.kind === 'act' ? { arcId: row.arcId, actId: r.id } : { [plan.key]: r.id };
    // One request per field, as each surface asks: several fields in one
    // answer come back as one.
    for (const field of plan.fields) {
      if (await fileRequest({ projectId: row.projectId, artifactType: plan.type, payload: { ...record, fields: [field], brief }, filedBy: req.account?.id ?? null })) filed += 1;
    }
  }
  // Their ties, once every record in the batch exists: a tie to another new
  // record is found by the name it was proposed under.
  const madeByName = new Map((Array.isArray(records) ? records : [])
    .filter((r) => TIED_KINDS.has(r?.kind) && typeof r.id === 'string' && typeof r.name === 'string')
    .map((r) => [r.name.toLowerCase(), { id: r.id, type: r.kind === 'society' ? 'faction' : 'character' }]));
  let tied = 0;
  for (const r of (Array.isArray(records) ? records : []).slice(0, 12)) {
    if (!TIED_KINDS.has(r?.kind) || typeof r.id !== 'string' || !Array.isArray(r.ties)) continue;
    const self = await db.get(`SELECT project_id AS "projectId" FROM ${r.kind === 'society' ? 'factions' : 'characters'} WHERE id = ?`, r.id);
    if (!self) continue;
    for (const t of r.ties.slice(0, 5)) {
      // A tie reaches only a person or group in the same universe: an id from anywhere else is dropped.
      const named = t.toId ? await db.get(
        `SELECT id FROM ${t.toType === 'faction' ? 'factions' : 'characters'} WHERE id = ? AND project_id = ?`, t.toId, self.projectId,
      ) : null;
      const other = t.toId ? (named ? { id: t.toId, type: t.toType === 'faction' ? 'faction' : 'character' } : null)
        : madeByName.get(String(t.toName ?? '').toLowerCase());
      if (!other || other.id === r.id || typeof t.kind !== 'string') continue;
      const now = new Date().toISOString();
      await db.run(`
        INSERT INTO canon_relationships (id, project_id, source_entity_id, source_entity_type, target_entity_id,
          target_entity_type, relationship_type, confidence, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'canon', ?, ?, ?)
      `, `rel-${randomUUID().slice(0, 8)}`, self.projectId, r.id, r.kind === 'society' ? 'faction' : 'character',
      other.id, other.type, t.kind, said(t.note), now, now);
      tied += 1;
    }
  }
  return res.json({ filed, tied, missing });
});

/**
 * The changes a conversation about a work (or an arc) settled on, planned
 * across it and its parts (or acts) and filed as one request per field, each
 * carrying its own instruction and the conversation. Revising a written
 * part's prose is asked for as a revision, which the work agent allows.
 */
router.post('/propose-changes', relayed('propose-changes', async (req, res) => {
  const { kind, id, thread = [], request: now = '' } = req.body ?? {};
  if (kind !== 'work' && kind !== 'arc') return res.status(400).json({ error: 'Changes are planned for a work or an arc.' });
  const record = await describeRecord(kind, id);
  if (!record) return res.status(404).json({ error: 'There is no such record to talk about.' });
  if (!agentEnabled()) return res.status(503).json({ error: NOBODY_TO_ASK() });

  const parts = kind === 'work'
    ? await db.all(`
        SELECT id, part_number AS number, title, description AS summary,
               CASE WHEN coalesce(trim(content), '') = '' THEN 0
                    ELSE array_length(regexp_split_to_array(trim(content), '\\s+'), 1) END AS words
        FROM derivative_works WHERE parent_id = ? AND part_number IS NOT NULL ORDER BY part_number
      `, id)
    : await db.all('SELECT id, act_number AS number, title, summary FROM arc_acts WHERE arc_id = ? ORDER BY act_number', id);
  const turns = turnsOf(thread);
  // A part -- or a work with prose of its own -- can have that prose revised too.
  const own = kind === 'work'
    ? await db.get("SELECT parent_id AS \"parentId\", coalesce(trim(content), '') <> '' AS prose FROM derivative_works WHERE id = ?", id)
    : null;
  const selfFields = kind === 'work' && (own?.parentId || own?.prose)
    ? { description: own?.parentId ? 'what happens in it' : 'what the work is, in brief', content: 'its prose' }
    : undefined;

  let plan;
  try {
    const raw = await runAgent(buildChangePlanPrompt({
      kind, record, parts: parts.map((p) => ({ ...p, words: Number(p.words) || 0 })), thread: turns,
      request: typeof now === 'string' ? now : '', selfFields,
    }));
    plan = checkChangePlan(extractJson(raw), { kind, numbers: parts.map((p) => p.number), selfFields });
  } catch (error) {
    console.warn(`collaborate propose-changes: ${error.message}`);
    return res.status(502).json({ error: error.message });
  }

  const talk = turns.slice(-10).map((t) => `${t.role === 'agent' ? 'You' : 'Author'}: ${t.text}`).join('\n');
  const asked = [];
  for (const change of plan) {
    const target = change.number === 0 ? { id, title: record.name } : parts.find((p) => p.number === change.number);
    const brief = [
      change.instruction,
      talk && `This comes from a conversation with the author about "${record.name}":\n${talk}`,
    ].filter(Boolean).join('\n\n').slice(0, 8000);
    const filed = [];
    const requests = [];
    for (const field of change.fields) {
      const payload = kind === 'work'
        ? { workId: target.id, fields: [field], brief, ...(field === 'content' ? { revise: true } : {}) }
        : { arcId: id, ...(change.number === 0 ? {} : { actId: target.id }), fields: [field], brief };
      const created = await fileRequest({
        projectId: record.projectId, artifactType: kind === 'work' ? WORK_CANON_REQUEST : ARC_CANON_REQUEST, payload, filedBy: req.account?.id ?? null,
      });
      if (created) {
        filed.push(field);
        requests.push(created.id);
      }
    }
    // The request ids travel back so the panel can say when each is written,
    // and send the author to it: the new prose appears on the chapter itself.
    if (filed.length) asked.push({ id: target.id, number: change.number, title: target.title, fields: filed, instruction: change.instruction, requests });
  }
  return res.json({ projectId: record.projectId, asked });
}));

function said(v) { return String(v ?? '').replace(/\s+/g, ' ').trim(); }

export default router;
