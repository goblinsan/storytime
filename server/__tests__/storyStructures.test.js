/**
 * The story structures an author can hold a story to (server/storyStructures.js):
 * the patterns themselves, what is kept of one with a story, and what the
 * collaborator is asked and told.
 */
import { describe, expect, it } from 'vitest';
import {
  STRUCTURES, STRUCTURE_GUIDANCE, beatsToPlace, buildPlacingPrompt, keptStructure, readPlacing, structureByKey, structureChoices, structureLines, structureView,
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

  it('counts a placement on a chapter that is gone as no placement, and the author saying "none yet" as theirs', () => {
    const view = structureView(threeAct, { beats: { setup: { chapterId: 'gone', by: 'author' }, climax: { chapterId: null, by: 'author' } } }, chapters);
    expect(view.beats.find((b) => b.key === 'setup')).toMatchObject({ chapter: null, by: null });
    expect(view.beats.find((b) => b.key === 'climax')).toMatchObject({ chapter: null, by: 'author' });
    // The collaborator may place the first again; never the second.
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
  const view = structureView(threeAct, { beats: { midpoint: { chapterId: 'c2', by: 'author' }, climax: { chapterId: null, by: 'author' } } }, chapters);

  it('sets out the beats with what each is and where it usually falls, names what the author placed, and asks for gaps to be left', () => {
    const prompt = buildPlacingPrompt({ universe: { title: 'Void Requiem' }, story: { title: 'The Harrowed Veil', premise: 'A hunter is drawn in.' }, view, chapterLines: ['1. The Carrion Tether', '2. Ambush'] });
    expect(prompt).toContain('THE STRUCTURE: Three-act.');
    expect(prompt).toContain('  inciting: Inciting incident. What disturbs that world and sets the story going. Usually about a tenth of the way in, in Act I: Setup.');
    expect(prompt).toMatch(/THE AUTHOR HAS PLACED THESE THEMSELVES\.[^\n]*\n {2}midpoint: chapter 2\n {2}climax: no chapter carries it/);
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
    expect(lines).toContain('    - Setup: The world as it is, and who we follow through it. Usually at the opening. Carried by: chapter 1, "The Carrion Tether", placed by the author.');
    expect(lines).toContain('Carried by: chapter 3, "The Ghost Hulk" (the hulk wakes), as you placed it from the chapters.');
    expect(lines).toContain('    - Climax: The final confrontation, where the story\'s question is answered. Usually near the end. Carried by: no chapter yet.');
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
    expect(guidance).toContain('a story still being written has beats ahead of it');
  });
});
