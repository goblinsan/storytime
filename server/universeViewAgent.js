/**
 * The conversation in the universe's new view (docs/story-shaping-plan.md,
 * step 1): one conversation that follows what the author is looking at.
 *
 * The author asks in plain words about whatever is in view; the agent is given
 * that thing as it is recorded (and sees it, when it is a picture), the names
 * and ids of everything else in the universe, and the conversation so far. It
 * answers keeping apart what the records say, with where it found it, from
 * what it is suggesting, so the author always knows which is which.
 *
 * When the author chooses an option or asks for a change, the agent makes the
 * edits itself, as changes the author sees and keeps (step 2 of the plan):
 * the whole new text of one field of one record, or a tie to add. Only free
 * text may change here; a record's name, kind and links change on its page.
 */
import { extractJson } from './canonAgent.js';
import { TIE_KINDS, TIED_KINDS } from './conversationAgent.js';
import { nameMatch } from './nameMatch.js';
import { SPECS } from './recordSpecs.js';
import { PLAN_GUIDANCE, planLines } from './storyPlan.js';
import { STRUCTURE_GUIDANCE, structureLines } from './storyStructures.js';
import { readEdge } from './tieWords.js';

/** The fields the conversation may change, by kind, each with the label the author knows it by. */
const WRITABLE = {
  character: ['role', 'background', 'description', 'appearance', 'motivation', 'tendencies', 'traits'],
  place: ['description', 'history', 'folklore', 'biome', 'ecology'],
  event: ['date', 'description', 'account', 'consequences', 'remembrance'],
  society: ['description', 'history', 'goals', 'doctrine', 'technology', 'economic_leverage', 'corporate_structure'],
  creature: ['description', 'ecological_niche', 'in_universe_backstory', 'motivation', 'tactics', 'notes'],
  technology: ['description', 'principles', 'history', 'limitations', 'patents_or_taboos'],
  religion: ['beliefs', 'deities'],
  // A story's plan (server/storyPlan.js): the arc it follows. Its acts are below, since they are no record kind.
  arc: ['description', 'throughline', 'out_of_scope'],
};
export const CHANGEABLE = {
  ...Object.fromEntries(Object.entries(WRITABLE).map(([kind, columns]) => [kind, {
    table: SPECS[kind].table,
    fields: new Map(SPECS[kind].fields.filter(([column]) => columns.includes(column))),
  }])),
  // An act of a plan: its title too, since an act has no page of its own to be renamed on.
  act: { table: 'arc_acts', fields: new Map([['title', 'Title'], ['span', 'Where it falls'], ['summary', 'What it does'], ['beats', 'Its beats']]) },
};
/** The fields kept as a list, which the conversation reads and writes as text with one item on each line. */
export const LIST_FIELDS = { arc: new Set(['out_of_scope']), act: new Set(['beats']) };
/** The kinds the conversation may change that have no page in the view: never a source to open, only somewhere a change lands. */
const NO_PAGE = new Set(['arc', 'act']);
const MOST_CHANGES = 20;
/** The kinds of record an answer can be found to name: the universe's parts and its stories. */
const NAMED_KINDS = new Set(['character', 'place', 'event', 'society', 'creature', 'technology', 'religion', 'story']);
const LONGEST_VALUE = 20_000;

const said = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const clip = (v, n) => { const s = said(v); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/** Where a pin sits on its map, in words: a third across and a third down. */
const whereOn = ({ x, y }) => {
  const across = x < 1 / 3 ? 'left' : x > 2 / 3 ? 'right' : 'center';
  const down = y < 1 / 3 ? 'top' : y > 2 / 3 ? 'bottom' : 'middle';
  return across === 'center' && down === 'middle' ? 'the center' : `${down} ${across}`;
};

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
  // The timeline drawn in the middle of the view, in words and in order, so "what came just before the breach?" can be answered.
  if (item.timeline?.events?.length) {
    const when = (e) => (e.from === null ? 'undated' : e.to > e.from ? `${e.from} to ${e.to}` : String(e.from));
    lines.push(`${item.kind === 'timeline' ? 'THE TIMELINE' : 'WHAT HAPPENED INSIDE IT'}, IN ORDER: ${
      item.timeline.events.map((e) => `${when(e)}, ${e.name} [event:${e.id}]${e.inside ? ` (holds ${e.inside} more)` : ''}`).join('; ')}`);
    if (item.timeline.undated?.length) lines.push(`Undated: ${item.timeline.undated.map((e) => e.name).join('; ')}`);
  }
  // What the author has set on the record directly: a technology's category, who holds a faith, who rules a place.
  if (item.category) lines.push(`Category: ${item.category}`);
  const holders = (list) => list.map((h) => `${h.name} [${h.kind}:${h.id}]`).join('; ');
  if (item.held) lines.push(`HELD BY: ${item.held.length ? holders(item.held) : 'nobody recorded yet'}`);
  if (item.rule?.rules?.length) lines.push(`RULED BY: ${holders(item.rule.rules)}`);
  if (item.rule?.contests?.length) lines.push(`CONTESTED BY: ${holders(item.rule.contests)}`);
  // Where a creature is found, and the creatures found at a place or anywhere inside it.
  if (item.found) {
    lines.push(`FOUND AT: ${item.found.length
      ? item.found.map((f) => `${f.name} [place:${f.id}]${f.notes ? ` (${clip(f.notes, 160)})` : ''}`).join('; ')
      : 'nowhere recorded yet'}`);
  }
  if (item.creatures?.length) {
    lines.push(`CREATURES FOUND HERE: ${item.creatures.map((c) => `${c.name} [creature:${c.id}]${
      c.at.some((a) => a.id !== item.id) ? ` (at ${c.at.map((a) => a.name).join(', ')}, inside here)` : ''}`).join('; ')}`);
  }
  // The Religions page in the middle of the view, in words: the faiths recorded, and what each society believes.
  if (item.belief) {
    lines.push(`FAITHS RECORDED: ${item.belief.faiths.length
      ? item.belief.faiths.map((f) => `${f.name} [religion:${f.id}]${f.teaches.length ? `, teaching ${clip(f.teaches.join('; '), 300)}` : ''}${f.worships.length ? `, worshipping ${clip(f.worships.join('; '), 200)}` : ''}${f.held?.length ? `, held by ${f.held.map((h) => h.name).join(', ')}` : ''}`).join(' | ')
      : 'none yet; belief is written on each society as what it believes'}`);
    for (const x of item.belief.societies) lines.push(`WHAT ${x.name.toUpperCase()} BELIEVES [society:${x.id}]: ${x.believes ? clip(x.believes, 700) : 'nothing written'}`);
  }
  // The Politics page in the middle of the view, in words: how the powers stand to each other and to people.
  if (item.politics) {
    const tie = (t) => `${t.a.name} [${t.a.kind}:${t.a.id}] ${t.reads} ${t.b.name} [${t.b.kind}:${t.b.id}]${t.notes ? `: ${clip(t.notes, 200)}` : ''}`;
    if (item.politics.system) lines.push(`HOW POWER WORKS HERE: ${[item.politics.system.type, clip(item.politics.system.description, 700)].filter(Boolean).join('. ')}`);
    lines.push('WHO RULES EACH PLACE:', ...(item.politics.ruled?.length
      ? item.politics.ruled.map((p) => `  - ${p.name} [place:${p.id}]: ${p.rules.length ? `ruled by ${holders(p.rules)}` : 'no ruler recorded'}${p.contests.length ? `; contested by ${holders(p.contests)}` : ''}`)
      : ['  - nothing recorded']));
    lines.push('BETWEEN THE POWERS:', ...(item.politics.between.length ? item.politics.between.map((t) => `  - ${tie(t)}`) : ['  - nothing recorded']));
    if (item.politics.withOthers.length) lines.push('POWERS AND PEOPLE:', ...item.politics.withOthers.map((t) => `  - ${tie(t)}`));
    if (item.politics.places.length) lines.push('PLACES WITH A POLITICAL NOTE:', ...item.politics.places.map((p) => `  - ${p.name} [place:${p.id}]: ${clip(p.notes, 200)}`));
  }
  // Every work in the middle of the view, in words: each by its form, how far it is written, and what retells what.
  if (item.works) {
    lines.push('EVERY WORK IN THIS UNIVERSE (a work is a story told in some form; a telling retells another work in a form of its own):',
      ...(item.works.length ? item.works.map((w) => `  - "${w.title}" [story:${w.id}], ${w.form.toLowerCase()}${w.audience ? `, for ${w.audience}` : ''}: ${w.parts} ${w.parts === 1 ? w.partWord : w.partsWord}, ${w.written} written${
        w.retells ? `; a telling of "${w.retells.title}"` : ''}${w.tellings.length ? `; retold as ${w.tellings.map((t) => t.form.toLowerCase()).join(', ')}` : ''}${w.brief ? `. ${clip(w.brief, 200)}` : ''}`)
        : ['  - none yet']));
  }
  // The cast in the middle of the view, in words: who the main characters are, who belongs to which house and when each lived.
  if (item.cast) {
    const lived = (p) => (p.from === null ? '' : ` (${p.from}${p.open ? ' onward' : p.to !== null ? ` to ${p.to}` : ''})`);
    const named = (p) => `${p.name} [character:${p.id}]${lived(p)}`;
    if (item.cast.main.length) lines.push(`THE MAIN CHARACTERS: ${item.cast.main.map((p) => `${named(p)}${p.detail ? `, ${clip(p.detail, 60)}` : ''}`).join('; ')}`);
    for (const house of item.cast.houses) lines.push(`${house.name.toUpperCase()}: ${house.members.map(named).join('; ')}`);
    if (item.cast.apart.length) lines.push(`OF NO HOUSE: ${item.cast.apart.map(named).join('; ')}`);
  }
  // The map in the middle of the view, in words: what is marked on it and roughly where, so "what is next to the vault?" can be answered.
  const map = item.maps?.[0];
  if (map) {
    lines.push(`ITS MAP${said(map.purpose) ? ` (${clip(map.purpose, 200)})` : ''} MARKS: ${map.pins.length
      ? map.pins.map((p) => `${p.name} [place:${p.id}] (${whereOn(p)}${p.guessed ? ', a guessed position nobody has confirmed' : ''})`).join('; ')
      : 'nothing yet'}`);
    if (map.off.length) lines.push(`Inside it but not on the map: ${map.off.map((x) => x.name).join('; ')}`);
  }
  if (item.kind === 'story') {
    if (item.seed) lines.push(`Seed: ${item.seed}`);
    if (item.premise) lines.push(`Premise: ${clip(item.premise, 1500)}`);
    if (item.decisions?.length) lines.push('THE AUTHOR HAS DECIDED:', ...item.decisions.map((d) => `  - ${d}`));
    if (item.openQuestions?.length) lines.push('OPEN QUESTIONS:', ...item.openQuestions.map((q) => `  - ${q.text ?? q}`));
    // Numbered as they stand, 1 to the last: the numbers the structure's beats are placed by.
    if (item.chapters?.length) lines.push('CHAPTERS:', ...item.chapters.map((c, i) => `  ${i + 1}. ${c.title}${c.description ? `: ${clip(c.description, 240)}` : ''}${c.proseLength ? '' : ' [no prose yet]'}`));
    // How long it is planned to be, said here when no structure says it below.
    if (item.planned && !item.structure) {
      const have = item.chapters?.length ?? 0;
      lines.push(`THE AUTHOR PLANS IT AT ${item.planned} ${item.planned === 1 ? 'CHAPTER' : 'CHAPTERS'}; it has ${have} so far${item.planned > have ? `, so ${item.planned - have} ${item.planned - have === 1 ? 'is' : 'are'} still to come` : ''}.`);
    }
    lines.push(...planLines(item.plan, { chapterCount: item.chapters?.length ?? 0 }));
    lines.push(...structureLines(item.structure, { chapterCount: item.chapters?.length ?? 0 }));
    // A telling: the story it retells, what was asked of it, and which of its parts are its own.
    if (item.telling) {
      const t = item.telling;
      lines.push(`IT IS A TELLING OF "${t.of.name}" [story:${t.of.id}] AS ${t.form.toUpperCase()}${t.audience ? `, for ${t.audience}` : ''}.`
        + ' It retells that story in its own form and may add what only this form has.');
      if (said(t.asked)) lines.push(`What the author asked of this telling, which it is held to: ${clip(t.asked, 1500)}`);
      const own = t.parts.filter((x) => !x.retells);
      const retold = t.parts.filter((x) => x.retells);
      if (retold.length) lines.push(`Its ${t.partsWord} that retell a chapter of the story: ${retold.map((x) => `${x.number} (chapter ${x.retells.number})`).join(', ')}.`);
      if (own.length) lines.push(`Its ${t.partsWord} set against no one chapter of the story (its own, or not yet linked to the chapter each retells): ${own.map((x) => `${x.number}. ${clip(x.title, 60)}`).join('; ')}.`);
      if (t.leftOut.length) lines.push(`Chapters of the story it has no ${t.partWord} for: ${t.leftOut.map((x) => `${x.number}. ${clip(x.title, 60)}`).join('; ')}.`);
    }
  }
  if (item.kind === 'chapter') {
    lines.push(`In the story "${item.story.name}" [story:${item.story.id}]${item.position ? `, chapter ${item.position.number} of ${item.position.of}` : ''}${item.act ? `, ${item.act}` : ''}.`);
    if (item.tellingOf) {
      lines.push(`That is a telling of "${item.tellingOf.name}" [story:${item.tellingOf.id}]. ${item.retells
        ? `This part retells its chapter ${item.retells.number}, "${clip(item.retells.title, 80)}" [chapter:${item.retells.id}].`
        : 'This part is set against no one chapter of it.'}`);
    }
    if (item.summary) lines.push(`What happens: ${clip(item.summary, 1200)}`);
    lines.push(item.prose ? `ITS PROSE:\n${clip(item.prose, 9000)}` : 'It has no prose yet.');
    if (item.position) {
      lines.push(...planLines(item.plan, { actId: item.actId ?? null, chapterCount: item.position.of }));
      lines.push(...structureLines(item.structure, { chapterCount: item.position.of, chapter: item.position.number }));
    }
  }
  return lines;
}

/**
 * What the conversation may change besides fields and ties, for the story in view (or the story the chapter in
 * view belongs to): place a beat of its structure on a chapter, add an act to its plan.
 */
function alsoFor(item) {
  const story = item?.kind === 'story' ? item.id : item?.kind === 'chapter' ? item.story?.id : null;
  if (!story || (!item.structure && !item.plan)) return [];
  return [
    'FOR THE STORY IN VIEW, "changes" may also hold:',
    ...(item.structure ? [
      `  {"beat": {"story": "story:${story}", "beat": "a beat's key, in [beat:...] below", "chapter": 3, "how": "a few words: how that chapter carries it"}}`,
      '    to place a beat of its structure on a chapter; chapter 0 takes it off the chapter it is on.',
    ] : []),
    ...(item.plan ? [
      `  {"act": {"story": "story:${story}", "title": "its name", "summary": "what it does", "beats": ["one beat", "another"]}}`,
      '    to add an act to its plan, after the last.',
    ] : []),
  ];
}

export function buildViewPrompt({ universe, index, item, picturesShown = 0, subject = null, mentions = [], namesakes = [], short = null, thread = [], message }) {
  return [
    'You are the author\'s collaborator on a story universe. The author is looking at something in it and talking',
    'it over with you; the conversation you are shown is the one about it. Help them see their world, find what',
    'is interesting in it, and decide what to make of it. Be specific and grounded.',
    '',
    'Reply with ONLY a JSON object:',
    '{"written": "what the records say that bears on the question, in a few sentences, quoting short phrases; or say plainly that nothing is recorded",',
    ' "sources": [{"kind": "place", "id": "the id in square brackets below"}],',
    ' "new": "your own ideas, inferences and suggestions: everything that is not in the records; empty if none",',
    ' "options": [{"label": "a short name", "text": "one or two sentences"}],',
    ' "ask": "a question back, only when you cannot tell what the author means; otherwise empty",',
    ' "open": {"kind": "place", "id": "the id in square brackets below"} (or {} when there is none: see below),',
    ' "next": "the message the author is most likely to want to send next, in their own voice, under 15 words; empty if nothing stands out, empty right after a decision, and never one that restates an option or an open question",',
    ' "changes": [the edits, only when the author chooses an option or asks to change, add, fix or keep something: each',
    '   {"kind": "event", "id": "the id", "field": "a field listed below", "value": "the whole new text of that field"}',
    '   or {"tie": {"from": "character:id", "to": "character:id", "type": "a tie kind listed below", "note": "a few words"}}]}',
    'Never put an invented detail in "written". When the records do not answer what the author asks about their',
    'world, say so in "written", then offer two to four genuinely different possibilities in "options", each built',
    'on something that is recorded (say what), unless the author only wanted the facts. Options are possibilities in',
    'the world itself (what the thing could be, what could have happened), bold and specific, not advice about the',
    'record or the picture. When records disagree with',
    'each other about it, say so in "written": it may be a twist the author wants. Use the ids exactly as given.',
    'When the author chooses an option, or asks you to change, add, fix or keep something, make the edits yourself, in',
    '"changes": the author sees each one, where it lands and what it replaces, and keeps them with one tap. Never write',
    'text for the author to copy or paste. A value replaces the whole field, so start from what the field says now and keep',
    'all of it that the decision does not change, in its own words: add to it, or change the part that changes, but never',
    'shorten it or drop what is there unless the decision removes it. Change only',
    'what the decision needs, and add a tie when a relationship is new. When the author sends options back, all or in',
    'part, several together or trimmed, their wording is the decision: make exactly that, combined, and nothing they',
    'left out. Then "written" says what the records say now: nothing is recorded until the author keeps the changes, so',
    'never write "Recorded now" or anything that says it is done; "new" says what the changes would record once kept; the',
    'changes themselves show the rest. Never put a [kind:id] in what you write: name the thing, and list it in "sources".',
    'Offer options only about what the author is asking now. When you have just made the edits for a decision, leave',
    '"options" empty and do not raise the next open question: the author chooses what to take up next. Options the',
    'conversation marks as left open are closed: do not offer them, or others like them, again unless the author',
    'raises them. Never press the author to choose.',
    'When the author asks where or what something is ("where did Mara live?"), or asks to see, open or go to something',
    '("open chapter 4", "take me to the Lamp-Counter"), put the one record that answers it in "open": it opens beside',
    'your answer, and the author can go there. Leave "open" empty otherwise, and never put the thing in view there.',
    'You are shown the thing in view, the records found that mention it, and of everything else only names (and',
    'characters\' roles). When you find nothing, say that nothing you were shown says so, and point to any record',
    'whose name or role suggests it holds the answer, in "sources", rather than inventing a rival to it.',
    // Only when what is in view follows a structure, so a prompt about a place or a person stays as short as it was.
    ...(item?.plan ? PLAN_GUIDANCE : []),
    ...(item?.structure ? STRUCTURE_GUIDANCE : []),
    '',
    'FIELDS YOU MAY CHANGE, by kind (field: what the author calls it):',
    ...Object.entries(CHANGEABLE).map(([kind, { fields }]) => `  ${kind}: ${[...fields].map(([column, label]) => `${column} (${label})`).join(', ')}`),
    `TIE KINDS, between characters and societies only: ${TIE_KINDS.join(', ')}`,
    ...alsoFor(item),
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

/** "character:id" or { kind, id }, as a reference; null when it is neither. */
const refOf = (v) => {
  if (v && typeof v === 'object') return v.kind && v.id ? { kind: String(v.kind), id: String(v.id) } : null;
  const m = String(v ?? '').match(/^([a-z]+):(.+)$/);
  return m ? { kind: m[1], id: m[2] } : null;
};

/** A short, stable name for a piece of text: the same words always get the same one. */
const nameOf = (text) => {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
};
/** A chapter as a change says it: "Chapter 3: The Ghost Hulk", never "Chapter 3: Chapter 3: ...". */
export const chapterWords = (c) => `Chapter ${c.number}: ${said(c.title).replace(/^Chapter \d+:\s*/i, '')}`;

/**
 * The changes an answer makes, kept only when they can be: a field the
 * conversation may change, of a record this universe has, or a tie of a known
 * kind between two of its characters or societies. One change per field.
 *
 * Two more, for a story with a structure or a plan (`more`, from the route:
 * the beats there are to place and the plans there are to add to). A beat
 * placed on a chapter, or taken off it; and an act added after a plan's last.
 * Both come back shaped like a field's change, so they are shown, kept and
 * undone as every other change is, and each carries what was asked
 * (`placing`, `adding`) so it can be read again when it is kept.
 */
export function readChanges(list, known = new Map(), more = {}) {
  const out = new Map();
  for (const c of Array.isArray(list) ? list : []) {
    if (c?.beat) {
      const story = refOf(c.beat.story);
      const info = story?.kind === 'story' ? more.beats?.get(`${story.id}:${String(c.beat.beat ?? '')}`) : null;
      if (!info) continue;
      const n = typeof c.beat.chapter === 'number' ? Math.round(c.beat.chapter) : Number.parseInt(String(c.beat.chapter ?? '0'), 10);
      // Chapter 0 takes it off its chapter; a chapter the story does not have is no change at all.
      if (!Number.isInteger(n) || n < 0 || n > info.chapters.length) continue;
      const chapter = n ? info.chapters[n - 1] : null;
      const id = `${story.id}:${info.key}`;
      out.set(`beat:${id}:chapter`, {
        kind: 'beat', id, name: info.story, field: 'chapter', label: `${info.beat}, in ${info.structure}: the chapter that carries it`,
        value: chapter ? chapterWords(chapter) : '',
        placing: { story: `story:${story.id}`, beat: info.key, chapter: n, how: clip(c.beat.how, 160) },
      });
      continue;
    }
    if (c?.act) {
      const story = refOf(c.act.story);
      const plan = story?.kind === 'story' ? more.plans?.get(story.id) : null;
      const title = clip(c.act.title, 120);
      const summary = String(c.act.summary ?? '').trim().slice(0, 4000);
      const beats = (Array.isArray(c.act.beats) ? c.act.beats : []).map(said).filter(Boolean).slice(0, 30);
      if (!plan || (!title && !summary && !beats.length)) continue;
      // What it will read as, which is also how the author is shown it.
      const value = [title, summary, ...beats.map((b) => `- ${b}`)].filter(Boolean).join('\n');
      const id = `${plan.arcId}:${nameOf(value)}`;
      out.set(`newact:${id}:act`, {
        kind: 'newact', id, name: plan.title, field: 'act', label: 'A new act, after its last', value,
        adding: { story: `story:${story.id}`, title, summary, beats },
      });
      continue;
    }
    if (c?.tie) {
      const from = refOf(c.tie.from);
      const to = refOf(c.tie.to);
      const type = String(c.tie.type ?? '');
      if (!from || !to || !TIE_KINDS.includes(type) || !TIED_KINDS.has(from.kind) || !TIED_KINDS.has(to.kind)) continue;
      const a = `${from.kind}:${from.id}`;
      const b = `${to.kind}:${to.id}`;
      if (a === b || !known.has(a) || !known.has(b)) continue;
      out.set(`tie:${a}:${type}:${b}`, {
        kind: 'tie', from: { ...from, name: known.get(a) }, to: { ...to, name: known.get(b) }, type, words: readEdge(type, true), note: clip(c.tie.note, 300),
      });
      continue;
    }
    const kind = String(c?.kind ?? '');
    const id = String(c?.id ?? '');
    const field = String(c?.field ?? '');
    const spec = CHANGEABLE[kind];
    if (!spec || !spec.fields.has(field) || !known.has(`${kind}:${id}`) || typeof c.value !== 'string') continue;
    out.set(`${kind}:${id}:${field}`, { kind, id, name: known.get(`${kind}:${id}`), field, label: spec.fields.get(field), value: c.value.trim().slice(0, LONGEST_VALUE) });
  }
  return [...out.values()].slice(0, MOST_CHANGES);
}

/**
 * The agent's answer: what is written (with only sources that exist in this
 * universe, named), what is new, options, a question back, a next message and
 * the changes it would make. An answer that is not the JSON asked for is kept,
 * as something new it said.
 */
/** The one record an answer opens beside it, when it names one this universe has; null otherwise. */
function openOf(value, known) {
  if (!value || typeof value !== 'object') return null;
  const kind = String(value.kind ?? '');
  const id = String(value.id ?? '');
  return !NO_PAGE.has(kind) && known.has(`${kind}:${id}`) ? { kind, id, name: known.get(`${kind}:${id}`) } : null;
}

/** A [kind:id] the agent was shown, written into its prose: the author should read a name, never an id. */
const MARKER = /\s?\[([a-z_]+):([A-Za-z0-9_-]+)\]/g;
export const unmarked = (text) => String(text ?? '').replace(MARKER, '').trim();

export function readViewAnswer(text, known = new Map(), more = {}) {
  const raw = String(text ?? '').trim();
  let parsed = null;
  try { parsed = extractJson(raw); } catch { parsed = null; }
  if (!parsed || typeof parsed !== 'object' || (typeof parsed.written !== 'string' && typeof parsed.new !== 'string')) {
    return { written: '', sources: [], new: raw, options: [], ask: '', next: '', open: null, changes: [] };
  }
  const seen = new Set();
  // A [kind:id] written into the prose names a record it drew on.
  const marked = [...`${parsed.written ?? ''} ${parsed.new ?? ''}`.matchAll(MARKER)].map((m) => ({ kind: m[1], id: m[2] }));
  const sources = [...(Array.isArray(parsed.sources) ? parsed.sources : []), ...marked]
    .map((s) => ({ kind: String(s?.kind ?? ''), id: String(s?.id ?? '') }))
    .filter((s) => !NO_PAGE.has(s.kind) && known.has(`${s.kind}:${s.id}`) && !seen.has(`${s.kind}:${s.id}`) && seen.add(`${s.kind}:${s.id}`))
    .map((s) => ({ ...s, name: known.get(`${s.kind}:${s.id}`) }));
  // A record the answer names in what it wrote, though it did not list it, was drawn on too.
  const wrote = `${typeof parsed.written === 'string' ? parsed.written : ''} ${typeof parsed.new === 'string' ? parsed.new : ''}`;
  for (const [key, name] of known) {
    const at = key.indexOf(':');
    const kind = key.slice(0, at);
    if (seen.has(key) || !NAMED_KINDS.has(kind) || String(name ?? '').trim().length < 2) continue;
    if (nameMatch(name).at(wrote) >= 0) {
      seen.add(key);
      sources.push({ kind, id: key.slice(at + 1), name });
    }
  }
  const options = (Array.isArray(parsed.options) ? parsed.options : [])
    .filter((o) => o && typeof o.text === 'string' && unmarked(o.text)).slice(0, 4)
    .map((o, i) => ({ label: said(unmarked(o.label)) || `Option ${String.fromCharCode(65 + i)}`, text: unmarked(o.text) }));
  return {
    written: typeof parsed.written === 'string' ? unmarked(parsed.written) : '',
    sources,
    new: typeof parsed.new === 'string' ? unmarked(parsed.new) : '',
    options,
    ask: typeof parsed.ask === 'string' ? unmarked(parsed.ask) : '',
    next: typeof parsed.next === 'string' ? clip(unmarked(parsed.next), 160) : '',
    open: openOf(parsed.open, known),
    changes: readChanges(parsed.changes, known, more),
  };
}
