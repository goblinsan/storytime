/**
 * Derivative formats, in a neutral order.
 *
 * A campaign is one format among several here, never the organising structure:
 * the product model is universe-first and the library must not re-impose a
 * campaign-first hierarchy. What the agent is told about each form is in
 * server/workForms.js; a test holds the two lists to the same keys.
 */
export const WORK_FORMATS = [
  { key: 'story', label: 'Stories', one: 'Story', note: 'Prose, in chapters.' },
  { key: 'novel', label: 'Novels', one: 'Novel', note: 'Long prose, in chapters.' },
  {
    key: 'illustrated_novel', label: 'Illustrated novels', one: 'Illustrated novel',
    note: 'Prose in chapters, stopping for full-page plates: a few pages of reading, then a page or two of pictures.',
  },
  {
    key: 'childrens_book', label: "Children's books", one: "Children's book",
    note: 'A picture book in spreads: a picture, and a few lines to read aloud beside it.',
  },
  {
    key: 'graphic_novel', label: 'Graphic novels', one: 'Graphic novel',
    note: 'A comic script, chapter by chapter: pages, panels, captions, dialogue and sound effects.',
  },
  {
    key: 'screenplay', label: 'Screenplays', one: 'Screenplay',
    note: 'Sequences for the screen, in screenplay format.',
  },
  { key: 'play', label: 'Stage plays', one: 'Stage play', note: 'Scenes for a stage, with stage directions.' },
  {
    key: 'storyboard', label: 'Storyboards', one: 'Storyboard',
    note: 'Numbered shots, with framing, action and sound.',
  },
  {
    key: 'podcast', label: 'Podcasts', one: 'Podcast',
    note: 'An audio drama in episodes: voices, narration and sound cues.',
  },
  {
    key: 'audiobook', label: 'Audio books', one: 'Audio book',
    note: 'Prose written to be heard, chapter by chapter: one voice reads it aloud.',
  },
  {
    key: 'show', label: 'Shows', one: 'Show',
    note: 'A series for the screen, in episodes: each a teleplay with a teaser and acts.',
  },
  {
    key: 'promo_video', label: 'Promo videos', one: 'Promo video',
    note: 'A short script of shots and voiceover that sells the story without spoiling it.',
  },
  { key: 'campaign', label: 'Campaigns', one: 'Campaign', note: 'A tabletop campaign, in sessions.' },
  { key: 'game_concept', label: 'Game concepts', one: 'Game concept', note: 'A game, described in sections.' },
] as const;

/** Who a work is for. The agent writes to it; '' is none given. */
export const AUDIENCES = [
  { key: '', label: 'No rating given' },
  { key: 'all_ages', label: 'All ages' },
  { key: 'pg', label: 'PG' },
  { key: 'pg13', label: 'PG-13' },
  { key: 'r', label: 'R' },
] as const;

const LABELS = new Map<string, string>(WORK_FORMATS.map((f) => [f.key, f.label]));
const NAMES = new Map<string, string>(WORK_FORMATS.map((f) => [f.key, f.one]));
const RATINGS = new Map<string, string>(AUDIENCES.filter((a) => a.key).map((a) => [a.key, a.label]));

/** The form as a heading over several: "Graphic novels". */
export const formatLabel = (type?: string): string => {
  if (!type) return 'Other';
  return LABELS.get(type) ?? type.replace(/_/g, ' ');
};

/** The form of one work: "Graphic novel". */
export const formName = (type?: string): string => {
  if (!type) return 'Work';
  return NAMES.get(type) ?? type.replace(/_/g, ' ');
};

/**
 * What a telling is called under its story: its form, when its title is only the story's with the form after
 * it ("The Harrowed Veil: Graphic novel" reads "Graphic novel"); otherwise its own title, with its form beside.
 */
export function tellingName(story: string, telling: { title: string; type: string }): { name: string; form: string | null } {
  const form = formName(telling.type);
  const rest = telling.title.startsWith(`${story}:`) ? telling.title.slice(story.length + 1).trim() : telling.title;
  return rest.toLowerCase() === form.toLowerCase() || !rest ? { name: form, form: null } : { name: rest, form };
}

/** "PG-13", or null when no audience was given. */
export const audienceLabel = (key?: string | null): string | null => (key ? RATINGS.get(key) ?? null : null);

/** The forms written as scripts; the rest are prose. Held to server/workForms.js by a test. */
const SCRIPTS = new Set(['graphic_novel', 'screenplay', 'play', 'storyboard', 'podcast', 'show', 'promo_video']);

/** What a part of this form is made of, as its heading: "The script" or "The prose". */
export const contentName = (type?: string): string => (SCRIPTS.has(type ?? '') ? 'The script' : 'The prose');

/**
 * The forms made of panels: drawn a panel at a time and read as a board
 * rather than as continuous text. A storyboard's shots are panels too, and a
 * promo video's, which is why one board reads all three.
 */
const PANELED = new Set(['graphic_novel', 'storyboard', 'promo_video']);

export const isPaneled = (type?: string): boolean => PANELED.has(type ?? '');

/**
 * The forms that are prose with pictures placed into it.
 *
 * A plated form is read as prose -- the reader gives it a column of text --
 * and its pages are plates that fall between passages rather than the form
 * itself. It has pages like a paneled form, and is composed in the same
 * studio, but it is never read as a board.
 */
const PLATED = new Set(['illustrated_novel', 'childrens_book']);

export const isPlated = (type?: string): boolean => PLATED.has(type ?? '');

/** Has pages to compose, whichever of the two reasons it has them for. */
export const hasPages = (type?: string): boolean => isPaneled(type) || isPlated(type);

const READABLE = new Set(['story', 'novel', 'illustrated_novel', 'childrens_book', 'graphic_novel',
  'screenplay', 'play', 'storyboard', 'podcast', 'audiobook', 'show', 'promo_video']);

export const isReadable = (type?: string): boolean => READABLE.has(type ?? '');
