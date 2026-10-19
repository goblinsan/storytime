import type { Movement, StoryMovement } from './api';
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
}

/** What the panel reads of a story zoomed out: its drawing, its chapters and the layers switched on. */
export interface ChartView {
  storyTitle: string;
  movement: Movement;
  chapters: Array<{ id: string; number: number; title: string }>;
  layers: Layers;
}

const LAYERS = 'contesora.view.layers';
export function readLayers(): Layers {
  try {
    const v = JSON.parse(window.localStorage.getItem(LAYERS) ?? 'null');
    if (v && typeof v === 'object') return { turns: v.turns !== false, story: Boolean(v.story), themes: Boolean(v.themes), arcs: Array.isArray(v.arcs) ? v.arcs : [] };
  } catch { /* the first time */ }
  return { turns: true, story: false, themes: false, arcs: [] };
}
export function keepLayers(next: Layers) {
  try { window.localStorage.setItem(LAYERS, JSON.stringify(next)); } catch { /* not kept */ }
}

/** A chapter of a drawn story, with what its drawing says of it; null when there is no such chapter. */
export function pickedFor(storyTitle: string, kept: StoryMovement, number: number): PickedChapter | null {
  const movement = kept.movement;
  const chapter = kept.chapters.find((c) => c.number === number);
  if (!movement || !chapter) return null;
  return {
    storyTitle,
    chapter,
    turns: movement.turns.filter((t) => t.chapter === number),
    threads: movement.threads.filter((t) => t.chapters.includes(number)).map((t) => ({ name: t.name, character: t.character })),
    flags: movement.flags.filter((f) => f.chapter === number).map((f) => f.text),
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
