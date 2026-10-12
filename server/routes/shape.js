/**
 * Shape: a story from the top down, with the author's agent
 * (docs/story-shaping-intent.md). A trial: the operator's instance and Desk
 * only, beside today's pages, which it does not change.
 *
 *   GET  /api/shape/universe/:id   where the author is: universes, stories and their tellings, ideas, dimensions
 *   GET  /api/shape/story/:id      one story's shape: seed, premise, themes, arcs and acts, outline, tellings, maps
 *   POST /api/shape/converse       talk about the story, or the part of it in focus; may come back with options
 *   POST /api/shape/take           save an option where it belongs
 *   POST /api/shape/undo           put back what the last take replaced
 *
 * Seed, premise and themes have no records of their own yet; until they do
 * they are kept in the story's metadata (`metadata.shape`), as is the list of
 * what each take replaced, so every take can be undone.
 */
import { Router } from 'express';
import db from '../db.js';
import { agentEnabled, runAgent } from '../canonAgent.js';
import { canonIndex } from '../recordContext.js';
import { buildShapePrompt, readShapeAnswer } from '../shapeAgent.js';

const router = Router();
const UNDO_KEPT = 20;

const parseJson = (value, fallback) => {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return fallback; }
};
const listOf = (value) => { const v = parseJson(value, []); return Array.isArray(v) ? v.map(String) : []; };
const now = () => new Date().toISOString();

/** The story a work belongs to: a part's work, an adaptation's original. */
async function storyRootOf(workId) {
  let work = await db.get('SELECT id, parent_id AS "parentId", adapted_from_id AS "adaptedFromId" FROM derivative_works WHERE id = ?', workId);
  if (work?.parentId) work = await db.get('SELECT id, parent_id AS "parentId", adapted_from_id AS "adaptedFromId" FROM derivative_works WHERE id = ?', work.parentId);
  for (let hops = 0; work?.adaptedFromId && hops < 5; hops += 1) {
    const original = await db.get('SELECT id, parent_id AS "parentId", adapted_from_id AS "adaptedFromId" FROM derivative_works WHERE id = ?', work.adaptedFromId);
    if (!original) break;
    work = original;
  }
  return work?.id ?? null;
}

/** One story's shape, everything the overview and the agent read. */
export async function loadStory(workId, { withProse = false } = {}) {
  const rootId = await storyRootOf(workId);
  if (!rootId) return null;
  const root = await db.get(`
    SELECT id, project_id AS "projectId", title, type, description, metadata, arc_id AS "arcId"
    FROM derivative_works WHERE id = ?`, rootId);
  const tellings = [
    { id: root.id, title: root.title, type: root.type },
    ...(await db.all(`SELECT id, title, type, arc_id AS "arcId" FROM derivative_works
      WHERE adapted_from_id = ? AND parent_id IS NULL ORDER BY created_at`, root.id)),
  ];
  const arcIds = [...new Set([root.arcId, ...tellings.map((t) => t.arcId)].filter(Boolean))];
  const arcs = arcIds.length ? await db.all(`
    SELECT id, title, description, throughline FROM story_arcs
    WHERE id = ANY(?::text[]) AND project_id = ? ORDER BY arc_number, created_at`, arcIds, root.projectId) : [];
  const acts = arcIds.length ? await db.all(`
    SELECT id, arc_id AS "arcId", act_number AS "actNumber", title, summary, beats FROM arc_acts
    WHERE arc_id = ANY(?::text[]) ORDER BY act_number, created_at`, arcIds) : [];
  const actLabel = new Map(acts.map((a) => [a.id, `act ${a.actNumber}${a.title ? `, ${a.title}` : ''}`]));
  const parts = await db.all(`
    SELECT id, part_number AS "partNumber", title, description, act_id AS "actId", content
    FROM derivative_works WHERE parent_id = ? ORDER BY part_number, created_at`, root.id);
  const maps = await db.all(`
    SELECT id, title, url FROM media_assets
    WHERE kind = 'map' AND work_id = ANY(?::text[]) ORDER BY created_at`, tellings.map((t) => t.id)).catch(() => []);
  const metadata = parseJson(root.metadata, {}) ?? {};
  const shape = metadata.shape ?? {};
  return {
    id: root.id,
    projectId: root.projectId,
    title: root.title,
    type: root.type,
    description: root.description,
    shape: { seed: shape.seed ?? '', premise: shape.premise ?? '', themes: Array.isArray(shape.themes) ? shape.themes : [] },
    canUndo: Array.isArray(shape.undo) && shape.undo.length > 0,
    arcs: arcs.map((arc) => ({
      ...arc,
      acts: acts.filter((a) => a.arcId === arc.id).map(({ arcId, beats, ...a }) => ({ ...a, beats: listOf(beats) })),
    })),
    outline: parts.map(({ content, ...p }) => ({
      ...p,
      actLabel: p.actId ? actLabel.get(p.actId) ?? null : null,
      proseLength: String(content ?? '').length,
      opening: String(content ?? '').slice(0, 320),
      ...(withProse ? { prose: content ?? '' } : {}),
    })),
    tellings: tellings.map(({ arcId, ...t }) => t),
    maps,
  };
}

router.get('/universe/:id', async (req, res) => {
  const universe = await db.get('SELECT id, title FROM stories WHERE id = ? AND type = \'universe\'', req.params.id);
  if (!universe) return res.status(404).json({ error: 'There is no such universe.' });
  const universes = await db.all('SELECT id, title FROM stories WHERE type = \'universe\' ORDER BY title');
  const works = await db.all(`
    SELECT id, title, type, adapted_from_id AS "adaptedFromId", arc_id AS "arcId"
    FROM derivative_works WHERE project_id = ? AND parent_id IS NULL ORDER BY created_at`, universe.id);
  const ids = new Set(works.map((w) => w.id));
  const stories = works.filter((w) => !w.adaptedFromId || !ids.has(w.adaptedFromId)).map((w) => ({
    id: w.id,
    title: w.title,
    type: w.type,
    tellings: works.filter((t) => t.adaptedFromId === w.id).map((t) => ({ id: t.id, title: t.title, type: t.type })),
  }));
  const usedArcs = new Set(works.map((w) => w.arcId).filter(Boolean));
  const ideas = (await db.all('SELECT id, title FROM story_arcs WHERE project_id = ? ORDER BY arc_number, created_at', universe.id))
    .filter((a) => !usedArcs.has(a.id));
  const count = async (sql) => (await db.get(sql, universe.id).catch(() => null))?.n ?? 0;
  const dimensions = {
    characters: await count('SELECT count(*)::int AS n FROM characters WHERE project_id = ?'),
    places: await count('SELECT count(*)::int AS n FROM locations WHERE project_id = ?'),
    timeline: await count('SELECT count(*)::int AS n FROM timeline_events WHERE project_id = ?'),
    societies: await count('SELECT count(*)::int AS n FROM factions WHERE project_id = ?'),
    creatures: await count('SELECT count(*)::int AS n FROM bestiary WHERE project_id = ?'),
    technologies: await count('SELECT count(*)::int AS n FROM technologies WHERE project_id = ?'),
    maps: await count('SELECT count(*)::int AS n FROM media_assets WHERE project_id = ? AND kind = \'map\''),
    pictures: await count('SELECT count(*)::int AS n FROM media_assets WHERE project_id = ?'),
  };
  return res.json({ universe, universes, stories, ideas, dimensions });
});

router.get('/story/:id', async (req, res) => {
  const story = await loadStory(req.params.id);
  if (!story) return res.status(404).json({ error: 'There is no such story.' });
  return res.json(story);
});

router.post('/converse', async (req, res) => {
  const { storyId, focus = null, thread = [], message } = req.body ?? {};
  if (typeof message !== 'string' || !message.trim()) return res.status(400).json({ error: 'Say something first.' });
  const story = await loadStory(String(storyId ?? ''), { withProse: true });
  if (!story) return res.status(404).json({ error: 'There is no such story.' });
  if (!agentEnabled()) return res.status(503).json({ error: 'No agent is answering. Choose one in Desk settings, or start the workstation\'s.' });
  const universe = await db.get('SELECT title, persistent_goal AS goal, guardrails FROM stories WHERE id = ?', story.projectId);
  const prompt = buildShapePrompt({
    universe: { title: universe?.title ?? '', goal: universe?.goal ?? '', guardrails: listOf(universe?.guardrails) },
    story,
    index: await canonIndex(story.projectId),
    focus: focus && typeof focus === 'object' ? focus : null,
    thread: Array.isArray(thread) ? thread.filter((t) => t && typeof t.text === 'string') : [],
    message,
  });
  try {
    const answer = readShapeAnswer(await runAgent(prompt));
    if (!answer.reply && !answer.options) throw new Error('the agent said nothing');
    return res.json(answer);
  } catch (error) {
    console.warn(`shape converse: ${error.message}`);
    return res.status(502).json({ error: error.message });
  }
});

/** Where each kind of option is saved, scoped to the story's own records. */
const TARGETS = {
  arc: { table: 'story_arcs', column: 'throughline', where: 'id = ? AND project_id = ?', args: (s, id) => [id, s.projectId] },
  act: {
    table: 'arc_acts',
    column: 'summary',
    where: 'id = ? AND arc_id IN (SELECT id FROM story_arcs WHERE project_id = ?)',
    args: (s, id) => [id, s.projectId],
  },
  'chapter-summary': { table: 'derivative_works', column: 'description', where: 'id = ? AND parent_id = ?', args: (s, id) => [id, s.id] },
  'chapter-prose': { table: 'derivative_works', column: 'content', where: 'id = ? AND parent_id = ?', args: (s, id) => [id, s.id] },
};
const SHAPE_FIELDS = ['seed', 'premise', 'themes'];

const themesFrom = (text) => String(text).split('\n')
  .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
  .filter(Boolean);

async function writeShape(story, mutate) {
  const row = await db.get('SELECT metadata FROM derivative_works WHERE id = ?', story.id);
  const metadata = parseJson(row?.metadata, {}) ?? {};
  const shape = { ...(metadata.shape ?? {}) };
  mutate(shape);
  await db.run('UPDATE derivative_works SET metadata = ?::jsonb, updated_at = ? WHERE id = ?',
    JSON.stringify({ ...metadata, shape }), now(), story.id);
}

const remember = (shape, entry) => { shape.undo = [...(Array.isArray(shape.undo) ? shape.undo : []), entry].slice(-UNDO_KEPT); };

router.post('/take', async (req, res) => {
  const { storyId, for: kind, targetId, text, label } = req.body ?? {};
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'There is nothing to take.' });
  const story = await loadStory(String(storyId ?? ''));
  if (!story) return res.status(404).json({ error: 'There is no such story.' });
  const what = String(label ?? kind ?? 'option');

  if (SHAPE_FIELDS.includes(kind)) {
    await writeShape(story, (shape) => {
      remember(shape, { field: kind, before: shape[kind] ?? (kind === 'themes' ? [] : ''), label: what, at: now() });
      shape[kind] = kind === 'themes' ? themesFrom(text) : text.trim();
    });
    return res.json({ story: await loadStory(story.id), took: what });
  }

  const target = TARGETS[kind];
  if (!target) return res.status(400).json({ error: 'That option is for talking over, not for saving anywhere.' });
  if (!targetId) return res.status(400).json({ error: 'Choose what this applies to first.' });
  const before = await db.get(`SELECT ${target.column} AS value FROM ${target.table} WHERE ${target.where}`, ...target.args(story, targetId));
  if (!before) return res.status(404).json({ error: 'That is not part of this story.' });
  await db.run(`UPDATE ${target.table} SET ${target.column} = ?, updated_at = ? WHERE ${target.where}`,
    text.trim(), now(), ...target.args(story, targetId));
  await writeShape(story, (shape) => remember(shape, { kind, id: targetId, before: before.value ?? '', label: what, at: now() }));
  return res.json({ story: await loadStory(story.id), took: what });
});

router.post('/undo', async (req, res) => {
  const story = await loadStory(String(req.body?.storyId ?? ''));
  if (!story) return res.status(404).json({ error: 'There is no such story.' });
  let last = null;
  await writeShape(story, (shape) => {
    const undo = Array.isArray(shape.undo) ? [...shape.undo] : [];
    last = undo.pop() ?? null;
    shape.undo = undo;
    if (last?.field && SHAPE_FIELDS.includes(last.field)) shape[last.field] = last.before;
  });
  if (!last) return res.status(409).json({ error: 'There is nothing to undo.' });
  const target = last.kind ? TARGETS[last.kind] : null;
  if (target) {
    await db.run(`UPDATE ${target.table} SET ${target.column} = ?, updated_at = ? WHERE ${target.where}`,
      last.before, now(), ...target.args(story, last.id));
  }
  return res.json({ story: await loadStory(story.id), undid: last.label });
});

export default router;
