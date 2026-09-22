import { describe, expect, it } from 'vitest';
import { bookLeaves, facing } from '../printBook';
import type { WorkPage } from '../api';

const page = (id: string, format?: string, role?: string): WorkPage =>
  ({ id, pageNumber: 1, note: '', panels: [], design: { ...(format ? { format } : {}), ...(role ? { role } : {}) } } as unknown as WorkPage);

describe('a picture book on paper', () => {
  it('is its pages: the cover first, a single page a leaf, a spread two leaves', () => {
    const leaves = bookLeaves(page('c', 'cover', 'cover'), [page('1', 'page'), page('2', 'spread'), page('3', 'page')]);
    // The cover is leaf one and page 1 leaf two, so the spread waits for four and five.
    expect(leaves.map((l) => (l ? `${l.page.id}${l.half ? `:${l.half}` : ''}` : '-'))).toEqual(['c', '1', '-', '2:left', '2:right', '3']);
  });

  it('puts a blank in so a spread faces itself rather than straddling a page turn', () => {
    const leaves = bookLeaves(null, [page('1', 'page'), page('2', 'page'), page('3', 'spread')]);
    // Leaves 1 and 2 leave leaf 3 on the right; the spread waits for 4 and 5.
    expect(leaves.map((l) => (l ? l.page.id + (l.half ?? '') : '-'))).toEqual(['1', '2', '-', '3left', '3right']);
  });

  it('leaves the cover out of the pages when it is among them', () => {
    const cover = page('c', 'cover', 'cover');
    expect(bookLeaves(cover, [cover, page('1', 'page')]).map((l) => l?.page.id)).toEqual(['c', '1']);
  });

  it('faces the leaves as an open book does: one alone, then two by two', () => {
    expect(facing(5)).toEqual([[0, 1], [2, 3], [4, 5]]);
    expect(facing(4)).toEqual([[0, 1], [2, 3], [4, 0]]);
    // Fourteen pages behind a cover open as seven spreads.
    expect(facing(15)).toHaveLength(8);
    expect(facing(15).slice(1)).toHaveLength(7);
  });
});

describe('turning to a leaf', () => {
  it('opens the book where that leaf is', async () => {
    const { openingOf } = await import('../printBook');
    expect([1, 2, 3, 4, 5].map(openingOf)).toEqual([0, 1, 1, 2, 2]);
    expect(facing(5)[openingOf(4)]).toEqual([4, 5]);
  });
});

describe('the shape of an opening on the screen', () => {
  it('is two standard leaves for a standard book, and the spread\'s own shape for a spread sized to its picture', async () => {
    const { openingRatio, halfStyle, LEAF_RATIO } = await import('../printBook');
    expect(openingRatio({ ratio: LEAF_RATIO }, { ratio: LEAF_RATIO })).toBeCloseTo(11 / 8.5);
    expect(openingRatio(null, { ratio: LEAF_RATIO })).toBeCloseTo(11 / 8.5);
    // A spread 11 by 6.6, read at 11 by 6.6.
    const sized = openingRatio({ ratio: 11 / 6.6, half: 'left' }, { ratio: 11 / 6.6, half: 'right' });
    expect(sized).toBeCloseTo(11 / 6.6);
    // On such an opening the halves fill it exactly, nothing above or below.
    expect(halfStyle(11 / 6.6, 'left', 100, sized / 2)).toEqual({ width: '200%', left: '0%', top: '0%' });
    // Two single pages of different heights: the opening is as tall as the taller.
    expect(openingRatio({ ratio: 5.5 / 6 }, { ratio: LEAF_RATIO })).toBeCloseTo(11 / 8.5);
    expect(openingRatio({ ratio: 5.5 / 6 }, { ratio: 5.5 / 7 })).toBeCloseTo(11 / 7);
  });
});
