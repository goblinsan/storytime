/**
 * A story's plan: the arc it follows, read as part of the story.
 *
 * From the operator (2026-12-19): arcs "were meant to help develop the core
 * pacing of the story, but never really was incorporated very well... I'd like
 * that to be a bit more integrated with the overall sessions". Agreed the same
 * day: today's arc (its throughline, what is kept out of it, its acts and
 * their beats) stays as the story's own plan, shown on the story and not in a
 * section of its own, and shared by every telling of that story.
 *
 * Nothing about how it is kept changes: a plan is a row of `story_arcs` with
 * its `arc_acts`, a work follows one by `arc_id`, and a chapter is placed in an
 * act by `act_id`. A telling is given its story's plan when it is made
 * (routes/derivatives.js), so the two share it until one is pointed elsewhere.
 * What is new is where it is read: on the story, on its drawing, and by the
 * collaborator whenever the story or one of its chapters is in view.
 *
 * A structure (server/storyStructures.js) is a pattern many stories share; the
 * plan is this story's own. They sit side by side: the pattern's beats under
 * the plan's acts.
 */
import { adoptActs, isLabeled, parseList } from './arcActs.js';

// The database is handed in, never imported: what the collaborator is told of a plan (below) is used by modules
// that are read before a database is named, and must stay free of one.

const said = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const clip = (v, n) => { const s = said(v); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

const ARC = 'id, project_id AS "projectId", title, description, throughline, out_of_scope AS "outOfScope", details';

/** An arc by id, in this universe; its acts split out of the old labeled list first, once, as the arcs route does. */
async function arcIn(db, universeId, arcId) {
  if (!arcId) return null;
  let arc = await db.get(`SELECT ${ARC} FROM story_arcs WHERE id = ? AND project_id = ?`, arcId, universeId);
  if (arc && isLabeled(parseList(arc.details))) {
    await adoptActs(db, arc);
    arc = await db.get(`SELECT ${ARC} FROM story_arcs WHERE id = ? AND project_id = ?`, arcId, universeId);
  }
  return arc ?? null;
}

/** The plans there are in a universe to follow, by name, each with the works told from it (so a list can say whose it is). */
export async function plansIn(db, universeId) {
  const plans = await db.all('SELECT id, title FROM story_arcs WHERE project_id = ? ORDER BY arc_number, title', universeId);
  const works = await db.all('SELECT arc_id AS "arcId", title FROM derivative_works WHERE project_id = ? AND parent_id IS NULL AND arc_id IS NOT NULL ORDER BY created_at', universeId);
  return plans.map((p) => ({ ...p, followedBy: works.filter((w) => w.arcId === p.id).map((w) => w.title) }));
}

/** Whether nothing is written of a plan at all: no words of its own, and no act. Such a plan is only a name. */
export async function planIsEmpty(db, arcId) {
  const arc = await db.get('SELECT description, throughline, out_of_scope AS "outOfScope", details FROM story_arcs WHERE id = ?', arcId);
  if (!arc) return false;
  const acts = await db.get('SELECT count(*)::int AS n FROM arc_acts WHERE arc_id = ?', arcId);
  return !said(arc.description) && !said(arc.throughline) && !parseList(arc.outOfScope).length && !parseList(arc.details).length && acts.n === 0;
}

/**
 * The plan a work follows, with each act's chapters among this work's own
 * (`chapters`: in order, numbered as they stand, each with the act it is
 * placed in); null when it follows none.
 */
export async function planOf(db, universeId, work, chapters) {
  const arc = await arcIn(db, universeId, work.arcId);
  if (!arc) return null;
  const acts = await db.all(`SELECT id, act_number AS number, title, span, summary, beats FROM arc_acts WHERE arc_id = ? ORDER BY act_number, created_at`, arc.id);
  const mine = new Set(acts.map((a) => a.id));
  // The other works told from the same plan: the story a telling retells, the tellings of a story.
  const others = await db.all(`SELECT id, title, type FROM derivative_works WHERE arc_id = ? AND parent_id IS NULL AND id <> ? ORDER BY created_at`, arc.id, work.id);
  return {
    id: arc.id,
    title: arc.title,
    brief: arc.description ?? '',
    throughline: arc.throughline ?? '',
    keptOut: parseList(arc.outOfScope).map(said).filter(Boolean),
    acts: acts.map((a) => ({
      id: a.id, number: a.number, title: a.title ?? '', span: a.span ?? '', summary: a.summary ?? '',
      beats: parseList(a.beats).map(said).filter(Boolean),
      chapters: chapters.filter((c) => c.actId === a.id).map((c) => c.number),
    })),
    // Chapters placed in no act of this plan: written ahead of their place, or not placed yet.
    loose: chapters.filter((c) => !c.actId || !mine.has(c.actId)).map((c) => c.number),
    sharedWith: others,
  };
}

/** An act's name as it is said: "Act 2, The Detour Deepens". */
export const actName = (act) => `Act ${act.number}${said(act.title) ? `, ${said(act.title)}` : ''}`;

/**
 * The plan in words, for the collaborator: what the story is underneath, what
 * is kept out of it (which the writing is held to), and each act with what it
 * does, its beats and the chapters placed in it. With a chapter in view, the
 * act it is in is said last.
 */
export function planLines(plan, { actId = null, chapterCount = null } = {}) {
  if (!plan) return [];
  const lines = [
    `THE STORY'S PLAN, "${clip(plan.title, 120)}" [arc:${plan.id}]: the author's own plan for it, which the writing is held to.${
      plan.sharedWith.length ? ` It is shared with ${plan.sharedWith.map((w) => `"${clip(w.title, 80)}"`).join(', ')}: a change to it changes it for them too.` : ''}`,
  ];
  if (said(plan.brief)) lines.push(`In brief: ${clip(plan.brief, 900)}`);
  if (said(plan.throughline)) lines.push(`Throughline (what it is about underneath what happens): ${clip(plan.throughline, 1200)}`);
  if (plan.keptOut.length) {
    lines.push('KEPT OUT OF IT. Hold to these: suggest nothing that brings one in, and say so plainly if what the author asks for would:',
      ...plan.keptOut.map((k) => `  - ${clip(k, 400)}`));
  }
  if (plan.acts.length) {
    lines.push('ITS ACTS, in order:');
    for (const act of plan.acts) {
      const where = act.chapters.length ? `chapters placed in it: ${act.chapters.join(', ')}` : 'no chapter placed in it yet';
      // Where the author wrote that it falls is said only until chapters are placed in it: after that the
      // chapters are the fact, and the note may be about another telling of the same plan.
      lines.push(`  ${actName(act)} [act:${act.id}]${said(act.span) && !act.chapters.length ? ` (where it falls: ${clip(act.span, 80)})` : ''}; ${where}.`);
      if (said(act.summary)) lines.push(`    What it does: ${clip(act.summary, 900)}`);
      if (act.beats.length) lines.push('    Its beats:', ...act.beats.map((b) => `      - ${clip(b, 400)}`));
    }
    if (plan.loose.length && (chapterCount ?? 0) > 0) lines.push(`Chapters placed in no act: ${plan.loose.join(', ')}.`);
  } else {
    lines.push('It has no acts yet.');
  }
  if (actId) {
    const act = plan.acts.find((a) => a.id === actId);
    if (act) lines.push(`THE CHAPTER IN VIEW IS IN ${actName(act).toUpperCase()}: what it does and its beats, above, are what this chapter serves.`);
  }
  return lines;
}

/** What the collaborator is told to do with a plan, once, when what is in view follows one. */
export const PLAN_GUIDANCE = [
  'The story in view has a plan of the author\'s own (set out below): what it is about underneath, what is kept out of',
  'it, and its acts with their beats. Work from it. When the author asks what comes next, or whether a chapter earns',
  'its place, answer from the act it serves and the beats that act still owes. When a suggestion would change the plan,',
  'say so and make the change to the plan itself, in "changes": its in brief, its throughline, what is kept out of it,',
  'or an act\'s title, where it falls, what it does and its beats. A field that is a list (what is kept out, an act\'s',
  'beats) takes one item on each line. When the author asks for a new act, add it with an act change. You cannot move',
  'a chapter between acts: the author does that on the story\'s record.',
];
