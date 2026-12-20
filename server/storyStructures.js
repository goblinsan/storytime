/**
 * The common story structures an author can hold a story to.
 *
 * From the operator (2026-12-19): arcs "were meant to help develop the core
 * pacing of the story, but never really was incorporated very well... I'd like
 * that to be a bit more integrated with the overall sessions, and include some
 * of the common story structure patterns to help guide the delivery of the
 * story (3-act, hero's journey, fichtean curve, dan harmon's story cycle,
 * etc)".
 *
 * A structure is a pattern, not a plan: its parts, and its beats in order,
 * each with what it is and where in a story it usually falls. A story follows
 * at most one. Which chapter carries a beat is the author's to say, by hand or
 * by asking the collaborator to read the chapters; a beat no chapter carries
 * yet is the gap the structure is there to show.
 *
 * Kept with the story, under its shape, so nothing about the database changes
 * (an installed Contesora Desk refuses a database newer than itself):
 *
 *   metadata.shape.structure = {
 *     key: 'three_act',
 *     placed: { three_act: { placedAt, fingerprint, beats: { midpoint: { chapterId, how, by } } } }
 *   }
 *
 * The choice (`key`) is the story's, and a telling of it follows the same one;
 * where the beats land is each work's own, since a telling has its own parts.
 * Placements are kept per structure, so trying another and coming back loses
 * nothing. A beat the author placed on a chapter (`by: 'author'`) is never
 * moved by the collaborator; a beat on no chapter is anyone's to place.
 *
 * Adding a structure is adding an entry here: nothing else names them.
 *
 * A story may also be given a planned length, in chapters
 * (`metadata.shape.planned = { chapters }`). With one, a beat's usual place is
 * a chapter and not only a fraction of the way in, so the drawing can show the
 * chapters still to come and say of each beat whether it is carried earlier or
 * later than usual. Without one nothing is judged: a story still being written
 * has beats ahead of it, and that is not a fault.
 */
import { extractJson } from './canonAgent.js';

const said = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const clip = (v, n) => { const s = said(v); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/**
 * `at` is where a beat usually falls, as the part of the story's length it lies
 * in (0 the opening, 1 the close); `usually` says the same in words, which is
 * what the author and the collaborator read.
 */
export const STRUCTURES = [
  {
    key: 'three_act',
    name: 'Three-act',
    summary: 'Setup, confrontation, resolution: about a quarter, a half and a quarter of the story, turned by two plot points.',
    parts: [
      { key: 'act1', name: 'Act I: Setup', usually: 'the first quarter' },
      { key: 'act2', name: 'Act II: Confrontation', usually: 'the middle half' },
      { key: 'act3', name: 'Act III: Resolution', usually: 'the last quarter' },
    ],
    beats: [
      { key: 'setup', part: 'act1', name: 'Setup', what: 'The world as it is, and who we follow through it.', usually: 'at the opening', at: [0, 0.1] },
      { key: 'inciting', part: 'act1', name: 'Inciting incident', what: 'What disturbs that world and sets the story going.', usually: 'about a tenth of the way in', at: [0.08, 0.15] },
      { key: 'plot_point_1', part: 'act1', name: 'First plot point', what: 'A choice or an event that commits the lead to the story. After it there is no going back.', usually: 'about a quarter of the way in', at: [0.2, 0.3] },
      { key: 'rising', part: 'act2', name: 'Rising action', what: 'Obstacles mount, each costing more than the last.', usually: 'through the second quarter', at: [0.25, 0.5] },
      { key: 'midpoint', part: 'act2', name: 'Midpoint', what: 'A reversal or a revelation that changes what the story is about, or raises what is at stake.', usually: 'about halfway', at: [0.45, 0.55] },
      { key: 'plot_point_2', part: 'act2', name: 'Second plot point', what: 'A reversal, often the lowest point, that forces the last act.', usually: 'about three quarters of the way in', at: [0.7, 0.8] },
      { key: 'climax', part: 'act3', name: 'Climax', what: 'The final confrontation, where the story\'s question is answered.', usually: 'near the end', at: [0.85, 0.95] },
      { key: 'resolution', part: 'act3', name: 'Resolution', what: 'The new normal, and what it cost.', usually: 'at the close', at: [0.95, 1] },
    ],
  },
  {
    key: 'heros_journey',
    name: 'Hero\'s journey',
    summary: 'Twelve stages in three movements: the hero leaves the known world, is tested and remade in an unknown one, and returns with something won.',
    parts: [
      { key: 'departure', name: 'Departure', usually: 'the first quarter' },
      { key: 'initiation', name: 'Initiation', usually: 'the middle half' },
      { key: 'return', name: 'Return', usually: 'the last quarter' },
    ],
    beats: [
      { key: 'ordinary_world', part: 'departure', name: 'Ordinary world', what: 'The hero at home, before any of it: what they have and what they lack.', usually: 'at the opening', at: [0, 0.08] },
      { key: 'call', part: 'departure', name: 'Call to adventure', what: 'A problem or a challenge arrives that the ordinary world cannot hold.', usually: 'about a tenth of the way in', at: [0.08, 0.12] },
      { key: 'refusal', part: 'departure', name: 'Refusal of the call', what: 'The hero hesitates or turns it down, and we see what they fear.', usually: 'in the first quarter', at: [0.12, 0.18] },
      { key: 'mentor', part: 'departure', name: 'Meeting the mentor', what: 'Someone gives guidance, training or a gift for the road.', usually: 'in the first quarter', at: [0.18, 0.22] },
      { key: 'threshold', part: 'departure', name: 'Crossing the threshold', what: 'The hero commits and leaves the known world.', usually: 'about a quarter of the way in', at: [0.22, 0.28] },
      { key: 'tests', part: 'initiation', name: 'Tests, allies and enemies', what: 'The rules of the new world are learned the hard way: who helps, and who hinders.', usually: 'through the second quarter', at: [0.28, 0.45] },
      { key: 'approach', part: 'initiation', name: 'Approach to the inmost cave', what: 'Preparation for the central ordeal, at the edge of the most dangerous place.', usually: 'just before halfway', at: [0.4, 0.5] },
      { key: 'ordeal', part: 'initiation', name: 'The ordeal', what: 'The hero faces death or their greatest fear, and something of them dies.', usually: 'about halfway', at: [0.48, 0.58] },
      { key: 'reward', part: 'initiation', name: 'Reward', what: 'What the ordeal wins: an object, a truth, a reconciliation.', usually: 'just after halfway', at: [0.58, 0.68] },
      { key: 'road_back', part: 'return', name: 'The road back', what: 'What was won has consequences, and they give chase. The hero turns for home.', usually: 'about three quarters of the way in', at: [0.72, 0.8] },
      { key: 'resurrection', part: 'return', name: 'Resurrection', what: 'A last test at the threshold of home, where the hero is remade for good.', usually: 'near the end', at: [0.85, 0.95] },
      { key: 'elixir', part: 'return', name: 'Return with the elixir', what: 'Home again, changed, carrying something that changes home too.', usually: 'at the close', at: [0.95, 1] },
    ],
  },
  {
    key: 'fichtean',
    name: 'Fichtean curve',
    summary: 'No slow setup: the story opens in trouble and climbs through a run of crises, each higher than the last, to a climax about two thirds of the way in, then lets go quickly.',
    parts: [
      { key: 'rising', name: 'Rising action', usually: 'the first two thirds' },
      { key: 'peak', name: 'Climax', usually: 'about two thirds of the way in' },
      { key: 'falling', name: 'Falling action', usually: 'the last quarter or less' },
    ],
    beats: [
      { key: 'opening', part: 'rising', name: 'Opening in trouble', what: 'The story begins with the inciting incident already under way. Background arrives later, inside the crises.', usually: 'at the opening', at: [0, 0.05] },
      { key: 'crisis_1', part: 'rising', name: 'First crisis', what: 'A first test that makes things worse and shows what is at stake.', usually: 'about a fifth of the way in', at: [0.15, 0.25] },
      { key: 'crisis_2', part: 'rising', name: 'Second crisis', what: 'A harder test. What worked before fails, and the cost rises.', usually: 'about two fifths of the way in', at: [0.35, 0.45] },
      { key: 'crisis_3', part: 'rising', name: 'Third crisis', what: 'The hardest yet, the last thing standing before the climax. Longer stories run more crises than three.', usually: 'a little past halfway', at: [0.5, 0.62] },
      { key: 'climax', part: 'peak', name: 'Climax', what: 'The crisis every other one was building to: the highest point, where the story\'s question is answered.', usually: 'two thirds to four fifths of the way in', at: [0.65, 0.8] },
      { key: 'falling', part: 'falling', name: 'Falling action', what: 'The tension lets go, and what the climax settled plays out.', usually: 'in the last fifth', at: [0.8, 0.95] },
      { key: 'resolution', part: 'falling', name: 'Resolution', what: 'The new normal.', usually: 'at the close', at: [0.95, 1] },
    ],
  },
  {
    key: 'story_circle',
    name: 'Story circle',
    pick: 'Story circle (Dan Harmon)',
    summary: 'Dan Harmon\'s eight steps round a circle: a character leaves what is familiar for something they want, gets it, pays for it, and comes back changed.',
    parts: [
      { key: 'order', name: 'Order: the familiar world', usually: 'the first quarter' },
      { key: 'chaos', name: 'Chaos: the unfamiliar world', usually: 'the middle half' },
      { key: 'back', name: 'Order again', usually: 'the last quarter' },
    ],
    beats: [
      { key: 'you', part: 'order', name: 'You', what: 'A character is in a zone of comfort.', usually: 'at the opening', at: [0, 0.125] },
      { key: 'need', part: 'order', name: 'Need', what: 'But they want something.', usually: 'in the first quarter', at: [0.125, 0.25] },
      { key: 'go', part: 'chaos', name: 'Go', what: 'They enter an unfamiliar situation.', usually: 'about a quarter of the way in', at: [0.25, 0.375] },
      { key: 'search', part: 'chaos', name: 'Search', what: 'They adapt to it.', usually: 'through the second quarter', at: [0.375, 0.5] },
      { key: 'find', part: 'chaos', name: 'Find', what: 'They get what they wanted.', usually: 'about halfway', at: [0.5, 0.625] },
      { key: 'take', part: 'chaos', name: 'Take', what: 'They pay a heavy price for it.', usually: 'through the third quarter', at: [0.625, 0.75] },
      { key: 'return', part: 'back', name: 'Return', what: 'They go back to where they started.', usually: 'about three quarters of the way in', at: [0.75, 0.875] },
      { key: 'change', part: 'back', name: 'Change', what: 'Having changed.', usually: 'at the close', at: [0.875, 1] },
    ],
  },
];

export const structureByKey = (key) => STRUCTURES.find((s) => s.key === key) ?? null;

/** The structures to choose between: what each is called where it is picked, and what it is in a sentence. */
export const structureChoices = () => STRUCTURES.map(({ key, name, pick, summary }) => ({ key, name: pick ?? name, summary }));

/** What is kept of a structure with a work, read whatever state it is in. */
export function keptStructure(shape) {
  const kept = shape?.structure;
  if (!kept || typeof kept !== 'object') return { key: null, placed: {} };
  return {
    key: structureByKey(kept.key) ? kept.key : null,
    placed: kept.placed && typeof kept.placed === 'object' ? kept.placed : {},
  };
}

/**
 * The chapters a beat usually falls in, in a story of `planned` chapters: the
 * chapters its usual stretch of the story's length reaches into. Where that
 * stretch only touches a chapter's edge, the chapter is not counted: a beat
 * that usually falls a quarter of the way in falls in chapter 2 of 4, not 1.
 */
export function usualChapters(at, planned) {
  const from = Math.min(planned, Math.floor(at[0] * planned + 1e-9) + 1);
  const to = Math.max(from, Math.min(planned, Math.ceil(at[1] * planned - 1e-9)));
  return { from, to };
}

/** A story's planned length in chapters, as kept with its shape; never fewer than the chapters it has. Null when none is planned. */
export function plannedLength(shape, chapterCount) {
  const n = Number(shape?.planned?.chapters);
  return Number.isInteger(n) && n > 0 ? Math.max(n, chapterCount) : null;
}

/**
 * A structure as a story follows it: its parts, and each beat with the chapter
 * that carries it now. A placement on a chapter that is gone is no placement.
 * `placing` is what is kept for this structure on the work in view. With a
 * planned length, each beat also says the chapters it usually falls in, and
 * whether it is carried there, earlier or later; or, with no chapter, whether
 * those chapters are already written or still to come.
 */
export function structureView(structure, placing, chapters, { of = null, fingerprint = null, planned = null } = {}) {
  const byId = new Map(chapters.map((c) => [c.id, c]));
  const written = chapters.length;
  const beats = structure.beats.map((b) => {
    const p = placing?.beats?.[b.key] ?? null;
    const on = p?.chapterId ? byId.get(p.chapterId) ?? null : null;
    const usual = planned ? usualChapters(b.at, planned) : null;
    return {
      key: b.key, part: b.part, name: b.name, what: b.what, usually: b.usually,
      chapter: on ? on.number : null, chapterTitle: on ? said(on.title) : '',
      // Placed by someone only while it is on a chapter: off one, or on one that is gone, it is nobody's.
      how: on ? said(p.how) : '', by: on ? (p.by === 'agent' ? 'agent' : 'author') : null,
      usual,
      timing: usual && on ? (on.number < usual.from ? 'early' : on.number > usual.to ? 'late' : 'usual') : null,
      due: usual && !on ? (usual.to <= written ? 'passed' : usual.from > written ? 'ahead' : 'now') : null,
    };
  });
  return {
    key: structure.key, name: structure.name, summary: structure.summary, of,
    parts: structure.parts.map(({ key, name, usually }) => ({ key, name, usually })),
    beats,
    planned,
    placedAt: placing?.placedAt ?? null,
    // The collaborator placed some of them from chapters that have changed since.
    stale: Boolean(placing?.fingerprint && fingerprint && placing.fingerprint !== fingerprint && beats.some((b) => b.by === 'agent')),
  };
}

/** The beats still for the collaborator to place: every one the author has not placed on a chapter. */
export const beatsToPlace = (view) => view.beats.filter((b) => !(b.by === 'author' && b.chapter));

/**
 * Asks which chapter carries each beat. `chapterLines` are the chapters as the
 * movement's prompt shows them (server/storyMovement.js), so both read the
 * same story.
 */
export function buildPlacingPrompt({ universe, story, view, chapterLines }) {
  const mine = view.beats.filter((b) => b.by === 'author' && b.chapter);
  const partOf = new Map(view.parts.map((p) => [p.key, p]));
  return [
    'You are placing the beats of a story structure on a story\'s chapters, for its author: which chapter carries each',
    'beat, so they can see what the story already does and what it does not do yet. Read the chapters below, then reply',
    'with ONLY a JSON object:',
    '{"beats": [{"beat": "a key from the list below", "chapter": 3, "how": "a few words: how that chapter carries it"}]}',
    'One entry for each beat a chapter carries. Leave a beat out when no chapter carries it yet: do not stretch a chapter',
    'to fit, because a beat left out is what the author most needs to see. A chapter may carry several beats; a beat',
    'belongs to the one chapter where it lands hardest. Keep the beats in the order the structure gives them wherever',
    'the chapters allow it. Use the chapter numbers given, and the keys exactly as given.',
    '',
    `THE STRUCTURE: ${view.name}. ${view.summary}`,
    'ITS BEATS, in order (key: name. What it is. Where it usually falls):',
    ...view.beats.map((b) => `  ${b.key}: ${b.name}. ${b.what} Usually ${b.usually}${partOf.get(b.part) ? `, in ${partOf.get(b.part).name}` : ''}.`),
    ...(mine.length ? [
      'THE AUTHOR HAS PLACED THESE THEMSELVES. Leave them out of your reply, and place the others around them:',
      ...mine.map((b) => `  ${b.key}: chapter ${b.chapter}`),
    ] : []),
    '',
    `THE UNIVERSE: ${universe.title}`,
    `THE STORY: ${story.title}`,
    ...(said(story.seed) ? [`Seed: ${clip(story.seed, 400)}`] : []),
    ...(said(story.premise) ? [`Premise: ${clip(story.premise, 1500)}`] : []),
    ...(story.decisions?.length ? ['THE AUTHOR HAS DECIDED:', ...story.decisions.map((d) => `  - ${clip(d, 300)}`)] : []),
    '',
    'THE CHAPTERS, in order:',
    ...chapterLines,
  ].join('\n');
}

/**
 * The placements that came back, kept only as far as they can be: a beat of
 * this structure the author has not placed, on a chapter that exists. One
 * chapter for each beat, the first named.
 */
export function readPlacing(text, { view, chapterCount }) {
  let parsed = null;
  try { parsed = extractJson(String(text ?? '')); } catch { parsed = null; }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.beats)) return null;
  const open = new Set(beatsToPlace(view).map((b) => b.key));
  const out = new Map();
  for (const entry of parsed.beats) {
    const beat = String(entry?.beat ?? '');
    const chapter = typeof entry?.chapter === 'number' ? Math.round(entry.chapter) : Number.parseInt(String(entry?.chapter ?? ''), 10);
    if (!open.has(beat) || out.has(beat) || !Number.isInteger(chapter) || chapter < 1 || chapter > chapterCount) continue;
    out.set(beat, { chapter, how: clip(entry.how, 160) });
  }
  return out;
}

/**
 * The structure in words, for the collaborator: every beat in order under its
 * part, with where it usually falls and the chapter that carries it now, then
 * what the chapter in view carries, when a chapter is in view.
 */
export function structureLines(view, { chapterCount, chapter = null } = {}) {
  if (!view) return [];
  const carried = view.beats.filter((b) => b.chapter);
  const planned = view.planned ?? null;
  const length = !planned ? `It has ${chapterCount} ${chapterCount === 1 ? 'chapter' : 'chapters'} so far`
    : planned > chapterCount ? `The author plans it at ${planned} chapters; it has ${chapterCount} so far, so ${planned - chapterCount} ${planned - chapterCount === 1 ? 'is' : 'are'} still to come`
      : `The author plans it at ${planned} ${planned === 1 ? 'chapter' : 'chapters'}, and it has them all`;
  const lines = [
    `THE STRUCTURE THE AUTHOR CHOSE FOR ${view.of ? `THE STORY THIS RETELLS, "${view.of.title}"` : 'IT'}: ${view.name}. ${view.summary}`,
    `${length}; ${carried.length} of the ${view.beats.length} beats ${carried.length === 1 ? 'is' : 'are'} placed on a chapter.`
      + ` Each beat, in order, with where it usually falls${planned ? ' (and which chapter that is, at the length planned)' : ''} and the chapter that carries it now:`,
  ];
  const chaptersOf = (u) => (u.from === u.to ? `chapter ${u.from}` : `chapters ${u.from} to ${u.to}`);
  for (const part of view.parts) {
    lines.push(`  ${part.name} (usually ${part.usually})`);
    for (const b of view.beats.filter((x) => x.part === part.key)) {
      const timing = b.timing === 'early' ? ', EARLIER than usual' : b.timing === 'late' ? ', LATER than usual' : '';
      const due = b.due === 'passed' ? ', though the chapters where it usually falls are already written'
        : b.due === 'ahead' ? ', and the chapters where it usually falls are still to come' : '';
      const where = b.chapter
        ? `chapter ${b.chapter}${b.chapterTitle ? `, "${clip(b.chapterTitle, 80)}"` : ''}${b.how ? ` (${b.how})` : ''}${b.by === 'agent' ? ', as you placed it from the chapters' : ', placed by the author'}${timing}`
        : `no chapter yet${due}`;
      lines.push(`    - ${b.name} [beat:${b.key}]: ${b.what} Usually ${b.usually}${b.usual ? ` (${chaptersOf(b.usual)} of ${planned})` : ''}. Carried by: ${where}.`);
    }
  }
  if (chapter) {
    const here = view.beats.filter((b) => b.chapter === chapter);
    lines.push(`THE CHAPTER IN VIEW IS CHAPTER ${chapter} OF ${chapterCount}. It carries: ${here.length ? here.map((b) => b.name).join('; ') : 'none of the beats'}.`);
  }
  return lines;
}

/** What the collaborator is told to do with a structure, once, when what is in view follows one. */
export const STRUCTURE_GUIDANCE = [
  'The story in view follows a structure the author chose (it is set out below). Use it as a guide to pacing. When it',
  'bears on what the author asks, say where the chapter in view sits in it; name a beat no chapter carries yet, or one',
  'that falls much earlier or later than usual for the chapters there are; and let it shape what you suggest comes',
  'next, saying which beat a suggestion would carry. Where the author has planned the story\'s length, each beat below',
  'says the chapter it usually falls in and whether it is carried earlier or later than that: use those, and do not work',
  'them out again. Where no length is planned, judge early and late only when you can tell the story is all there: a',
  'story still being written has beats ahead of it, and that is not a fault. The structure is a guide, never a rule: the',
  'author may break it on purpose, so say what you see once and do not press it. When the author asks you to place a',
  'beat, or settles where one falls, place it yourself with a beat change: they see it and keep it. Place only what',
  'was asked about; the rest of the structure is theirs to place, or to have placed from the chapters.',
];
