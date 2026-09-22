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
