import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { changeKey, type Movement, type StoryStructure, type ViewChange } from '../api';
import MovementChart, { type Layers } from '../components/MovementChart';
import StructureBeats from '../components/StructureBeats';
import ViewChanges from '../components/ViewChanges';
import { viewPath } from '../paths';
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
  key, part, name, what: `What ${name} is.`, usually: 'about halfway', chapter, chapterTitle: chapter ? chapters[chapter - 1].title : '', how: '', by: chapter ? 'author' as const : null,
  usual: null, timing: null, due: null, ...more,
});
const structure: StoryStructure = {
  key: 'three_act', name: 'Three-act', summary: 'Setup, confrontation, resolution.', of: null, placedAt: null, stale: false, planned: null,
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
  const kept = { movement, drawnAt: null, stale: false, chapters, structure, structures: [], planned: null };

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

describe('a planned length for the story', () => {
  // Planned at six chapters with three written: the midpoint is carried later than usual, the climax has no
  // chapter and usually falls in one still to come, and the first plot point has none where it usually falls.
  const planned: StoryStructure = {
    ...structure, planned: 6,
    beats: [
      beat('setup', 'Setup', 'act1', 1, { usual: { from: 1, to: 1 }, timing: 'usual' }),
      beat('plot_point_1', 'First plot point', 'act1', null, { usual: { from: 2, to: 2 }, due: 'passed' }),
      beat('midpoint', 'Midpoint', 'act2', 1, { usual: { from: 3, to: 4 }, timing: 'early' }),
      beat('climax', 'Climax', 'act2', null, { usual: { from: 6, to: 6 }, due: 'ahead' }),
    ],
  };
  const chart = (s: StoryStructure | null, length: number | null, ch = chapters) => renderToStaticMarkup(
    <MovementChart movement={ch.length ? movement : NOTHING_DRAWN} chapters={ch} layers={layers} structure={s} planned={length} picked={null} onPick={nothing} />);
  const marks = (html: string) => [...html.matchAll(/<g class="(uv-mv__beat[^"]*)"><rect class="uv-mv__beatmark" x="([\d.]+)"[^>]*><\/rect><text[^>]*>([^<]+)<\/text>/g)]
    .map((m) => ({ classes: m[1], x: Number(m[2]), name: m[3] }));

  it('draws the chapters still to come after the ones there are, numbered, and says how many', () => {
    const html = chart(planned, 6);
    expect([...html.matchAll(/class="uv-mv__chnum uv-mv__chnum--tocome"[^>]*>(\d+)</g)].map((m) => m[1])).toEqual(['4', '5', '6']);
    expect(text(html)).toContain('3 chapters still to come');
    expect(html).toContain('aria-label="How it moves across its 3 chapters, with 3 still to come of the 6 planned: Will he stay?"');
    // The chapters there are can still be chosen; the ones to come cannot.
    expect(html.match(/class="uv-mv__chapter"/g)).toHaveLength(3);
  });

  it('draws a beat no chapter carries as an outline where it usually falls, written or still to come', () => {
    const drawn = marks(chart(planned, 6));
    expect(drawn.map((m) => m.name)).toEqual(['Setup', 'First plot', 'Midpoint', 'Climax']);
    const [setup, plot, , climax] = drawn;
    expect(setup.classes).toBe('uv-mv__beat');
    expect(plot.classes).toBe('uv-mv__beat uv-mv__beat--outline');
    // The climax usually falls in the sixth chapter, which is still to come: an outline that opens nothing.
    expect(climax.classes).toBe('uv-mv__beat uv-mv__beat--outline uv-mv__beat--tocome');
    expect(climax.x).toBeGreaterThan(plot.x + 200);
  });

  it('says on a beat that it is carried early or late, in a word as well as a color', () => {
    const html = chart(planned, 6);
    expect(html).toMatch(/<g class="uv-mv__beat uv-mv__beat--off">.*?<text class="uv-mv__beatflag"[^>]*>early<\/text>/);
    expect(html).toContain('Carried earlier than usual. It usually falls in chapters 3 to 4 of 6.</title>');
    expect(html).toContain('<title>Climax: What Climax is. No chapter carries it yet. It usually falls in chapter 6 of 6.</title>');
  });

  it('draws none of that with no length planned: no chapters to come, no outlines, nothing marked early or late', () => {
    const html = chart({ ...planned, planned: null, beats: planned.beats.map((b) => ({ ...b, usual: null, timing: null, due: null })) }, null);
    expect(html).not.toContain('still to come');
    expect(html).not.toContain('uv-mv__beat--outline');
    expect(html).not.toContain('uv-mv__beatflag');
    // What is left open after the last chapter is said beside it again, now that no chapters to come are drawn there.
    expect(text(chart(structure, null))).not.toContain('Not shaped yet');
  });

  it('draws a story with no chapters as the chapters planned, with its beats where they usually fall', () => {
    const none = { ...planned, beats: planned.beats.map((b) => ({ ...b, chapter: null, chapterTitle: '', by: null, timing: null, due: 'ahead' as const })) };
    const html = chart(none, 6, []);
    expect(text(html)).toContain('6 chapters planned, none written yet');
    expect(marks(html).every((m) => m.classes.includes('uv-mv__beat--outline'))).toBe(true);
    expect(marks(html)).toHaveLength(4);
    expect(html).not.toContain('class="uv-mv__chapter"');
  });

  it('says in the panel what early and late are measured against, each beat\'s usual chapter, and which are off', () => {
    const said = text(renderToStaticMarkup(<StructureBeats universeId="u" storyId="s" structure={planned} chapters={chapters} onKept={nothing} />));
    expect(said).toContain('Measured against the 6 chapters it is planned to have, 3 of them still to come.');
    expect(said).toContain('What Midpoint is. Usually about halfway: chapters 3 to 4 of 6. Carried earlier than usual.');
    expect(said).toContain('What First plot point is. Usually about halfway: chapter 2 of 6. The chapters where it usually falls are written, and none carries it.');
    expect(said).toContain('What Climax is. Usually about halfway: chapter 6 of 6. Still to come.');
    // A beat carried where it usually falls says nothing more.
    expect(said).toMatch(/What Setup is\. Usually about halfway: chapter 1 of 6\. First plot point/);
  });

  it('says in the panel that nothing is marked early or late until a length is set, and where to set it', () => {
    const said = text(renderToStaticMarkup(<StructureBeats universeId="u" storyId="s" structure={structure} chapters={chapters} onKept={nothing} />));
    expect(said).toContain('No length is set for it, so no beat is marked early or late. Set one beside Structure, above the drawing.');
    expect(said).not.toContain('than usual');
  });
});

describe('a beat placed and an act added by the conversation, as changes to keep', () => {
  // Shaped like a field's change, so they are listed, ticked, kept and undone as every change is; what each lands
  // on is said in its own words, never as "an empty field".
  const beat = (more: Partial<ViewChange> = {}): ViewChange => ({
    kind: 'beat', id: 's:midpoint', name: 'The Harrowed Veil', field: 'chapter', label: 'Midpoint, in Three-act: the chapter that carries it',
    value: 'Chapter 3: The Ghost Hulk', before: '', placing: { story: 'story:s', beat: 'midpoint', chapter: 3, how: 'the hulk wakes' }, ...more,
  } as ViewChange);
  const act: ViewChange = {
    kind: 'newact', id: 'arc:abc', name: 'Arc I: The Ghost Signal', field: 'act', label: 'A new act, after its last', value: 'The long dark\nThey drift.\n- The air runs low.', before: '',
    adding: { story: 'story:s', title: 'The long dark', summary: 'They drift.', beats: ['The air runs low.'] },
  };
  const shown = (changes: ViewChange[]) => text(renderToStaticMarkup(
    <MemoryRouter><ViewChanges universeId="u" changes={changes} busy={false} onKeep={nothing} onUndo={nothing} /></MemoryRouter>));

  it('says where a beat lands, that no chapter carried it, and how the chapter carries it', () => {
    const said = shown([beat()]);
    expect(said).toContain('The Harrowed Veil Midpoint, in Three-act: the chapter that carries it');
    expect(said).toContain('Chapter 3: The Ghost Hulk No chapter carries it yet. Here: the hulk wakes');
    expect(said).not.toContain('Fills an empty field');
  });

  it('says a beat moved from one chapter to another whole, and one taken off its chapter', () => {
    expect(shown([beat({ before: 'Chapter 2: Ambush' })])).toContain('Chapter 3: The Ghost Hulk, from chapter 2: Ambush. Here: the hulk wakes');
    expect(shown([beat({ before: 'Chapter 2: Ambush', value: '' })])).toContain('Off its chapter (chapter 2: Ambush): no chapter carries it.');
  });

  it('shows an act to add as it will read, and says where its chapters are placed', () => {
    const said = shown([act]);
    expect(said).toContain('Arc I: The Ghost Signal A new act, after its last');
    expect(said).toContain('The long dark They drift. - The air runs low.');
    expect(said).toContain('Adds an act to the plan, after its last.');
  });

  it('once kept, links each to a page there is: a beat and an act added to their story, a plan\'s own words to none', () => {
    const words = { kind: 'arc', id: 'arc-1', name: 'Arc I: The Ghost Signal', field: 'throughline', label: 'Its throughline', value: 'They go home.', before: '' } as ViewChange;
    const actWords = { kind: 'act', id: 'act-2', name: 'Arc I: The Ghost Signal', field: 'summary', label: 'Act 2: what happens', value: 'They drift.', before: '' } as ViewChange;
    const lyra = { kind: 'character', id: 'char-lyra', name: 'Lyra', field: 'role', label: 'Role', value: 'Pilot', before: '' } as ViewChange;
    const changes = [beat(), act, words, actWords, lyra];
    const html = renderToStaticMarkup(
      <MemoryRouter><ViewChanges universeId="u" changes={changes} kept={{ id: 'k', count: 5, keys: changes.map(changeKey) }} busy={false} onKeep={nothing} onUndo={nothing} /></MemoryRouter>);
    const note = html.slice(html.indexOf('class="uv-kept"'));
    expect([...note.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([
      viewPath('u', 'story', 's'), viewPath('u', 'story', 's'), viewPath('u', 'character', 'char-lyra'),
    ]);
    // The plan's own words are named where they stand, with nothing to follow.
    expect(text(note)).toContain('Arc I: The Ghost Signal (its throughline)');
    expect(text(note)).toContain('Arc I: The Ghost Signal (act 2: what happens)');
    expect(text(note)).toContain('Lyra (role)');
  });

  it('starts an act for a protected plan unticked, and says it is protected', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter><ViewChanges universeId="u" changes={[beat(), { ...act, protected: true } as ViewChange]} busy={false} onKeep={nothing} onUndo={nothing} /></MemoryRouter>);
    expect(text(html)).toContain('Protected: check it to change it anyway');
    expect(html.match(/type="checkbox"[^>]*checked=""/g) ?? []).toHaveLength(1);
    expect(text(html)).toContain('Keep 1 change');
  });

  it('counts them with every other change, each with its box to tick', () => {
    const html = renderToStaticMarkup(<MemoryRouter><ViewChanges universeId="u" changes={[beat(), act]} busy={false} onKeep={nothing} onUndo={nothing} /></MemoryRouter>);
    expect(text(html)).toContain('2 changes to keep');
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
  });
});
