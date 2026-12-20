/**
 * A story zoomed out (docs/story-shaping-plan.md, step 3; decided 2026-10-16
 * and sketched on The Harrowed Veil 2026-10-17): how the story moves across
 * its chapters. Each main character's thread runs through the chapters they
 * are in and meets the others where they meet; turning points sit where a
 * thread changes direction; the story arc is the question it raises and how
 * high the stakes stand in each chapter; a character arc is what someone
 * believes, what breaks it and what they become; themes run along threads;
 * what is left open after the last chapter is not shaped yet; continuity
 * questions are flagged where they arise.
 *
 * The agent draws it from the chapters and the author's decisions, and it is
 * kept with the story (metadata.shape.movement) with a fingerprint of the
 * chapters it was drawn from, so it is drawn again only when they change.
 */
import { createHash } from 'node:crypto';
import { extractJson } from './canonAgent.js';

const said = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const clip = (v, n) => { const s = said(v); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/** What the chapters were when it was drawn: their ids, when each last changed, and how long. */
export const fingerprintOf = (chapters) => createHash('sha1')
  .update(chapters.map((c) => `${c.id}:${c.updatedAt}:${c.length}:${said(c.description).length}`).join('|'))
  .digest('hex').slice(0, 16);

/** Some of a chapter's prose, when it has any: its opening and its close. */
const excerpt = (prose) => {
  const text = said(prose);
  if (!text) return '';
  return text.length <= 2200 ? text : `${text.slice(0, 1400)} … ${text.slice(-700)}`;
};

/** The chapters in order, as a prompt reads them: what happens in each, and some of its prose. */
export const chapterLines = (chapters) => chapters.map((c) => [
  `${c.number}. ${c.title}`,
  ...(said(c.description) ? [`   What happens: ${clip(c.description, 1500)}`] : []),
  ...(excerpt(c.prose) ? [`   From its prose: ${excerpt(c.prose)}`] : []),
].join('\n'));

export function buildMovementPrompt({ universe, story, chapters, characters }) {
  return [
    'You are drawing a story\'s movement for its author: how it moves across its chapters, so they can see it whole',
    'and decide what to shape next. Read the story and its chapters below, then reply with ONLY a JSON object:',
    '{"question": "the question the story raises, in one sentence",',
    ' "threads": [{"character": "character:id from the list below, or empty", "name": "what the story calls them", "chapters": [the numbers of the chapters they are in]}],',
    ' "meetings": [{"chapter": 2, "threads": ["the names of the threads that meet there"]}],',
    ' "turns": [{"chapter": 2, "thread": "a thread\'s name", "label": "two to four words", "note": "a few words: what turns"}],',
    ' "tension": [one number from 0 to 1 for each chapter, in order: how high the stakes stand there],',
    ' "arcs": [{"thread": "a thread\'s name", "believes": "what they believe at the start", "breaks": {"chapter": 4, "text": "what breaks it"}, "becomes": "what they become"}],',
    ' "themes": [{"name": "a theme, in a few words", "thread": "the thread it runs along", "from": 2, "to": 5}],',
    ' "unshaped": [{"after": 5, "question": "what the story leaves open, as a question"}],',
    ' "flags": [{"chapter": 4, "text": "a continuity question that arises there, briefly"}]}',
    'Two to six threads, the most central first: the people (or a group) whose line runs through the story. A turn is',
    'where a thread changes direction; put at most one or two in a chapter. A meeting is where threads are together in a',
    'chapter. Draw only what the chapters and the author\'s decisions say: do not invent. Keep labels and notes short:',
    'they are written on a chart. Use the chapter numbers given.',
    '',
    `THE UNIVERSE: ${universe.title}`,
    `THE STORY: ${story.title}`,
    ...(said(story.seed) ? [`Seed: ${clip(story.seed, 400)}`] : []),
    ...(said(story.premise) ? [`Premise: ${clip(story.premise, 1500)}`] : []),
    ...(story.decisions?.length ? ['THE AUTHOR HAS DECIDED:', ...story.decisions.map((d) => `  - ${clip(d, 300)}`)] : []),
    ...(story.openQuestions?.length ? ['OPEN QUESTIONS:', ...story.openQuestions.map((q) => `  - ${clip(q.text ?? q, 300)}`)] : []),
    '',
    'THE CHAPTERS, in order:',
    ...chapterLines(chapters),
    '',
    'CHARACTERS IN THE UNIVERSE, by name, role and [character:id]:',
    ...characters.map((c) => `  ${clip(c.name, 60)}${said(c.role) ? ` (${clip(c.role, 60)})` : ''} [character:${c.id}]`),
  ].join('\n');
}

const MOST = { threads: 6, meetings: 30, turns: 16, arcs: 4, themes: 6, unshaped: 3, flags: 6 };

/**
 * The drawing, kept only as far as it can be drawn: chapters that exist,
 * threads that are named, stakes between 0 and 1. Null when it has no thread.
 */
export function readMovement(text, { chapterCount, characters = new Map() }) {
  let parsed = null;
  try { parsed = extractJson(String(text ?? '')); } catch { parsed = null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const inRange = (n) => Number.isInteger(n) && n >= 1 && n <= chapterCount;
  const num = (v) => (typeof v === 'number' ? Math.round(v) : Number.parseInt(String(v ?? ''), 10));
  const list = (v) => (Array.isArray(v) ? v : []);

  const threads = [];
  for (const t of list(parsed.threads)) {
    const name = clip(t?.name, 60);
    if (!name || threads.some((x) => x.name === name)) continue;
    const chapters = [...new Set(list(t.chapters).map(num).filter(inRange))].sort((a, b) => a - b);
    if (!chapters.length) continue;
    const ref = String(t.character ?? '').match(/^character:(.+)$/);
    const character = ref && characters.has(ref[1]) ? ref[1] : null;
    threads.push({ name, character, chapters });
    if (threads.length >= MOST.threads) break;
  }
  if (!threads.length) return null;
  const names = new Set(threads.map((t) => t.name));
  const thread = (v) => (names.has(clip(v, 60)) ? clip(v, 60) : null);

  const tension = Array.from({ length: chapterCount }, (_, i) => {
    const v = Number(list(parsed.tension)[i]);
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5;
  });
  return {
    question: clip(parsed.question, 200),
    threads,
    meetings: list(parsed.meetings).map((m) => ({ chapter: num(m?.chapter), threads: [...new Set(list(m?.threads).map(thread).filter(Boolean))] }))
      .filter((m) => inRange(m.chapter) && m.threads.length >= 2).slice(0, MOST.meetings),
    turns: list(parsed.turns).map((x) => ({ chapter: num(x?.chapter), thread: thread(x?.thread), label: clip(x?.label, 40), note: clip(x?.note, 120) }))
      .filter((x) => inRange(x.chapter) && x.thread && x.label).slice(0, MOST.turns),
    tension,
    arcs: list(parsed.arcs).map((a) => ({
      thread: thread(a?.thread), believes: clip(a?.believes, 160), becomes: clip(a?.becomes, 160),
      breaks: { chapter: num(a?.breaks?.chapter), text: clip(a?.breaks?.text, 160) },
    })).filter((a) => a.thread && (a.believes || a.becomes)).map((a) => (inRange(a.breaks.chapter) && a.breaks.text ? a : { ...a, breaks: null }))
      .slice(0, MOST.arcs),
    themes: list(parsed.themes).map((x) => ({ name: clip(x?.name, 50), thread: thread(x?.thread), from: num(x?.from), to: num(x?.to) }))
      .filter((x) => x.name && x.thread && inRange(x.from) && inRange(x.to) && x.from <= x.to).slice(0, MOST.themes),
    unshaped: list(parsed.unshaped).map((u) => ({ after: num(u?.after), question: clip(u?.question, 120) }))
      .filter((u) => inRange(u.after) && u.question).slice(0, MOST.unshaped),
    flags: list(parsed.flags).map((f) => ({ chapter: num(f?.chapter), text: clip(f?.text, 120) }))
      .filter((f) => inRange(f.chapter) && f.text).slice(0, MOST.flags),
  };
}
