/**
 * Shaping a story with the author's agent (docs/story-shaping-intent.md).
 *
 * One conversation about one story, from the top down: what it is about
 * (seed, premise, themes), how it moves (arcs, acts and turning points), how
 * it is laid out (the outline), and the chapters. The author says what they
 * are looking at, and the agent answers about that, in words, and with a set
 * of options when a choice is the natural next step.
 *
 * Nothing changes by answering. Taking an option is the author's act, made
 * through the Shape routes (server/routes/shape.js).
 */
import { extractJson } from './canonAgent.js';

const said = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const clip = (v, n) => { const s = said(v); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/** What an option can be taken as, and so what its text must be. */
export const OPTION_KINDS = {
  seed: 'the story\'s seed: one or two sentences in the author\'s voice',
  premise: 'the premise: who, what they want, what stands in the way, what is at stake, in a short paragraph',
  themes: 'themes: one per line; a motif on its own line starting "Motif:"',
  arc: 'an arc\'s throughline: who changes, from what to what, in two or three sentences',
  act: 'an act\'s summary: what happens in it and where it turns, in a short paragraph',
  'chapter-summary': 'what happens in a chapter, in two to four sentences',
  'chapter-prose': 'a chapter\'s prose, written in full in the story\'s voice',
  none: 'ideas to talk over, not to be saved anywhere',
};

/** The author's focus, in words the agent can act on. */
function focusLines(story, focus) {
  if (!focus || focus.kind === 'story') return ['THE AUTHOR IS LOOKING AT: the whole story.'];
  if (['seed', 'premise', 'themes'].includes(focus.kind)) return [`THE AUTHOR IS LOOKING AT: the story's ${focus.kind}.`];
  if (focus.kind === 'arc') {
    const arc = story.arcs.find((a) => a.id === focus.id);
    return arc ? [`THE AUTHOR IS LOOKING AT: the arc "${arc.title}" (id ${arc.id}).`] : [];
  }
  if (focus.kind === 'act') {
    for (const arc of story.arcs) {
      const act = arc.acts.find((a) => a.id === focus.id);
      if (act) return [`THE AUTHOR IS LOOKING AT: act ${act.actNumber}, "${act.title}", of "${arc.title}" (id ${act.id}).`];
    }
    return [];
  }
  if (focus.kind === 'chapter') {
    const part = story.outline.find((p) => p.id === focus.id);
    if (!part) return [];
    return [
      `THE AUTHOR IS LOOKING AT: chapter ${part.partNumber}, "${part.title}" (id ${part.id}).`,
      ...(part.prose ? ['ITS PROSE SO FAR:', clip(part.prose, 6000)] : ['It has no prose yet.']),
    ];
  }
  if (focus.kind === 'outline') return ['THE AUTHOR IS LOOKING AT: the outline, the sequence of chapters.'];
  return [];
}

export function buildShapePrompt({ universe, story, index, focus, thread = [], message }) {
  const shape = story.shape ?? {};
  const themes = Array.isArray(shape.themes) ? shape.themes : [];
  return [
    'You are the author\'s collaborator, shaping a story with them from the top down: what it is about, how it',
    'moves, how it is laid out, then the chapters. The author may be vague; meet them there. Help them see the',
    'whole and decide what most needs refining next. Ground what you say in what is recorded below, and say',
    'plainly when something is a suggestion rather than canon.',
    '',
    'Reply with ONLY a JSON object:',
    '{"reply": "what you say, conversationally, a few sentences",',
    ' "options": null or {"title": "a short name for the set", "for": KIND, "targetId": "the id it applies to, when there is one",',
    '   "items": [{"label": "a short name", "gist": "one line on how it differs", "text": "the full text"}]}}',
    'Give options (two to four, genuinely different) when the author asks for ideas, options, alternatives or',
    'drafts, or when a choice is plainly the next step; otherwise options is null. KIND is one of:',
    ...Object.entries(OPTION_KINDS).map(([k, v]) => `  ${k}: ${v}`),
    'Each item\'s "text" is exactly what would be saved, written as that kind asks.',
    '',
    `THE UNIVERSE: ${universe.title}`,
    ...(said(universe.goal) ? [`WHAT IT IS FOR: ${clip(universe.goal, 1200)}`] : []),
    ...(universe.guardrails?.length ? ['IT IS HELD TO THESE:', ...universe.guardrails.map((r) => `  - ${said(r)}`)] : []),
    '',
    `THE STORY: ${story.title} (${story.type})`,
    `Seed: ${said(shape.seed) || '(none yet)'}`,
    `Premise: ${said(shape.premise) || said(story.description) || '(none yet)'}`,
    `Themes: ${themes.length ? themes.join('; ') : '(none yet)'}`,
    ...(story.arcs.length ? ['ARCS:'] : ['ARCS: (none yet)']),
    ...story.arcs.flatMap((arc) => [
      `  Arc "${arc.title}" (id ${arc.id}): ${clip(arc.throughline || arc.description, 600)}`,
      ...arc.acts.map((act) => `    Act ${act.actNumber}, "${act.title}" (id ${act.id}): ${clip(act.summary, 400)}${act.beats.length ? ` Beats: ${act.beats.map((b) => clip(b, 120)).join(' / ')}` : ''}`),
    ]),
    ...(story.outline.length ? ['OUTLINE:'] : ['OUTLINE: (no chapters yet)']),
    ...story.outline.map((p) => `  ${p.partNumber}. "${p.title}" (id ${p.id})${p.actLabel ? `, in ${p.actLabel}` : ', not placed in an act'}: ${clip(p.description, 300)}${p.proseLength ? ` [${p.proseLength} characters of prose]` : ' [no prose]'}`),
    ...(story.tellings.length > 1 ? [`TELLINGS: ${story.tellings.map((t) => `${t.title} (${t.type})`).join('; ')}`] : []),
    '',
    'EVERYTHING RECORDED IN THIS UNIVERSE, by name:',
    ...index.lines,
    '',
    ...focusLines(story, focus),
    ...(thread.length ? [
      '',
      'THE CONVERSATION SO FAR:',
      ...thread.slice(-12).map((t) => `${t.role === 'agent' ? 'You' : 'Author'}: ${clip(t.text, 1500)}`),
    ] : []),
    '',
    `THE AUTHOR SAYS: ${said(message)}`,
  ].join('\n');
}

/**
 * The agent's answer, as a reply and an optional set of options. An answer
 * that is not the JSON asked for is still an answer: it becomes the reply.
 */
export function readShapeAnswer(text) {
  const raw = String(text ?? '').trim();
  let parsed = null;
  try { parsed = extractJson(raw); } catch { parsed = null; }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.reply !== 'string') {
    return { reply: raw, options: null };
  }
  const o = parsed.options;
  const items = Array.isArray(o?.items)
    ? o.items.filter((i) => i && typeof i.text === 'string' && i.text.trim()).slice(0, 6).map((i, n) => ({
      label: said(i.label) || `Option ${String.fromCharCode(65 + n)}`,
      gist: said(i.gist),
      text: String(i.text).trim(),
    }))
    : [];
  const kind = Object.hasOwn(OPTION_KINDS, o?.for) ? o.for : 'none';
  return {
    reply: parsed.reply.trim(),
    options: items.length ? { title: said(o.title) || 'Options', for: kind, targetId: o.targetId ? String(o.targetId) : null, items } : null,
  };
}
