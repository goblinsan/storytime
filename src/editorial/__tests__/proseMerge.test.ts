import { describe, expect, it } from 'vitest';
import { mergeProse, settle } from '../proseMerge';

const text = (...paragraphs: string[]) => paragraphs.join('\n\n');

describe('mergeProse', () => {
  const base = text('one', 'two', 'three', 'four', 'five');

  it('lays the proposal onto the text as it stands, keeping what changed since', () => {
    // A fix put in force since changed "two"; the proposal, written against
    // the original, rewrote "four" and "five".
    const current = text('one', 'two, fixed', 'three', 'four', 'five');
    const proposed = text('one', 'two', 'three', 'four, revised', 'five, revised');
    const merged = mergeProse(base, current, proposed);
    expect(merged.conflicts).toEqual([]);
    expect(settle(merged, [])).toBe(text('one', 'two, fixed', 'three', 'four, revised', 'five, revised'));
    expect(merged.kept).toBe(1);
    expect(merged.applied).toBe(1);
  });

  it('is the proposal itself when nothing changed since', () => {
    const proposed = text('one', 'two', 'three, revised', 'four');
    expect(settle(mergeProse(base, base, proposed), [])).toBe(proposed);
  });

  it('carries a paragraph the proposal split, and one the text since split', () => {
    const current = text('one', 'two', 'three', 'four', 'five', 'six, added since');
    const proposed = text('one', 'two', 'three. Split', 'into two', 'four', 'five');
    expect(settle(mergeProse(base, current, proposed), []))
      .toBe(text('one', 'two', 'three. Split', 'into two', 'four', 'five', 'six, added since'));
  });

  it('is a conflict where both changed the same paragraph, settled either way', () => {
    const current = text('one', 'two, fixed', 'three', 'four', 'five');
    const proposed = text('one', 'two, revised', 'three', 'four', 'five');
    const merged = mergeProse(base, current, proposed);
    expect(merged.conflicts).toEqual([{ base: ['two'], current: ['two, fixed'], proposed: ['two, revised'] }]);
    expect(settle(merged, ['current'])).toBe(current);
    expect(settle(merged, ['proposed'])).toBe(proposed);
  });

  it('is not a conflict when both made the same change', () => {
    const same = text('one', 'two, fixed', 'three', 'four', 'five');
    const merged = mergeProse(base, same, same);
    expect(merged.conflicts).toEqual([]);
    expect(settle(merged, [])).toBe(same);
  });

  it('a whole rewrite against a text fixed since is one conflict, not silent loss', () => {
    const current = text('one', 'two, fixed', 'three');
    const proposed = text('entirely', 'new', 'prose');
    const merged = mergeProse(text('one', 'two', 'three'), current, proposed);
    expect(merged.conflicts).toHaveLength(1);
    expect(settle(merged, ['proposed'])).toBe(proposed);
    expect(settle(merged, ['current'])).toBe(current);
  });

  it('settles several conflicts in order', () => {
    const current = text('one, fixed', 'two', 'three, fixed');
    const proposed = text('one, revised', 'two', 'three, revised');
    const merged = mergeProse(text('one', 'two', 'three'), current, proposed);
    expect(merged.conflicts).toHaveLength(2);
    expect(settle(merged, ['current', 'proposed'])).toBe(text('one, fixed', 'two', 'three, revised'));
  });
});
