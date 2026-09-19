import { describe, expect, it } from 'vitest';
import { fixAnchor, fixBrief, fixPassageOf, passageOf } from '../readerFix';
import { toParagraphs } from '../readerText';

describe('passageOf', () => {
  it('names the paragraph the selection starts in and the words selected', () => {
    expect(passageOf('p0', 'p0', '  still   remembered\nthe ')).toEqual({ paragraph: 0, excerpt: 'still remembered the' });
    expect(passageOf('p3', 'p4', 'across two')).toEqual({ paragraph: 3, excerpt: 'across two' });
  });

  it('is nothing for an empty selection, or one that starts or ends outside the prose', () => {
    expect(passageOf('p0', 'p0', '   ')).toBeNull();
    expect(passageOf(null, 'p0', 'from the title')).toBeNull();
    expect(passageOf('p0', null, 'into a caption')).toBeNull();
    expect(passageOf('title', 'p0', 'x')).toBeNull();
  });

  it('cuts a long selection short rather than quoting the chapter', () => {
    const got = passageOf('p1', 'p1', 'word '.repeat(300))!;
    expect(got.paragraph).toBe(1);
    expect(got.excerpt.length).toBeLessThanOrEqual(601);
    expect(got.excerpt.endsWith('…')).toBe(true);
  });
});

describe('fixBrief', () => {
  it('quotes the passage, counts paragraphs from one, and asks that nothing else move', () => {
    const brief = fixBrief({ paragraph: 3, excerpt: 'the smell of the Warrens burning' }, 'Say it more simply.');
    expect(brief).toContain('In paragraph 4');
    expect(brief).toContain('«the smell of the Warrens burning»');
    expect(brief).toContain('Say it more simply.');
    expect(brief).toContain('Every other sentence of the part stays exactly as it is.');
  });

  it('asks for a plain fix when nothing was said', () => {
    expect(fixBrief({ paragraph: 0, excerpt: 'x' }, '  ')).toContain('make it read more clearly');
  });
});

describe('a filed fix', () => {
  it('remembers its passage, and only a well-formed one', () => {
    expect(fixPassageOf({ passage: { paragraph: 2, excerpt: 'so' } })).toEqual({ paragraph: 2, excerpt: 'so' });
    expect(fixPassageOf({ passage: { paragraph: '2' } })).toBeNull();
    expect(fixPassageOf({})).toBeNull();
  });

  it('links to its paragraph while the paragraph is still there', () => {
    const paragraphs = toParagraphs('a\n\nb');
    expect(fixAnchor({ paragraph: 1, excerpt: 'b' }, paragraphs)).toBe('#p1');
    expect(fixAnchor({ paragraph: 5, excerpt: 'gone' }, paragraphs)).toBeNull();
  });
});
