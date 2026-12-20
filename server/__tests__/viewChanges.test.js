/**
 * The changes the conversation may make that are not a record's field or a tie
 * (server/universeViewAgent.js): a beat of a story's structure put on a
 * chapter, and an act added to a story's plan. From the operator, to "Let the
 * conversation place a beat or add an act": yes.
 */
import { describe, expect, it } from 'vitest';
import { buildViewPrompt, chapterWords, readChanges } from '../universeViewAgent.js';

const chapters = [{ number: 1, title: 'Chapter 1: The Carrion Tether' }, { number: 2, title: 'Ambush' }, { number: 3, title: 'The Ghost Hulk' }];
const more = {
  beats: new Map([
    ['s1:midpoint', { key: 'midpoint', beat: 'Midpoint', structure: 'Three-act', story: 'The Harrowed Veil', chapters }],
    ['s1:climax', { key: 'climax', beat: 'Climax', structure: 'Three-act', story: 'The Harrowed Veil', chapters }],
  ]),
  plans: new Map([['s1', { arcId: 'arc-1', title: 'Arc I: The Ghost Signal' }]]),
};
const read = (list) => readChanges(list, new Map(), more);

describe('a chapter, as a change says it', () => {
  it('is its number and its title, without the number said twice', () => {
    expect(chapterWords(chapters[0])).toBe('Chapter 1: The Carrion Tether');
    expect(chapterWords(chapters[2])).toBe('Chapter 3: The Ghost Hulk');
  });
});

describe('a beat placed by the conversation', () => {
  it('is read as a change to the chapter that carries it, carrying what was asked so it can be read again when kept', () => {
    expect(read([{ beat: { story: 'story:s1', beat: 'midpoint', chapter: 3, how: 'the hulk wakes' } }])).toEqual([{
      kind: 'beat', id: 's1:midpoint', name: 'The Harrowed Veil', field: 'chapter', label: 'Midpoint, in Three-act: the chapter that carries it',
      value: 'Chapter 3: The Ghost Hulk', placing: { story: 'story:s1', beat: 'midpoint', chapter: 3, how: 'the hulk wakes' },
    }]);
  });

  it('takes a beat off its chapter with chapter 0, as a change to no chapter', () => {
    expect(read([{ beat: { story: 'story:s1', beat: 'climax', chapter: 0 } }])).toEqual([expect.objectContaining({ kind: 'beat', id: 's1:climax', value: '', placing: expect.objectContaining({ chapter: 0 }) })]);
  });

  it('is no change at all on a chapter the story does not have, a beat its structure has not, or a story with no structure', () => {
    expect(read([
      { beat: { story: 'story:s1', beat: 'midpoint', chapter: 9 } },
      { beat: { story: 'story:s1', beat: 'twist', chapter: 1 } },
      { beat: { story: 'story:elsewhere', beat: 'midpoint', chapter: 1 } },
      { beat: { story: 'character:s1', beat: 'midpoint', chapter: 1 } },
      { beat: { story: 'story:s1', beat: 'midpoint', chapter: 'two' } },
    ])).toEqual([]);
  });

  it('is one change for each beat, the last said', () => {
    const got = read([{ beat: { story: 'story:s1', beat: 'midpoint', chapter: 1 } }, { beat: { story: 'story:s1', beat: 'midpoint', chapter: 2 } }]);
    expect(got).toHaveLength(1);
    expect(got[0].value).toBe('Chapter 2: Ambush');
  });

  it('is read the same from what it carried when it is kept', () => {
    const [first] = read([{ beat: { story: 'story:s1', beat: 'midpoint', chapter: 3, how: 'the hulk wakes' } }]);
    expect(read([{ beat: first.placing }])).toEqual([first]);
  });
});

describe('an act added by the conversation', () => {
  it('is read as a change to the story\'s plan, shown as it will read, carrying what was asked', () => {
    const [act] = read([{ act: { story: 'story:s1', title: 'The long dark', summary: 'They drift.', beats: ['The air runs low.', ' ', 'A light answers.'] } }]);
    expect(act).toMatchObject({
      kind: 'newact', name: 'Arc I: The Ghost Signal', field: 'act', label: 'A new act, after its last',
      value: 'The long dark\nThey drift.\n- The air runs low.\n- A light answers.',
      adding: { story: 'story:s1', title: 'The long dark', summary: 'They drift.', beats: ['The air runs low.', 'A light answers.'] },
    });
    expect(act.id).toMatch(/^arc-1:\w+$/);
  });

  it('has the same name whenever its words are the same, and another when they differ', () => {
    const one = read([{ act: { story: 'story:s1', title: 'The long dark' } }])[0];
    expect(read([{ act: one.adding }])[0].id).toBe(one.id);
    expect(read([{ act: { story: 'story:s1', title: 'The short dark' } }])[0].id).not.toBe(one.id);
    // Two different acts in one answer are two changes.
    expect(read([{ act: { story: 'story:s1', title: 'One' } }, { act: { story: 'story:s1', title: 'Two' } }])).toHaveLength(2);
  });

  it('is no change for a story with no plan, or with nothing said of the act', () => {
    expect(read([{ act: { story: 'story:elsewhere', title: 'An act' } }, { act: { story: 'story:s1', title: ' ', beats: [] } }])).toEqual([]);
  });
});

describe('what the conversation is told it may do for the story in view', () => {
  const prompt = (item) => buildViewPrompt({ universe: { title: 'U' }, index: [], item, message: 'Hello' });
  const story = { kind: 'story', id: 's1', name: 'The Harrowed Veil', chapters: [] };

  it('offers placing a beat only where the story follows a structure, and adding an act only where it has a plan', () => {
    const both = prompt({ ...story, structure: { name: 'Three-act', summary: '', parts: [], beats: [], planned: null }, plan: { id: 'arc-1', title: 'P', brief: '', throughline: '', keptOut: [], acts: [], loose: [], sharedWith: [] } });
    expect(both).toContain('FOR THE STORY IN VIEW, "changes" may also hold:');
    expect(both).toContain('{"beat": {"story": "story:s1"');
    expect(both).toContain('{"act": {"story": "story:s1"');
    const structureOnly = prompt({ ...story, structure: { name: 'Three-act', summary: '', parts: [], beats: [], planned: null } });
    expect(structureOnly).toContain('{"beat": {"story": "story:s1"');
    expect(structureOnly).not.toContain('{"act": {');
    expect(prompt(story)).not.toContain('FOR THE STORY IN VIEW');
    expect(prompt({ kind: 'place', id: 'p', name: 'A place' })).not.toContain('FOR THE STORY IN VIEW');
  });

  it('names the story a chapter in view belongs to, since that is where a beat is placed', () => {
    const chapter = { kind: 'chapter', id: 'c1', name: 'Ambush', story: { id: 's1', name: 'The Harrowed Veil' }, prose: '', structure: { name: 'Three-act', summary: '', parts: [], beats: [], planned: null }, position: { number: 2, of: 3 } };
    expect(prompt(chapter)).toContain('{"beat": {"story": "story:s1"');
  });
});
