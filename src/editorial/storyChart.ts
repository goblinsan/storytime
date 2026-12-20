import type { Movement, StoryMovement, StoryStructure } from './api';
import type { Layers } from './components/MovementChart';

/**
 * What a story zoomed out shares between its drawing and the panel beside it
 * (docs/story-shaping-intent.md, "The panel holds what the drawing shows"):
 * the layers switched on, a chapter chosen, and the words for what the drawing
 * marks. The drawing stays in the middle; what it marks is read in the panel.
 */

/** A chapter chosen on the drawing, or in the panel, with what the movement says of it. */
export interface PickedChapter {
  storyTitle: string;
  chapter: { id: string; number: number; title: string };
  turns: Movement['turns'];
  /** Who is in it: each thread's name, and the character it is when the drawing knows. */
  threads: Array<{ name: string; character: string | null }>;
  flags: string[];
  /** The beats of the story's structure this chapter carries, and the structure's name; none when it follows none. */
  beats: Array<{ name: string; what: string; how: string }>;
  structure: string | null;
}

/**
 * What the panel reads of a story zoomed out: its drawing, the structure it follows, its chapters and the layers
 * switched on. A story may have either without the other: a structure can be chosen before anything is drawn,
 * even before there is a chapter.
 */
export interface ChartView {
  storyId: string;
  storyTitle: string;
  movement: Movement | null;
  structure: StoryStructure | null;
  chapters: Array<{ id: string; number: number; title: string }>;
  layers: Layers;
}

/** A story with chapters and nothing drawn yet: the chart draws its chapters, and the structure over them. */
export const NOTHING_DRAWN: Movement = { question: '', threads: [], meetings: [], turns: [], tension: [], arcs: [], themes: [], unshaped: [], flags: [] };

const LAYERS = 'contesora.view.layers';
export function readLayers(): Layers {
  try {
    const v = JSON.parse(window.localStorage.getItem(LAYERS) ?? 'null');
    if (v && typeof v === 'object') {
      return { turns: v.turns !== false, story: Boolean(v.story), themes: Boolean(v.themes), arcs: Array.isArray(v.arcs) ? v.arcs : [], structure: v.structure !== false };
    }
  } catch { /* the first time */ }
  return { turns: true, story: false, themes: false, arcs: [], structure: true };
}
export function keepLayers(next: Layers) {
  try { window.localStorage.setItem(LAYERS, JSON.stringify(next)); } catch { /* not kept */ }
}

/** A chapter of a drawn story, with what its drawing says of it; null when there is no such chapter. */
export function pickedFor(storyTitle: string, kept: StoryMovement, number: number): PickedChapter | null {
  const movement = kept.movement ?? NOTHING_DRAWN;
  const chapter = kept.chapters.find((c) => c.number === number);
  if (!chapter || (!kept.movement && !kept.structure)) return null;
  return {
    storyTitle,
    chapter,
    turns: movement.turns.filter((t) => t.chapter === number),
    threads: movement.threads.filter((t) => t.chapters.includes(number)).map((t) => ({ name: t.name, character: t.character })),
    flags: movement.flags.filter((f) => f.chapter === number).map((f) => f.text),
    beats: (kept.structure?.beats ?? []).filter((b) => b.chapter === number).map((b) => ({ name: b.name, what: b.what, how: b.how })),
    structure: kept.structure?.name ?? null,
  };
}

/**
 * The names in a drawing: every word of its threads' names, and any word written with a capital
 * after a small word somewhere in it ("memories of Solenne"), so a sentence can run on without
 * making "Malakor" small.
 */
export function namesIn(movement: Movement) {
  const said = [movement.question, ...movement.turns.flatMap((t) => [t.label, t.note]), ...movement.arcs.flatMap((a) => [a.believes, a.becomes, a.breaks?.text ?? '']),
    ...movement.themes.map((t) => t.name), ...movement.unshaped.map((u) => u.question), ...movement.flags.map((f) => f.text)].join(' ');
  const names = new Set(movement.threads.flatMap((t) => t.name.split(/\s+/)));
  for (const m of said.matchAll(/\b[a-z][\w'’-]*[,;:]?\s+([A-Z][\w’'-]*)/g)) names.add(m[1].replace(/['’]s$/, ''));
  return names;
}
/** A phrase to run on in a sentence: its first letter small unless it starts with a name, its last stop gone. */
export const runOn = (text: string, names: Set<string>) => {
  const first = text.match(/^[\w’'-]+/)?.[0].replace(/['’]s$/, '') ?? '';
  return (names.has(first) || first === 'I' ? text : text.replace(/^./, (c) => c.toLowerCase())).replace(/[.\s]+$/, '');
};
