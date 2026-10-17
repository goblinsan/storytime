/**
 * The conversation in the universe's new view (docs/story-shaping-plan.md,
 * step 1): one conversation that follows what the author is looking at.
 *
 * The author asks in plain words about whatever is in view; the agent is given
 * that thing as it is recorded (and sees it, when it is a picture), the names
 * and ids of everything else in the universe, and the conversation so far. It
 * answers keeping apart what the records say, with where it found it, from
 * what it is suggesting, so the author always knows which is which.
 */
import { extractJson } from './canonAgent.js';

const said = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const clip = (v, n) => { const s = said(v); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/** What is in view, in words the agent can work from. */
function inViewLines(item, picturesShown) {
  if (!item) return ['NOTHING IN PARTICULAR IS IN VIEW: the author is looking at the universe as a whole.'];
  const head = `IN VIEW: the ${item.kind} "${item.name}" [${item.kind}:${item.id}]${item.detail ? ` (${clip(item.detail, 80)})` : ''}`;
  const lines = [head];
  if (picturesShown) {
    lines.push(`${picturesShown === 1 ? 'The picture is' : `${picturesShown} pictures are`} attached: look at ${picturesShown === 1 ? 'it' : 'them'} before answering, and say what you see when it matters.`);
  }
  if (item.written?.length) lines.push(...item.written.map((f) => `${f.label}: ${f.value}`));
  if (item.caption) lines.push(`Caption: ${clip(item.caption, 600)}`);
  if (item.subject) lines.push(`It is a picture of the ${item.subject.kind} "${item.subject.name}" [${item.subject.kind}:${item.subject.id}].`);
  if (item.ties?.length) lines.push('TIES:', ...item.ties.map((t) => `  - ${t.type.replace(/_/g, ' ')} ${t.other.name} [${t.other.kind}:${t.other.id}]${t.notes ? `: ${clip(t.notes, 200)}` : ''}`));
  if (item.parent) lines.push(`Inside: ${item.parent.name}`);
  if (item.inside?.length) lines.push(`Inside it: ${item.inside.map((x) => x.name).join('; ')}`);
  if (item.events?.length) lines.push(`Events: ${item.events.map((x) => x.name).join('; ')}`);
  if (item.mentionedIn?.length) lines.push(`Mentioned in: ${item.mentionedIn.map((m) => `${m.title} (${m.chapters} chapter${m.chapters === 1 ? '' : 's'})`).join('; ')}`);
  if (item.kind === 'story') {
    if (item.seed) lines.push(`Seed: ${item.seed}`);
    if (item.premise) lines.push(`Premise: ${clip(item.premise, 1500)}`);
    if (item.decisions?.length) lines.push('THE AUTHOR HAS DECIDED:', ...item.decisions.map((d) => `  - ${d}`));
    if (item.openQuestions?.length) lines.push('OPEN QUESTIONS:', ...item.openQuestions.map((q) => `  - ${q.text ?? q}`));
    if (item.chapters?.length) lines.push('CHAPTERS:', ...item.chapters.map((c) => `  ${c.number ?? '-'}. ${c.title}${c.description ? `: ${clip(c.description, 240)}` : ''}${c.proseLength ? '' : ' [no prose yet]'}`));
  }
  if (item.kind === 'chapter') {
    lines.push(`In the story "${item.story.name}" [story:${item.story.id}]${item.act ? `, ${item.act}` : ''}.`);
    if (item.summary) lines.push(`What happens: ${clip(item.summary, 1200)}`);
    lines.push(item.prose ? `ITS PROSE:\n${clip(item.prose, 9000)}` : 'It has no prose yet.');
  }
  return lines;
}

export function buildViewPrompt({ universe, index, item, picturesShown = 0, subject = null, mentions = [], namesakes = [], short = null, thread = [], message }) {
  return [
    'You are the author\'s collaborator on a story universe. The author is looking at something in it and talking',
    'it over with you, one conversation that follows whatever they look at. Help them see their world, find what',
    'is interesting in it, and decide what to make of it. Be specific and grounded.',
    '',
    'Reply with ONLY a JSON object:',
    '{"written": "what the records say that bears on the question, in a few sentences, quoting short phrases; or say plainly that nothing is recorded",',
    ' "sources": [{"kind": "place", "id": "the id in square brackets below"}],',
    ' "new": "your own ideas, inferences and suggestions: everything that is not in the records; empty if none",',
    ' "options": [{"label": "a short name", "text": "one or two sentences"}],',
    ' "ask": "a question back, only when you cannot tell what the author means; otherwise empty",',
    ' "next": "the message the author is most likely to want to send next, in their own voice, under 15 words; empty if nothing stands out"}',
    'Never put an invented detail in "written". When the records do not answer what the author asks about their',
    'world, say so in "written", then offer two to four genuinely different possibilities in "options", each built',
    'on something that is recorded (say what), unless the author only wanted the facts. Options are possibilities in',
    'the world itself (what the thing could be, what could have happened), bold and specific, not advice about the',
    'record or the picture. When records disagree with',
    'each other about it, say so in "written": it may be a twist the author wants. Use the ids exactly as given.',
    'You are shown the thing in view, the records found that mention it, and of everything else only names (and',
    'characters\' roles). When you find nothing, say that nothing you were shown says so, and point to any record',
    'whose name or role suggests it holds the answer, in "sources", rather than inventing a rival to it.',
    '',
    `THE UNIVERSE: ${universe.title}`,
    ...(said(universe.description) ? [`What it is: ${clip(universe.description, 800)}`] : []),
    ...(said(universe.goal) ? [`What it is for: ${clip(universe.goal, 1000)}`] : []),
    ...(Array.isArray(universe.guardrails) && universe.guardrails.length ? [
      'It is held to these guardrails. They govern what gets written into its prose and records; in this',
      'conversation the author is present and deciding, so you may propose new things to them, in "new" and',
      '"options", saying when one would add something to the record, so the author can choose:',
      ...universe.guardrails.map((r) => `  - ${said(r)}`),
    ] : []),
    '',
    'EVERYTHING RECORDED, by kind, name (a character\'s role) and [kind:id]:',
    ...index.filter(({ rows }) => rows.length).map(({ kind, rows }) => `${kind}: ${rows.map((r) => `${clip(r.name, 70)}${said(r.detail) ? ` (${clip(r.detail, 60)})` : ''} [${kind}:${r.id}]`).join('; ')}`),
    '',
    ...inViewLines(item, picturesShown),
    ...(subject ? ['', `WHAT IS RECORDED ABOUT WHAT THE PICTURE SHOWS, the ${subject.word} ${subject.name}:`, ...subject.fields.map((f) => `${f.label}: ${f.value}`)] : []),
    ...(namesakes.length ? [
      '',
      `OTHERS ALSO CALLED ${short}: ${namesakes.map((n) => `${clip(n.name, 70)}${said(n.role) ? ` (${clip(n.role, 60)})` : ''} [character:${n.id}]`).join('; ')}.`,
      `A record that says only "${short}" may mean any of them: when one bears on the question, say which you think it means`,
      'and why, or that the records do not settle it. That is a question of continuity the author will want to decide.',
    ] : []),
    ...(mentions.length ? [
      '',
      'OTHER RECORDS THAT MENTION IT. Read them before answering: one may hold the detail that answers the question',
      '(something said in passing about it), or contradict another record, which is worth raising.',
      ...mentions.map((m) => `  - the ${m.kind} "${m.name}" [${m.kind}:${m.id}]${m.appearsIn?.length ? ` (in ${m.appearsIn.join(', ')})` : ''}${m.maybe ? ` (says only "${m.maybe}")` : ''}: ${m.excerpt}`),
    ] : []),
    ...(thread.length ? [
      '',
      'THE CONVERSATION SO FAR:',
      ...thread.slice(-12).map((t) => `${t.role === 'agent' ? 'You' : 'Author'}${t.about ? ` (about ${t.about})` : ''}: ${clip(t.text, 1500)}`),
    ] : []),
    '',
    `THE AUTHOR SAYS: ${said(message)}`,
  ].join('\n');
}

/**
 * The agent's answer: what is written (with only sources that exist in this
 * universe, named), what is new, options, and a question back. An answer that
 * is not the JSON asked for is kept, as something new it said.
 */
export function readViewAnswer(text, known = new Map()) {
  const raw = String(text ?? '').trim();
  let parsed = null;
  try { parsed = extractJson(raw); } catch { parsed = null; }
  if (!parsed || typeof parsed !== 'object' || (typeof parsed.written !== 'string' && typeof parsed.new !== 'string')) {
    return { written: '', sources: [], new: raw, options: [], ask: '', next: '' };
  }
  const seen = new Set();
  const sources = (Array.isArray(parsed.sources) ? parsed.sources : [])
    .map((s) => ({ kind: String(s?.kind ?? ''), id: String(s?.id ?? '') }))
    .filter((s) => known.has(`${s.kind}:${s.id}`) && !seen.has(`${s.kind}:${s.id}`) && seen.add(`${s.kind}:${s.id}`))
    .map((s) => ({ ...s, name: known.get(`${s.kind}:${s.id}`) }));
  const options = (Array.isArray(parsed.options) ? parsed.options : [])
    .filter((o) => o && typeof o.text === 'string' && o.text.trim()).slice(0, 4)
    .map((o, i) => ({ label: said(o.label) || `Option ${String.fromCharCode(65 + i)}`, text: o.text.trim() }));
  return {
    written: typeof parsed.written === 'string' ? parsed.written.trim() : '',
    sources,
    new: typeof parsed.new === 'string' ? parsed.new.trim() : '',
    options,
    ask: typeof parsed.ask === 'string' ? parsed.ask.trim() : '',
    next: typeof parsed.next === 'string' ? clip(parsed.next, 160) : '',
  };
}
