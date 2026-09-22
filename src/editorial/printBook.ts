import type { WorkPage } from './api';
import { isCover } from './pageDesign';

/**
 * A picture book on paper is its pages, not its prose: the words are on
 * the pages already. Each page is a leaf; a spread is two leaves, its left
 * half and its right, and they have to face each other, so a blank leaf
 * goes in before a spread that would otherwise start on a right-hand page.
 * The cover is the first leaf, alone on the right as a book opens.
 */
export interface Leaf { page: WorkPage; half?: 'left' | 'right' }

export function bookLeaves(cover: WorkPage | null, pages: WorkPage[]): Array<Leaf | null> {
  const out: Array<Leaf | null> = [];
  if (cover) out.push({ page: cover });
  for (const page of pages) {
    if (page.id === cover?.id || isCover(page.design)) continue;
    if (page.design?.format === 'spread') {
      // Leaf numbers run from one; the left half must take an even one.
      if ((out.length + 1) % 2 === 1) out.push(null);
      out.push({ page, half: 'left' }, { page, half: 'right' });
    } else out.push({ page });
  }
  return out;
}

/**
 * Leaves as they face each other when the book is open: leaf one alone on
 * the right, then two and three, four and five. Leaf numbers from one; 0 is
 * no leaf, the blank the first page faces.
 */
export function facing(count: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let left = 0; left <= count; left += 2) out.push([left, left + 1 <= count ? left + 1 : 0]);
  return out;
}

/** Which opening of the book a leaf is on: leaf one opens alone, two and three together. */
export const openingOf = (leaf: number): number => Math.floor(leaf / 2);

/** One leaf of a picture book: half a landscape letter sheet, upright. */
export const LEAF_RATIO = 5.5 / 8.5;

/**
 * A spread's half on a leaf: the spread at twice the leaf's width when it
 * is the shape of two leaves, narrower when it is taller than that, and
 * centered across the two leaves, so the left leaf shows its left half and
 * the right leaf the rest, and centered down the leaf when shorter than
 * it. The offsets are worked out rather than left to a transform, which
 * paged output has been seen to apply differently on the two leaves.
 * Widths are in per cent of the leaf's width, the top in per cent of its
 * height.
 */
export const halfStyle = (ratio: number, half: 'left' | 'right', leaf: number, leafRatio = LEAF_RATIO) => {
  const width = 2 * leaf * Math.min(1, ratio / (2 * leafRatio));
  const left = half === 'left' ? leaf - width / 2 : -width / 2;
  const height = (width / leaf) * leafRatio / ratio * leaf;
  return { width: `${width}%`, left: `${left}%`, top: `${Math.max(0, (leaf - height) / 2)}%` };
};

/**
 * The shape of an opening on the screen, where there is no paper to fill:
 * as wide as a spread and as tall as the tallest thing on it, a spread at
 * the spread's width or a single page at half of it. Two standard leaves
 * make the standard opening; a spread sized to its picture is read at its
 * own shape. Ratios are width over height; a blank leaf has none.
 */
export function openingRatio(left: { ratio: number; half?: 'left' | 'right' } | null, right: { ratio: number; half?: 'left' | 'right' } | null): number {
  const heights = [left, right].filter((l): l is NonNullable<typeof l> => Boolean(l))
    .map((l) => (l.half ? 2 * LEAF_RATIO : LEAF_RATIO) * 8.5 / l.ratio);
  const height = heights.length ? Math.max(...heights) : 8.5;
  return (2 * LEAF_RATIO * 8.5) / height;
}
