/**
 * Composing a work, and deciding what it is made of.
 *
 * Two different questions, asked differently.
 *
 * WHAT A WORK IS MADE OF proposes RECORDS -- the parts of a work, in order --
 * and each becomes a real part once somebody accepts it. It is handed the
 * work's premise, the parts it already has (so it proposes what is missing
 * rather than repeating them), the arcs of this universe (which are the shapes
 * a telling here already takes), and the cast and chronicle.
 *
 * COMPOSING A PART writes prose, and prose is continuous or it is nothing. So a
 * part is handed its place: the work it belongs to and that work's premise,
 * where the previous part ENDS -- its last lines, not its summary, because the
 * next sentence has to follow from the last one -- and what the next part is
 * meant to be, so this one arrives there instead of somewhere else.
 */
import { extractJson } from './canonAgent.js';
import { audienceOf, formOf, isPlated } from './workForms.js';

export const WORK_CANON_REQUEST = 'work_canon_request';
export const WORK_PARTS_REQUEST = 'work_parts_request';
export const WORK_PANELS_REQUEST = 'work_panels_request';
export const WORK_PLATES_REQUEST = 'work_plates_request';
export const PANEL_IMAGE_REQUEST = 'panel_image_request';

const said = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function fieldNotes(isPart, type) {
  const form = formOf(type);
  return {
    description: isPart
      ? 'what happens in this part, as a short paragraph: the beats in order, and '
        + 'where it leaves things for the part after it'
      : 'what this work is, in two or three sentences: whose story it is, what is at '
        + 'stake, and what shape it takes',
    // What a part of this form IS: prose for a story, a comic script of pages
    // and panels for a graphic novel, and so on (workForms.js).
    content: form.content,
    // The style is the whole work's, never a part's.
    ...(isPart ? {} : {
      imageStyle: `the style every picture made for this work is drawn in, as a prompt for an image model: medium, line and inking, color and light, mood and level of detail, suited to ${form.label} and to its audience. One paragraph of style alone -- no people, places or events`,
      imageStyleNegative: 'what no picture for this work should look like, as a short comma-separated negative prompt for an image model',
    }),
  };
}

function context({
  work, chain, before, after, children, cast, refs, arcs, direction, brief, arc, act,
  form, audience, source, adaptationNote,
}) {
  return [
    ...(direction?.persistentGoal?.trim() ? [`WHAT THIS UNIVERSE IS FOR: ${direction.persistentGoal.trim()}`, ''] : []),
    ...(direction?.guardrails?.length ? [
      'YOU ARE HELD TO THESE. They are not preferences:',
      ...direction.guardrails.map((rule) => `  - ${rule}`),
      '',
    ] : []),
    // What the work is and who it is for, before anything about what happens
    // in it: a graphic novel for a PG-13 reader is written differently from
    // the first line.
    ...(form ? [`THE FORM: ${formOf(form).label}, told in ${formOf(form).parts}.`] : []),
    ...(audienceOf(audience) ? [`THE AUDIENCE: ${audienceOf(audience).label}. ${audienceOf(audience).guide}`] : []),
    ...(form || audienceOf(audience) ? [''] : []),
    ...(said(adaptationNote) ? ['WHAT THE AUTHOR ASKED OF THIS ADAPTATION. Hold to it:', said(adaptationNote), ''] : []),
    ...(brief?.trim() ? ['WHAT THE AUTHOR ASKED FOR. Hold to it:', brief.trim(), ''] : []),
    ...(chain.length ? [
      'THIS IS A PART OF:',
      ...chain.map((c) => `  - ${said(c.title)}${said(c.description) ? `: ${said(c.description).slice(0, 400)}` : ''}`),
      '',
    ] : []),
    `THIS ${chain.length ? 'PART' : 'WORK'}: ${work.title}${work.partNumber ? ` (part ${work.partNumber})` : ''}`,
    ...(said(work.description) ? [`WHAT IT IS MEANT TO BE: ${said(work.description)}`] : []),
    '',
    ...(before ? [
      `THE PART BEFORE IT: ${said(before.title)}`,
      ...(said(before.tail) ? ['IT ENDS LIKE THIS -- continue from here:', before.tail, ''] : ['']),
    ] : []),
    ...(after ? [`THE PART AFTER IT: ${said(after.title)}: ${said(after.description).slice(0, 400)}`, ''] : []),
    ...(children.length ? [
      'IT IS ALREADY MADE OF THESE PARTS, in order:',
      ...children.map((c) => `  ${c.partNumber ?? '-'}. ${said(c.title)}: ${said(c.description).slice(0, 200)}`),
      '',
    ] : []),
    ...(cast.length ? [
      'THE CAST:',
      ...cast.map((c) => `  - ${c.name}${said(c.role) ? ` (${said(c.role)})` : ''}${said(c.motivation) ? `: ${said(c.motivation).slice(0, 160)}` : ''}`),
      '',
    ] : []),
    ...(refs.length ? ['IT DRAWS ON: ' + refs.map((r) => r.name).filter(Boolean).join(', '), ''] : []),
    // The arc this work tells, in full: what it is about, what it keeps out,
    // and its acts and beats. Without a link it was handed every arc in the
    // universe as background, and left to guess which it was telling.
    ...(arc ? [
      `THIS WORK TELLS THE ARC "${said(arc.title)}". Hold to it:`,
      ...(said(arc.description) ? [`IN BRIEF: ${said(arc.description)}`] : []),
      ...(said(arc.throughline) ? [`THROUGHLINE: ${said(arc.throughline)}`] : []),
      ...(arc.outOfScope?.length ? ['KEPT OUT OF IT:', ...arc.outOfScope.map((r) => `  - ${said(r)}`)] : []),
      ...(arc.acts?.length ? [
        'ITS ACTS, in order:',
        ...arc.acts.flatMap((a) => [
          `  ${a.actNumber}. ${said(a.title) || 'Untitled'}${said(a.summary) ? `: ${said(a.summary).slice(0, 400)}` : ''}`,
          ...(a.beats ?? []).map((b) => `       - ${said(b).slice(0, 300)}`),
        ]),
      ] : []),
      '',
    ] : arcs.length ? [
      'THE ARCS OF THIS UNIVERSE:',
      ...arcs.map((a) => `  - ${said(a.title)}: ${said(a.description).slice(0, 240)}`),
      '',
    ] : []),
    ...(act ? [
      `THIS PART TELLS ACT ${act.actNumber}: ${said(act.title) || 'Untitled'}`,
      ...(said(act.summary) ? [`WHAT THE ACT DOES: ${said(act.summary)}`] : []),
      ...(act.beats?.length ? ['ITS BEATS, which this part carries:', ...act.beats.map((b) => `  - ${said(b)}`)] : []),
      '',
    ] : []),
    // An adaptation is handed what it adapts: a part gets the whole of the
    // part it is made from, so a page of the graphic novel follows the
    // chapter rather than a summary of the story.
    ...(source ? [
      `THIS IS AN ADAPTATION of "${said(source.title)}", ${formOf(source.type).label}. Keep its events, its people and its turning points, in order; change only what the form and the audience require.`,
      ...(said(source.description) ? [`WHAT IT IS: ${said(source.description)}`] : []),
      ...(source.parts?.length ? [
        'WHAT IT IS MADE OF, in order:',
        ...source.parts.map((p) => `  ${p.partNumber ?? '-'}. ${said(p.title)}: ${said(p.description).slice(0, 300)}`),
      ] : []),
      ...(String(source.content ?? '').trim() ? [
        `${chain.length ? 'THE PART THIS ADAPTS' : 'THE WORK THIS ADAPTS'}, in full:`,
        String(source.content).trim().slice(0, 40000),
      ] : []),
      '',
    ] : []),
  ];
}

export function buildWorkPrompt(input) {
  const { work, fields, previous, note, chain, revise } = input;
  const notes = fieldNotes(chain.length > 0, input.form);
  const { script } = formOf(input.form);
  const asked = fields.filter((f) => notes[f]);
  // Prose keeps its paragraphs, and all of it: revising a chapter from its
  // first four thousand characters, run together, would hand back a chapter
  // with the rest missing.
  const written = asked
    .map((f) => [f, f === 'content' ? String(work.content ?? '').trim() : said(work[f])])
    .filter(([, v]) => v);
  const proseOnly = asked.length === 1 && asked[0] === 'content';
  const revising = proseOnly && Boolean(revise || note) && Boolean(String(work.content ?? '').trim());
  return {
    asked,
    prompt: [
      'You are writing part of a work set in an existing universe. Use the people,',
      'places and events that are recorded; do not invent new principal characters.',
      '',
      ...context(input),
      ...(revising ? [
        'THIS PART IS WRITTEN. Revise it as the author asks, and only as they ask: every paragraph',
        'they did not ask to change stays as it is. Return the whole part, not the changed passages.',
        '',
        'THE PART AS IT STANDS:',
        String(work.content ?? '').trim().slice(0, 40000),
        '',
      ] : written.length ? [
        'SOME OF THESE ARE ALREADY WRITTEN. Improve them and keep what is good; if a',
        'field is already right, return it unchanged.',
        ...written.map(([f, v]) => `CURRENT ${f}: ${v.slice(0, 4000)}`),
        '',
      ] : []),
      ...(previous && note ? [
        'YOU ALREADY PROPOSED THIS, AND IT WAS SENT BACK:',
        ...Object.entries(previous).map(([f, v]) => `  ${f}: ${String(v).slice(0, 3000)}`),
        '',
        `WHAT THEY SAID: ${note}`,
        '',
        'Answer that. Change what they objected to; keep what they did not.',
        '',
      ] : []),
      ...(revising ? [
        'Answer with the revised part itself and nothing else: no JSON, no title, no preface, no notes.',
        'Separate paragraphs with a blank line.',
      ] : proseOnly ? [
        `WRITE ${notes.content}.`,
        '',
        `Answer with the ${script ? 'script' : 'prose'} itself and nothing else: no JSON, no title, no preface,`,
        'no word count. Separate paragraphs with a blank line.',
      ] : [
        'Answer with JSON and nothing else. Escape line breaks inside strings as \\n.',
        '{',
        ...asked.map((f, i) => `  "${f}": "..."${i < asked.length - 1 ? ',' : ''}   // ${notes[f]}`),
        '}',
      ]),
    ].join('\n'),
  };
}

/**
 * What the agent answered, as fields.
 *
 * Prose is asked for as prose. Wrapped in JSON, 1,500 words had to come back as
 * one escaped string, and twice the reply held no JSON object at all -- the
 * agent had simply written the chapter -- so the answer was thrown away and the
 * part said "composing" for good. A JSON answer is still read if one comes.
 */
export function readWorkAnswer(raw, asked) {
  // extractJson throws on a reply with no object in it, which is exactly what
  // a chapter written as asked is.
  let json = null;
  try { json = extractJson(raw); } catch { json = null; }
  const parsed = checkWorkAnswer(json, asked);
  if (parsed) return parsed;
  if (!(asked.length === 1 && asked[0] === 'content')) return null;
  const prose = String(raw ?? '').replace(/```[a-z]*\n?/gi, '').trim()
    .replace(/^#+ .*\n+/, '')
    .trim();
  // Less than this is an apology or a question, not a part.
  return prose.split(/\s+/).length >= 200 ? { content: prose } : null;
}

export function checkWorkAnswer(proposed, asked) {
  if (!proposed || typeof proposed !== 'object') return null;
  const kept = {};
  for (const field of asked) {
    const value = proposed[field];
    if (typeof value === 'string' && value.trim()) kept[field] = value.trim();
  }
  return Object.keys(kept).length ? kept : null;
}

export function buildWorkPartsPrompt(input) {
  const { note, previous } = input;
  return {
    prompt: [
      'You are deciding what parts a work is made of: its chapters, acts or',
      'episodes, in the order they come. Each part you propose becomes a real part',
      'of the work once it is accepted.',
      '',
      ...context(input),
      ...(input.children.length ? [
        'Propose only what is MISSING -- parts that come before, between or after',
        'the ones above -- and never a part that is one of them under another name.',
        '',
      ] : []),
      // Sent back with a reason: the agent sees its own list and the objection,
      // so the next pass is a revision rather than a fresh guess.
      ...(previous?.parts?.length && note?.trim() ? [
        'YOU ALREADY PROPOSED THESE, AND THEY WERE SENT BACK:',
        ...previous.parts.map((p, i) => `  ${i + 1}. ${said(p.title)}: ${said(p.description).slice(0, 300)}`),
        '',
        `WHAT THEY SAID: ${note.trim()}`,
        '',
        'Answer that. Change what they objected to; keep what they did not.',
        '',
      ] : note?.trim() ? [`WHAT THEY ASKED FOR: ${note.trim()}`, ''] : []),
      ...(input.arc?.acts?.length ? [
        'Tell the arc above: propose parts that carry its acts in order -- one part to an act, or',
        'several where an act needs the room -- and say which act each part tells.',
        '',
        'Answer with JSON and nothing else:',
        '{ "parts": [ { "title": "...", "description": "what happens in it, in a short paragraph", "act": 1 } ] }',
      ] : [
        'Answer with JSON and nothing else:',
        '{ "parts": [ { "title": "...", "description": "what happens in it, in a short paragraph" } ] }',
      ]),
    ].join('\n'),
  };
}

/**
 * Breaking one page into panels.
 *
 * A page is the unit an artist is handed, so this is asked a page at a time
 * rather than a chapter at a time: what is drawn in each panel, the framing,
 * the narration over it, who speaks, and the sound. The same ask reads for a
 * storyboard, where the page is a scene and a panel is a shot.
 */
export function buildWorkPanelsPrompt(input) {
  const { page, panels = [], note, previous, form, panel } = input;
  // One frame, asked for on its own: the page around it is context, not the
  // thing being written. An artist redrawing panel 3 is not redrawing page 3.
  if (panel) return buildOnePanelPrompt(input);
  const shot = formOf(form).parts === 'sequences' || form === 'storyboard' || form === 'promo_video';
  const word = shot ? 'shots' : 'panels';
  return {
    prompt: [
      `You are breaking one page of a work into its ${word}: what is drawn, in order.`,
      `Every ${word.slice(0, -1)} you propose becomes a real one once it is accepted.`,
      '',
      ...context(input),
      `THIS IS PAGE ${page?.pageNumber ?? 1}${said(page?.note) ? `: ${said(page.note)}` : ''}.`,
      '',
      ...(panels.length ? [
        `THE PAGE AS IT STANDS, in order. Keep what works and say the whole page again:`,
        ...panels.map((p) => [
          `  ${p.panelNumber}. ${said(p.framing) ? `[${said(p.framing)}] ` : ''}${said(p.description)}`,
          ...(said(p.caption) ? [`     CAPTION: ${said(p.caption)}`] : []),
          ...(p.dialogue ?? []).map((d) => `     ${said(d.speaker)}: ${said(d.line)}`),
          ...(p.sfx?.length ? [`     SFX: ${p.sfx.map(said).join(', ')}`] : []),
        ].join('\n')),
        '',
      ] : []),
      ...(previous?.panels?.length && note?.trim() ? [
        'YOU ALREADY PROPOSED THESE, AND THEY WERE SENT BACK:',
        ...previous.panels.map((p, i) => `  ${i + 1}. ${said(p.description).slice(0, 200)}`),
        '',
        `WHAT THEY SAID: ${note.trim()}`,
        '',
        'Answer that. Change what they objected to; keep what they did not.',
        '',
      ] : note?.trim() ? [`WHAT THEY ASKED FOR: ${note.trim()}`, ''] : []),
      `A page carries four to seven ${word}, and one of them is worth more room than the others.`,
      'The framing is what the eye is given: Establishing, Wide, Medium, Close, Extreme close,',
      'Overhead or Insert. What is drawn is a sentence or two, and is drawable: no thoughts,',
      'no back story, nothing a reader cannot see. A caption is narration and is used sparingly.',
      '',
      'Answer with JSON and nothing else:',
      '{ "panels": [ { "framing": "Close", "description": "what is drawn",',
      '  "caption": "narration, or leave it out", "dialogue": [ { "speaker": "NAME", "line": "..." } ],',
      '  "sfx": ["THKT"] } ] }',
    ].join('\n'),
  };
}

/** One panel of a page, with the rest of the page as the company it keeps. */
function buildOnePanelPrompt(input) {
  const { page, panels = [], panel, note, previous, form } = input;
  const shot = form === 'storyboard' || form === 'promo_video';
  const word = shot ? 'shot' : 'panel';
  return {
    prompt: [
      `You are writing one ${word} of a page: what is drawn in this single frame.`,
      '',
      ...context(input),
      `THIS IS PAGE ${page?.pageNumber ?? 1}${said(page?.note) ? `: ${said(page.note)}` : ''}.`,
      ...(panels.length ? [
        `THE WHOLE PAGE, in order. ${word.replace(/^./, (c) => c.toUpperCase())} ${panel.panelNumber} is the one to write; the rest is what it sits between:`,
        ...panels.map((p) => `  ${p.panelNumber}.${p.panelNumber === panel.panelNumber ? ' >>' : ''} ${said(p.framing) ? `[${said(p.framing)}] ` : ''}${said(p.description) || '(nothing drawn yet)'}`),
        '',
      ] : []),
      ...(said(panel.description) ? [
        `${word.toUpperCase()} ${panel.panelNumber} AS IT STANDS:`,
        `  ${said(panel.framing) ? `[${said(panel.framing)}] ` : ''}${said(panel.description)}`,
        ...(said(panel.caption) ? [`  CAPTION: ${said(panel.caption)}`] : []),
        ...(panel.dialogue ?? []).map((d) => `  ${said(d.speaker)}: ${said(d.line)}`),
        ...(panel.sfx?.length ? [`  SFX: ${panel.sfx.map(said).join(', ')}`] : []),
        '',
      ] : []),
      ...(previous?.panels?.length && note?.trim() ? [
        'YOU ALREADY PROPOSED THIS, AND IT WAS SENT BACK:',
        `  ${said(previous.panels[0]?.description).slice(0, 300)}`,
        '',
        `WHAT THEY SAID: ${note.trim()}`,
        '',
      ] : note?.trim() ? [`WHAT THEY ASKED FOR: ${note.trim()}`, ''] : []),
      'It follows the frame before it and hands to the frame after it. What is drawn is',
      'drawable: no thoughts, no back story, nothing a reader cannot see.',
      '',
      'Answer with JSON and nothing else, one panel in the list:',
      '{ "panels": [ { "framing": "Close", "description": "what is drawn",',
      '  "caption": "narration, or leave it out", "dialogue": [ { "speaker": "NAME", "line": "..." } ],',
      '  "sfx": ["THKT"] } ] }',
    ].join('\n'),
  };
}

/**
 * Where the pictures fall in a chapter of prose, and what they show.
 *
 * A plated form is not drawn panel by panel: the chapter is read, and every so
 * often it stops for a plate. So this is asked once for the whole chapter, and
 * the answer is a placement as much as a picture -- which passage each plate
 * follows, and what is worth a whole page there.
 *
 * The prose is handed over paragraph by paragraph, numbered, because the
 * number IS the placement: a plate after paragraph 12 falls between the
 * twelfth passage and the thirteenth, and the reader counts the same way.
 */
export function buildWorkPlatesPrompt(input) {
  const { paragraphs = [], plates = [], note, previous, form } = input;
  const book = form === 'childrens_book';
  const many = book ? 'one plate for this spread' : 'three to five plates for this chapter';
  return {
    prompt: [
      'You are deciding where the pictures fall in a chapter of prose, and what each one shows.',
      'Every plate you propose becomes a real page of pictures once it is accepted.',
      '',
      ...context(input),
      ...(paragraphs.length ? [
        'THE PROSE, one passage to a line, numbered. A plate placed after 12 falls between',
        'passage 12 and passage 13:',
        ...paragraphs.map((text, i) => `  ${i + 1}. ${said(text).slice(0, 320)}`),
        '',
      ] : ['THIS PART HAS NO PROSE YET. Say so by proposing nothing.', '']),
      ...(plates.length ? [
        'IT ALREADY HAS THESE PLATES. Propose what is missing, not these again:',
        ...plates.map((p) => `  - after passage ${p.afterParagraph ?? '(unplaced)'}: ${said(p.note) || said(p.panels?.[0]?.description).slice(0, 160)}`),
        '',
      ] : []),
      ...(previous?.plates?.length && note?.trim() ? [
        'YOU ALREADY PROPOSED THESE, AND THEY WERE SENT BACK:',
        ...previous.plates.map((p, i) => `  ${i + 1}. after ${p.afterParagraph}: ${said(p.panels?.[0]?.description).slice(0, 200)}`),
        '',
        `WHAT THEY SAID: ${note.trim()}`,
        '',
        'Answer that. Change what they objected to; keep what they did not.',
        '',
      ] : note?.trim() ? [`WHAT THEY ASKED FOR: ${note.trim()}`, ''] : []),
      `Propose ${many}, spread through it rather than bunched together, and never one`,
      'immediately after another unless the two are one moment seen twice. A plate takes a whole',
      'page, so it goes where the reading can stop: at the turn of a scene, or on the image the',
      'passage before it has just earned. It carries one or two pictures.',
      '',
      'What is drawn is a sentence or two, and is drawable: no thoughts, no back story, nothing a',
      'reader cannot see. Do not redraw what the prose has just described in full -- draw the',
      'moment it leaves standing. The framing is what the eye is given: Establishing, Wide,',
      'Medium, Close, Extreme close, Overhead or Insert. A caption is a line lifted from the',
      'prose, or nothing at all.',
      '',
      'Answer with JSON and nothing else:',
      '{ "plates": [ { "afterParagraph": 12, "note": "what this plate is for, in a few words",',
      '  "panels": [ { "framing": "Wide", "description": "what is drawn", "caption": "" } ] } ] }',
    ].join('\n'),
  };
}

/** A plate is a placement and its pictures; anything without either is dropped. */
export function checkWorkPlatesAnswer(proposed, paragraphs = 0) {
  const plates = Array.isArray(proposed?.plates) ? proposed.plates : [];
  const kept = plates.map((plate) => {
    const at = Number(plate?.afterParagraph);
    return {
      // Held inside the prose it is placed in: a plate after a passage that
      // does not exist is a plate nobody can find.
      afterParagraph: Number.isInteger(at) && at >= 0 ? Math.min(at, paragraphs) : null,
      note: said(plate?.note),
      panels: (Array.isArray(plate?.panels) ? plate.panels : [])
        .map((p) => ({
          framing: said(p?.framing),
          description: said(p?.description),
          caption: said(p?.caption),
          // A plate is looked at, not read: it has no dialogue and no sound.
          dialogue: [],
          sfx: [],
        }))
        .filter((p) => p.description),
    };
  }).filter((plate) => plate.afterParagraph !== null && plate.panels.length);
  return kept.length ? { plates: kept } : null;
}

/** Whether this form's pictures are placed into prose rather than drawn throughout. */
export const platedForm = (type) => isPlated(type);

export function checkWorkPanelsAnswer(proposed) {
  const panels = Array.isArray(proposed?.panels) ? proposed.panels : [];
  const kept = panels.map((p) => ({
    framing: said(p?.framing),
    description: said(p?.description),
    caption: said(p?.caption),
    dialogue: (Array.isArray(p?.dialogue) ? p.dialogue : [])
      .map((d) => ({ speaker: said(d?.speaker), line: said(d?.line) }))
      .filter((d) => d.speaker || d.line),
    sfx: (Array.isArray(p?.sfx) ? p.sfx : []).map(said).filter(Boolean),
  })).filter((p) => p.description);
  return kept.length ? { panels: kept } : null;
}

export function checkWorkPartsAnswer(proposed) {
  const parts = Array.isArray(proposed?.parts) ? proposed.parts : [];
  const kept = parts
    .map((p) => ({
      title: said(p?.title),
      description: said(p?.description),
      // Which act of the arc it tells, when the work is built from one.
      ...(Number.isInteger(Number(p?.act)) && Number(p?.act) > 0 ? { act: Number(p.act) } : {}),
    }))
    .filter((p) => p.title);
  return kept.length ? { parts: kept } : null;
}
