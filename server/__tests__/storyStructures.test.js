/**
 * The story structures an author can hold a story to (server/storyStructures.js):
 * the patterns themselves, what is kept of one with a story, and what the
 * collaborator is asked and told.
 */
import { describe, expect, it } from 'vitest';
import {
  STRUCTURES, STRUCTURE_GUIDANCE, beatsToPlace, buildPlacingPrompt, keptStructure, plannedLength, readPlacing, structureByKey, structureChoices, structureLines,
  structureView, usualChapters,
} from '../storyStructures.js';

const chapters = [{ id: 'c1', number: 1, title: 'The Carrion Tether' }, { id: 'c2', number: 2, title: 'Ambush' }, { id: 'c3', number: 3, title: 'The Ghost Hulk' }];
const threeAct = structureByKey('three_act');

describe('the patterns', () => {
  it('are the four the operator named, each with what it is in a sentence', () => {
    expect(structureChoices().map((s) => s.name)).toEqual(['Three-act', 'Hero\'s journey', 'Fichtean curve', 'Story circle (Dan Harmon)']);
    for (const s of structureChoices()) expect(s.summary.length).toBeGreaterThan(40);
  });

  it.each(STRUCTURES.map((s) => [s.name, s]))('%s: every beat sits in a part, every part holds a beat, and the beats run in the order a story meets them', (_name, s) => {
    const parts = new Set(s.parts.map((p) => p.key));
    expect(new Set(s.beats.map((b) => b.key)).size).toBe(s.beats.length);
    for (const b of s.beats) expect(parts.has(b.part)).toBe(true);
    for (const p of s.parts) expect(s.beats.some((b) => b.part === p.key)).toBe(true);
    // Parts are not interleaved: each part's beats are one run.
    const order = s.beats.map((b) => b.part).filter((p, i, all) => p !== all[i - 1]);
    expect(order).toEqual(s.parts.map((p) => p.key));
    // Where each usually falls never runs backwards, and stays inside the story.
    for (let i = 0; i < s.beats.length; i += 1) {
      const [from, to] = s.beats[i].at;
      expect(from).toBeGreaterThanOrEqual(0);
      expect(to).toBeLessThanOrEqual(1);
      expect(from).toBeLessThan(to);
      if (i) expect(from).toBeGreaterThanOrEqual(s.beats[i - 1].at[0]);
    }
    expect(s.beats[0].at[0]).toBe(0);
    expect(s.beats.at(-1).at[1]).toBe(1);
  });

  it('are written to be read: full sentences, no dash standing in for one, and "usually" phrases that follow the word', () => {
    for (const s of STRUCTURES) {
      for (const text of [s.summary, ...s.beats.map((b) => b.what)]) {
        expect(text).toMatch(/[.!?]$/);
        expect(text).not.toMatch(/[—–]| -- /);
      }
      for (const phrase of [...s.parts.map((p) => p.usually), ...s.beats.map((b) => b.usually)]) expect(phrase).toMatch(/^[a-z]/);
    }
  });

  it('has the beats each is known by', () => {
    expect(threeAct.beats.map((b) => b.name)).toEqual(['Setup', 'Inciting incident', 'First plot point', 'Rising action', 'Midpoint', 'Second plot point', 'Climax', 'Resolution']);
    expect(structureByKey('heros_journey').beats).toHaveLength(12);
    expect(structureByKey('story_circle').beats.map((b) => b.name)).toEqual(['You', 'Need', 'Go', 'Search', 'Find', 'Take', 'Return', 'Change']);
    expect(structureByKey('fichtean').beats.map((b) => b.name)).toEqual(['Opening in trouble', 'First crisis', 'Second crisis', 'Third crisis', 'Climax', 'Falling action', 'Resolution']);
  });
});

describe('what is kept of a structure with a story', () => {
  it('reads nothing, or a key that is no structure, as following none', () => {
    expect(keptStructure(undefined)).toEqual({ key: null, placed: {} });
    expect(keptStructure({ structure: { key: 'seven_point', placed: { seven_point: {} } } })).toEqual({ key: null, placed: { seven_point: {} } });
  });

  it('shows each beat with the chapter that carries it now, by the number that chapter has now', () => {
    const view = structureView(threeAct, { beats: { setup: { chapterId: 'c1', by: 'author' }, midpoint: { chapterId: 'c3', how: 'the  hulk wakes', by: 'agent' } } }, chapters);
    expect(view.beats.find((b) => b.key === 'setup')).toMatchObject({ chapter: 1, chapterTitle: 'The Carrion Tether', by: 'author', how: '' });
    expect(view.beats.find((b) => b.key === 'midpoint')).toMatchObject({ chapter: 3, by: 'agent', how: 'the hulk wakes' });
    expect(view.beats.find((b) => b.key === 'climax')).toMatchObject({ chapter: null, by: null });
    expect(view.parts.map((p) => p.name)).toEqual(['Act I: Setup', 'Act II: Confrontation', 'Act III: Resolution']);
  });

  it('counts a placement on a chapter that is gone as no placement, which anyone may place again', () => {
    const view = structureView(threeAct, { beats: { setup: { chapterId: 'gone', by: 'author' }, climax: { chapterId: 'c3', by: 'author' } } }, chapters);
    expect(view.beats.find((b) => b.key === 'setup')).toMatchObject({ chapter: null, by: null });
    expect(view.beats.find((b) => b.key === 'climax')).toMatchObject({ chapter: 3, by: 'author' });
    // The collaborator may place the first again; never the one the author has on a chapter.
    expect(beatsToPlace(view).map((b) => b.key)).not.toContain('climax');
    expect(beatsToPlace(view).map((b) => b.key)).toContain('setup');
  });

  it('is stale only when the collaborator placed something from chapters that have changed since', () => {
    const agent = { fingerprint: 'then', beats: { midpoint: { chapterId: 'c3', by: 'agent' } } };
    expect(structureView(threeAct, agent, chapters, { fingerprint: 'then' }).stale).toBe(false);
    expect(structureView(threeAct, agent, chapters, { fingerprint: 'now' }).stale).toBe(true);
    const author = { fingerprint: 'then', beats: { midpoint: { chapterId: 'c3', by: 'author' } } };
    expect(structureView(threeAct, author, chapters, { fingerprint: 'now' }).stale).toBe(false);
  });
});

describe('asking the collaborator which chapter carries each beat', () => {
  const view = structureView(threeAct, { beats: { midpoint: { chapterId: 'c2', by: 'author' } } }, chapters);

  it('sets out the beats with what each is and where it usually falls, names what the author placed, and asks for gaps to be left', () => {
    const prompt = buildPlacingPrompt({ universe: { title: 'Void Requiem' }, story: { title: 'The Harrowed Veil', premise: 'A hunter is drawn in.' }, view, chapterLines: ['1. The Carrion Tether', '2. Ambush'] });
    expect(prompt).toContain('THE STRUCTURE: Three-act.');
    expect(prompt).toContain('  inciting: Inciting incident. What disturbs that world and sets the story going. Usually about a tenth of the way in, in Act I: Setup.');
    expect(prompt).toMatch(/THE AUTHOR HAS PLACED THESE THEMSELVES\.[^\n]*\n {2}midpoint: chapter 2\n\n/);
    expect(prompt).toContain('Leave a beat out when no chapter carries it yet');
    expect(prompt).toContain('THE CHAPTERS, in order:\n1. The Carrion Tether\n2. Ambush');
  });

  it('keeps only what can be kept: a beat still open, on a chapter that exists, once', () => {
    const placed = readPlacing(JSON.stringify({ beats: [
      { beat: 'setup', chapter: 1, how: 'the hunt' },
      { beat: 'setup', chapter: 3, how: 'said twice' },
      { beat: 'midpoint', chapter: 3, how: 'the author placed this one' },
      { beat: 'inciting', chapter: 9, how: 'no such chapter' },
      { beat: 'twist', chapter: 2, how: 'no such beat' },
      { beat: 'plot_point_1', chapter: '2', how: 'a number as text' },
    ] }), { view, chapterCount: 3 });
    expect([...placed]).toEqual([['setup', { chapter: 1, how: 'the hunt' }], ['plot_point_1', { chapter: 2, how: 'a number as text' }]]);
  });

  it('reads an answer that is not the JSON asked for as nothing, and an empty list as placing nothing', () => {
    expect(readPlacing('I could not tell.', { view, chapterCount: 3 })).toBeNull();
    expect(readPlacing('{"beats": []}', { view, chapterCount: 3 }).size).toBe(0);
  });
});

describe('what the collaborator is told of a structure', () => {
  const view = structureView(threeAct, { beats: { setup: { chapterId: 'c1', by: 'author' }, midpoint: { chapterId: 'c3', how: 'the hulk wakes', by: 'agent' } } }, chapters);

  it('sets out every beat under its part, with where it usually falls and the chapter that carries it', () => {
    const lines = structureLines(view, { chapterCount: 3 }).join('\n');
    expect(lines).toContain('THE STRUCTURE THE AUTHOR CHOSE FOR IT: Three-act.');
    expect(lines).toContain('It has 3 chapters so far; 2 of the 8 beats are placed on a chapter.');
    expect(lines).toContain('  Act II: Confrontation (usually the middle half)');
    // Each beat carries its key, which is what the conversation names when it places one.
    expect(lines).toContain('    - Setup [beat:setup]: The world as it is, and who we follow through it. Usually at the opening. Carried by: chapter 1, "The Carrion Tether", placed by the author.');
    expect(lines).toContain('Carried by: chapter 3, "The Ghost Hulk" (the hulk wakes), as you placed it from the chapters.');
    expect(lines).toContain('    - Climax [beat:climax]: The final confrontation, where the story\'s question is answered. Usually near the end. Carried by: no chapter yet.');
    expect(lines).not.toContain('THE CHAPTER IN VIEW');
  });

  it('says which beats the chapter in view carries, or that it carries none', () => {
    expect(structureLines(view, { chapterCount: 3, chapter: 3 }).at(-1)).toBe('THE CHAPTER IN VIEW IS CHAPTER 3 OF 3. It carries: Midpoint.');
    expect(structureLines(view, { chapterCount: 3, chapter: 2 }).at(-1)).toBe('THE CHAPTER IN VIEW IS CHAPTER 2 OF 3. It carries: none of the beats.');
  });

  it('says whose choice it is when a telling is in view, and nothing at all when the story follows none', () => {
    const telling = structureView(threeAct, undefined, chapters, { of: { id: 's', title: 'The Harrowed Veil' } });
    expect(structureLines(telling, { chapterCount: 3 })[0]).toContain('THE STORY THIS RETELLS, "The Harrowed Veil": Three-act.');
    expect(structureLines(null, { chapterCount: 3 })).toEqual([]);
  });

  it('is told to use it as a guide to pacing, never as a rule, and not to judge a story still being written as late', () => {
    const guidance = STRUCTURE_GUIDANCE.join(' ');
    expect(guidance).toContain('guide to pacing');
    expect(guidance).toContain('never a rule');
    expect(guidance).toContain('place it yourself with a beat change');
    expect(guidance).toContain('Place only what was asked about');
    expect(guidance).toContain('a story still being written has beats ahead of it');
  });
});

describe('a planned length: where a beat usually falls, in chapters', () => {
  const at = (key) => threeAct.beats.find((b) => b.key === key).at;

  it('turns a beat\'s usual stretch of the story into the chapters it reaches into', () => {
    // Five chapters: a quarter of the way in is the second chapter, not the first whose edge it only touches.
    expect(usualChapters(at('setup'), 5)).toEqual({ from: 1, to: 1 });
    expect(usualChapters(at('plot_point_1'), 5)).toEqual({ from: 2, to: 2 });
    expect(usualChapters(at('rising'), 5)).toEqual({ from: 2, to: 3 });
    expect(usualChapters(at('midpoint'), 5)).toEqual({ from: 3, to: 3 });
    expect(usualChapters(at('plot_point_2'), 5)).toEqual({ from: 4, to: 4 });
    expect(usualChapters(at('resolution'), 5)).toEqual({ from: 5, to: 5 });
    // Twelve: the same beats spread over more chapters.
    expect(usualChapters(at('plot_point_1'), 12)).toEqual({ from: 3, to: 4 });
    expect(usualChapters(at('midpoint'), 12)).toEqual({ from: 6, to: 7 });
    expect(usualChapters(at('climax'), 12)).toEqual({ from: 11, to: 12 });
    // One chapter holds everything.
    for (const b of threeAct.beats) expect(usualChapters(b.at, 1)).toEqual({ from: 1, to: 1 });
  });

  it('keeps every structure\'s beats in order and inside the story at any length', () => {
    for (const structure of STRUCTURES) {
      for (const length of [1, 2, 3, 5, 8, 12, 24, 60]) {
        let last = 1;
        for (const b of structure.beats) {
          const usual = usualChapters(b.at, length);
          expect(usual.from).toBeGreaterThanOrEqual(1);
          expect(usual.to).toBeLessThanOrEqual(length);
          expect(usual.to).toBeGreaterThanOrEqual(usual.from);
          expect(usual.from).toBeGreaterThanOrEqual(last);
          last = usual.from;
        }
        expect(usualChapters(structure.beats.at(-1).at, length).to).toBe(length);
      }
    }
  });

  it('reads a planned length kept with a story, never fewer than the chapters it has, and none when none was said', () => {
    expect(plannedLength({ planned: { chapters: 12 } }, 5)).toBe(12);
    expect(plannedLength({ planned: { chapters: 4 } }, 5)).toBe(5);
    expect(plannedLength({ planned: null }, 5)).toBeNull();
    expect(plannedLength({}, 5)).toBeNull();
    expect(plannedLength({ planned: { chapters: 'twelve' } }, 5)).toBeNull();
    expect(plannedLength(undefined, 0)).toBeNull();
  });

  it('says of a beat on a chapter whether that is where it usually falls, earlier or later', () => {
    const view = structureView(threeAct, { beats: {
      setup: { chapterId: 'c1', by: 'author' }, midpoint: { chapterId: 'c1', by: 'author' }, inciting: { chapterId: 'c3', by: 'agent' },
    } }, chapters, { planned: 6 });
    expect(view.planned).toBe(6);
    expect(view.beats.find((b) => b.key === 'setup')).toMatchObject({ usual: { from: 1, to: 1 }, timing: 'usual', due: null });
    expect(view.beats.find((b) => b.key === 'midpoint')).toMatchObject({ usual: { from: 3, to: 4 }, timing: 'early' });
    expect(view.beats.find((b) => b.key === 'inciting')).toMatchObject({ usual: { from: 1, to: 1 }, timing: 'late' });
  });

  it('says of a beat on no chapter whether the chapters where it usually falls are written, being reached, or still to come', () => {
    // Three chapters written of eight planned.
    const view = structureView(threeAct, undefined, chapters, { planned: 8 });
    const due = Object.fromEntries(view.beats.map((b) => [b.key, b.due]));
    expect(due).toMatchObject({ setup: 'passed', inciting: 'passed', plot_point_1: 'passed', rising: 'now', midpoint: 'ahead', climax: 'ahead', resolution: 'ahead' });
    expect(view.beats.every((b) => b.timing === null)).toBe(true);
  });

  it('judges nothing with no planned length', () => {
    const view = structureView(threeAct, { beats: { midpoint: { chapterId: 'c1', by: 'author' } } }, chapters);
    expect(view.planned).toBeNull();
    expect(view.beats.every((b) => b.usual === null && b.timing === null && b.due === null)).toBe(true);
  });

  it('tells the collaborator the planned length, each beat\'s usual chapter, and which are carried early or late', () => {
    const view = structureView(threeAct, { beats: { setup: { chapterId: 'c1', by: 'author' }, midpoint: { chapterId: 'c1', by: 'author' } } }, chapters, { planned: 6 });
    const lines = structureLines(view, { chapterCount: 3 }).join('\n');
    expect(lines).toContain('The author plans it at 6 chapters; it has 3 so far, so 3 are still to come; 2 of the 8 beats are placed on a chapter.');
    expect(lines).toContain('(and which chapter that is, at the length planned)');
    expect(lines).toContain('Usually about halfway (chapters 3 to 4 of 6). Carried by: chapter 1, "The Carrion Tether", placed by the author, EARLIER than usual.');
    expect(lines).toContain('Usually at the opening (chapter 1 of 6). Carried by: chapter 1, "The Carrion Tether", placed by the author.');
    expect(lines).toContain('Usually about a quarter of the way in (chapter 2 of 6). Carried by: no chapter yet, though the chapters where it usually falls are already written.');
    expect(lines).toContain('Usually near the end (chapter 6 of 6). Carried by: no chapter yet, and the chapters where it usually falls are still to come.');
    // Planned at what it has, it is all there.
    expect(structureLines(structureView(threeAct, undefined, chapters, { planned: 3 }), { chapterCount: 3 })[1]).toMatch(/^The author plans it at 3 chapters, and it has them all;/);
    // And told to use those and not to work them out again.
    expect(STRUCTURE_GUIDANCE.join(' ')).toContain('use those, and do not work them out again');
  });
});
