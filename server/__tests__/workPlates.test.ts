import { describe, expect, it } from 'vitest';
import { toParagraphs } from '../../src/editorial/readerText';
import { isPlated, isReadable } from '../../src/editorial/workFormats';
import { proseParagraphs } from '../workPages.js';
import { buildWorkPlatesPrompt, checkWorkPlatesAnswer } from '../workAgent.js';
import { isPlated as serverIsPlated, WORK_FORMS } from '../workForms.js';

/**
 * A plate is placed by counting passages, so the count the studio shows, the
 * count the agent is given, and the count the reader renders against all have
 * to be one count. Two splits and every plate in a chapter lands one passage
 * out -- silently, and only in the reading.
 */
describe('the passages a plate is placed between', () => {
  const CASES = [
    'One.\n\nTwo.\n\nThree.',
    'One.\n\n\n\nTwo.',
    '\n\n  \n\nOnly one.\n\n   ',
    'A line\nwrapped inside a passage.\n\nThe next one.',
    '',
    'No breaks at all.',
    'Trailing break.\n\n',
  ];

  it('splits prose exactly the way the reader splits it', () => {
    for (const prose of CASES) {
      expect(proseParagraphs(prose), JSON.stringify(prose)).toEqual(toParagraphs(prose).map((p) => p.text));
    }
  });

  it('agrees with the reader on what nothing looks like', () => {
    expect(proseParagraphs(null)).toEqual([]);
    expect(proseParagraphs(undefined)).toEqual([]);
  });
});

describe('the forms whose pictures are placed into prose', () => {
  it('are the same two on both sides, and both are read as prose', () => {
    const plated = Object.keys(WORK_FORMS).filter((key) => serverIsPlated(key));
    expect(plated.sort()).toEqual(['childrens_book', 'illustrated_novel']);
    for (const key of plated) {
      expect(isPlated(key), key).toBe(true);
      expect(isReadable(key), key).toBe(true);
      // A plated form is prose. Written as a script it would have no passages
      // for its plates to fall between.
      expect(WORK_FORMS[key].script, key).toBe(false);
    }
    for (const key of Object.keys(WORK_FORMS)) {
      expect(isPlated(key), key).toBe(serverIsPlated(key));
    }
  });
});

describe('what the agent proposes for a chapter of prose', () => {
  const plates = (list: unknown) => checkWorkPlatesAnswer({ plates: list }, 20);

  it('keeps a placement and its pictures', () => {
    expect(plates([{ afterParagraph: 7, note: 'The drift', panels: [{ framing: 'Wide', description: 'The boneyard.' }] }]))
      .toEqual({ plates: [{ afterParagraph: 7, note: 'The drift',
        panels: [{ framing: 'Wide', description: 'The boneyard.', caption: '', dialogue: [], sfx: [] }] }] });
  });

  it('holds a plate inside the prose it is placed in', () => {
    // Placed past the end, it would be a picture nobody reaches.
    expect(plates([{ afterParagraph: 900, panels: [{ description: 'A face.' }] }])?.plates[0].afterParagraph).toBe(20);
    expect(plates([{ afterParagraph: 0, panels: [{ description: 'A face.' }] }])?.plates[0].afterParagraph).toBe(0);
  });

  it('drops a plate with no place, or no picture, and refuses an empty answer', () => {
    expect(plates([{ panels: [{ description: 'Nowhere.' }] }])).toBeNull();
    expect(plates([{ afterParagraph: -2, panels: [{ description: 'Nowhere.' }] }])).toBeNull();
    expect(plates([{ afterParagraph: 3, panels: [] }])).toBeNull();
    expect(plates([{ afterParagraph: 3, panels: [{ description: '' }] }])).toBeNull();
    expect(plates([])).toBeNull();
    expect(checkWorkPlatesAnswer(null, 20)).toBeNull();
  });

  it('gives a plate no dialogue and no sound, because a plate is looked at', () => {
    const kept = plates([{ afterParagraph: 2, panels: [{ description: 'A face.', dialogue: [{ speaker: 'X', line: 'Hi' }], sfx: ['BANG'] }] }]);
    expect(kept?.plates[0].panels[0]).toMatchObject({ dialogue: [], sfx: [] });
  });
});

describe('the prompt that places them', () => {
  const base = {
    work: { title: 'Chapter 1', description: 'The drift' },
    chain: [], children: [], cast: [], refs: [], arcs: [],
    form: 'illustrated_novel', audience: 'pg13',
  };

  it('numbers the passages, because the number is the placement', () => {
    const { prompt } = buildWorkPlatesPrompt({ ...base, paragraphs: ['First passage.', 'Second passage.'] });
    expect(prompt).toContain('  1. First passage.');
    expect(prompt).toContain('  2. Second passage.');
    expect(prompt).toContain('THE AUDIENCE: PG-13');
    expect(prompt).toContain('an illustrated novel');
    expect(prompt).toContain('"afterParagraph"');
  });

  it('asks for one picture for a spread of a picture book, and several for a chapter', () => {
    expect(buildWorkPlatesPrompt({ ...base, paragraphs: ['A.'] }).prompt).toContain('three to five plates');
    expect(buildWorkPlatesPrompt({ ...base, form: 'childrens_book', paragraphs: ['A.'] }).prompt)
      .toContain('one plate for this spread');
  });

  it('says so rather than inventing passages when there is no prose', () => {
    expect(buildWorkPlatesPrompt({ ...base, paragraphs: [] }).prompt).toContain('NO PROSE YET');
  });

  it('carries an objection back with what it proposed', () => {
    const { prompt } = buildWorkPlatesPrompt({
      ...base,
      paragraphs: ['A.'],
      previous: { plates: [{ afterParagraph: 1, panels: [{ description: 'A ship.' }] }] },
      note: 'Too many ships.',
    });
    expect(prompt).toContain('SENT BACK');
    expect(prompt).toContain('Too many ships.');
  });
});
