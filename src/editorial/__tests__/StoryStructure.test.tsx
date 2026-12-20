import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Movement, StoryStructure } from '../api';
import MovementChart, { type Layers } from '../components/MovementChart';
import StructureBeats from '../components/StructureBeats';
import { NOTHING_DRAWN, pickedFor } from '../storyChart';

/**
 * The structure a story follows, on its drawing and in the panel beside it
 * ("include some of the common story structure patterns to help guide the
 * delivery of the story").
 */

const nothing = () => {};
const text = (html: string) => html.replace(/<title>[^<]*<\/title>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();

const chapters = [
  { id: 'c1', number: 1, title: 'Chapter 1: The Carrion Tether' },
  { id: 'c2', number: 2, title: 'Chapter 2: Ambush' },
  { id: 'c3', number: 3, title: 'Chapter 3: The Ghost Hulk' },
];
const beat = (key: string, name: string, part: string, chapter: number | null, more: Partial<StoryStructure['beats'][number]> = {}) => ({
  key, part, name, what: `What ${name} is.`, usually: 'about halfway', chapter, chapterTitle: chapter ? chapters[chapter - 1].title : '', how: '', by: chapter ? 'author' as const : null, ...more,
});
const structure: StoryStructure = {
  key: 'three_act', name: 'Three-act', summary: 'Setup, confrontation, resolution.', of: null, placedAt: null, stale: false,
  parts: [{ key: 'act1', name: 'Act I: Setup', usually: 'the first quarter' }, { key: 'act2', name: 'Act II: Confrontation', usually: 'the middle half' }],
  beats: [
    beat('setup', 'Setup', 'act1', 1),
    beat('inciting', 'Inciting incident', 'act1', 1, { by: 'agent', how: 'the distress call arrives' }),
    beat('midpoint', 'Midpoint', 'act2', 3),
    beat('climax', 'Climax', 'act2', null),
  ],
};
const movement: Movement = {
  question: 'Will he stay?', threads: [{ name: 'Malakor', character: 'm', chapters: [1, 2, 3] }], meetings: [],
  turns: [{ chapter: 2, thread: 'Malakor', label: 'The detour opens', note: 'he turns back' }], tension: [0.2, 0.5, 0.9],
  arcs: [], themes: [], unshaped: [], flags: [],
};
const layers: Layers = { turns: true, story: false, themes: false, arcs: [], structure: true, acts: true };

describe("the structure's beats on the drawing", () => {
  const chart = (m: Movement, l: Layers, s: StoryStructure | null = structure) => renderToStaticMarkup(
    <MovementChart movement={m} chapters={chapters} layers={l} structure={s} picked={null} onPick={nothing} />);

  it('names the structure and how much of it is placed, and the beats no chapter carries yet', () => {
    expect(text(chart(movement, layers))).toContain('STRUCTURE Three-act · 3 of 4 beats placed · no chapter yet: Climax');
  });

  it('sets each beat at the chapter that carries it, stacked in the structure\'s order where a chapter carries two', () => {
    const html = chart(movement, layers);
    const marks = [...html.matchAll(/<g class="uv-mv__beat"><rect class="uv-mv__beatmark" x="([\d.]+)" y="([\d.]+)"[^>]*><\/rect><text[^>]*>([^<]+)<\/text>/g)]
      .map((m) => ({ x: Number(m[1]), y: Number(m[2]), name: m[3] }));
    expect(marks.map((m) => m.name)).toEqual(['Setup', 'Inciting incident', 'Midpoint']);
    const [setup, inciting, midpoint] = marks;
    // The first two share a chapter: one under the other. The third is further along, level with the first.
    expect(inciting.y).toBeGreaterThan(setup.y);
    expect(midpoint.x).toBeGreaterThan(setup.x + 100);
    expect(midpoint.y).toBe(setup.y);
  });

  it('numbers the chapters at the head of the band, so a beat reads against its chapter without the foot of the chart', () => {
    const html = chart(movement, layers);
    expect([...html.matchAll(/class="uv-mv__beatchapter"[^>]*>(\d+)</g)].map((m) => m[1])).toEqual(['1', '2', '3']);
  });

  it('says what a beat is, and how its chapter carries it, to a pointer resting on it', () => {
    expect(chart(movement, layers)).toContain('<title>Inciting incident: What Inciting incident is. Here: the distress call arrives</title>');
  });

  it('draws nothing of it when its layer is off, or the story follows none', () => {
    expect(chart(movement, { ...layers, structure: false })).not.toContain('STRUCTURE');
    expect(chart(movement, layers, null)).not.toContain('uv-mv__beat');
  });

  it('needs no thread: a story with nothing drawn shows its chapters with the beats over them', () => {
    const said = text(chart(NOTHING_DRAWN, { ...layers, story: true }));
    expect(said).toContain('STRUCTURE Three-act · 3 of 4 beats placed');
    expect(said).toContain('The Carrion Tether');
    // No stakes were drawn, so no story arc is claimed.
    expect(said).not.toContain('STORY ARC');
  });

  it('says so when none of its beats is placed', () => {
    const none = { ...structure, beats: structure.beats.map((b) => ({ ...b, chapter: null, by: null })) };
    const html = chart(movement, layers, none);
    expect(text(html)).toContain('STRUCTURE Three-act · none of its 4 beats placed yet');
    expect(html).not.toContain('uv-mv__beatchapter');
  });
});

describe("the structure in the panel", () => {
  const panel = (s: StoryStructure, ch = chapters) => renderToStaticMarkup(
    <StructureBeats universeId="u" storyId="s" structure={s} chapters={ch} onKept={nothing} onPickChapter={nothing} />);

  it('sets out the pattern part by part, each beat with what it is and where it usually falls', () => {
    const said = text(panel(structure));
    expect(said).toContain('Three-act Setup, confrontation, resolution.');
    expect(said).toContain('Act I: Setup Usually the first quarter.');
    expect(said).toContain('What Midpoint is. Usually about halfway.');
    expect(said).toContain('3 of its 4 beats are placed on a chapter.');
  });

  it('gives every beat a chooser of chapters, set to the one that carries it or to none yet', () => {
    const html = panel(structure);
    expect(html.match(/<select/g)).toHaveLength(4);
    expect(html).toMatch(/aria-label="The chapter that carries Midpoint"[^>]*>.*?<option value="c3" selected="">3\. The Ghost Hulk<\/option>/);
    expect(html).toMatch(/aria-label="The chapter that carries Climax"[^>]*><option value="" selected="">No chapter yet<\/option>/);
    // A beat with no chapter is marked as waiting, so the gaps show down the list.
    expect(html.match(/uv-beats__beat--waiting/g)).toHaveLength(1);
  });

  it('says how a chapter carries a beat the collaborator placed, and that it was the collaborator', () => {
    expect(text(panel(structure))).toContain('In chapter 1 : the distress call arrives. Placed by the collaborator.');
  });

  it('offers to have the collaborator place what the author has not, and says the author\'s own stay', () => {
    const html = panel(structure);
    expect(html).toContain('>Place the rest from the chapters</button>');
    expect(text(html)).toContain('Any you place yourself stay where you put them.');
    // Nothing left for it once the author has placed every beat on a chapter.
    const mine = { ...structure, beats: structure.beats.map((b) => ({ ...b, chapter: b.chapter ?? 2, by: 'author' as const })) };
    expect(panel(mine)).not.toContain('from the chapters</button>');
  });

  it('says when the chapters have changed since the collaborator placed them', () => {
    const html = panel({ ...structure, stale: true });
    expect(text(html)).toContain('The chapters have changed since the collaborator placed the ones it placed.');
    expect(html).toContain('>Place them again from the chapters</button>');
  });

  it('has no choosers for a story with no chapters yet, and says what the structure is for until there are', () => {
    const none = { ...structure, beats: structure.beats.map((b) => ({ ...b, chapter: null, chapterTitle: '', how: '', by: null })) };
    const html = panel(none, []);
    expect(html).not.toContain('<select');
    expect(text(html)).toContain('It has no chapters yet, so none of its 4 beats has one. The collaborator works from them as the story is shaped.');
  });

  it('says whose choice it is when what is in view is a telling', () => {
    expect(text(panel({ ...structure, of: { id: 'x', title: 'The Harrowed Veil' } }))).toContain('Chosen for The Harrowed Veil, which this retells.');
  });
});

describe('a chapter chosen on the drawing', () => {
  const kept = { movement, drawnAt: null, stale: false, chapters, structure, structures: [] };

  it('carries the beats placed on it, by name, with how it carries each', () => {
    const picked = pickedFor('The Harrowed Veil', kept, 1);
    expect(picked?.structure).toBe('Three-act');
    expect(picked?.beats).toEqual([
      { name: 'Setup', what: 'What Setup is.', how: '' },
      { name: 'Inciting incident', what: 'What Inciting incident is.', how: 'the distress call arrives' },
    ]);
    expect(pickedFor('The Harrowed Veil', kept, 2)?.beats).toEqual([]);
  });

  it('can be chosen on a story with a structure and nothing drawn', () => {
    expect(pickedFor('The Harrowed Veil', { ...kept, movement: null }, 3)).toMatchObject({ turns: [], threads: [], beats: [{ name: 'Midpoint' }] });
    // And with neither: a story whose chart shows only its chapters under its plan's acts.
    expect(pickedFor('The Harrowed Veil', { ...kept, movement: null, structure: null }, 3)).toMatchObject({ beats: [], structure: null });
    expect(pickedFor('The Harrowed Veil', kept, 9)).toBeNull();
  });
});
