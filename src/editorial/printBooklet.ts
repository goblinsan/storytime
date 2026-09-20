/**
 * A booklet: letter sheets printed on both sides, folded in half and stapled
 * along the fold. Each sheet carries four leaves, two a side, and the leaves
 * have to be laid out from the outside in so that, folded, they read in
 * order. Eight leaves go 8|1 on the first sheet's front, 2|7 on its back,
 * 6|3 and 4|5 on the second. Leaf numbers past the count are blank.
 */
export interface Imposed {
  sheet: number;
  side: 'front' | 'back';
  /** Leaf numbers, from one; 0 is a blank leaf. */
  left: number;
  right: number;
}

export function impose(count: number): Imposed[] {
  const n = Math.max(4, Math.ceil(count / 4) * 4);
  const leaf = (k: number) => (k > count ? 0 : k);
  const out: Imposed[] = [];
  for (let s = 0; s < n / 4; s += 1) {
    out.push({ sheet: s + 1, side: 'front', left: leaf(n - 2 * s), right: leaf(1 + 2 * s) });
    out.push({ sheet: s + 1, side: 'back', left: leaf(2 + 2 * s), right: leaf(n - 1 - 2 * s) });
  }
  return out;
}
