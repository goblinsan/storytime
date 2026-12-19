/**
 * Where each name on a map goes, so that names do not cover one another.
 *
 * A mark's dot sits on its spot; its name can run to the right of the dot, to
 * the left, below or above. Marks are taken left to right, and each takes the
 * first side where its name stays on the sheet and covers no name or dot
 * placed before it, or the side that covers least when none is clear. Sizes
 * are estimated from the name's length, which is near enough to keep names
 * apart; the name itself is drawn at its own size.
 */

export type Side = 'right' | 'left' | 'below' | 'above';
export interface Marked { id: string; name: string; x: number; y: number; extra?: number }
interface Box { left: number; top: number; right: number; bottom: number }

/** A name's size on the sheet, in pixels: about this much a letter at the plate's type size, plus its padding. */
const LETTER = 7.3;
const PAD = 20;
const TALL = 24;
/** The dot, and the room between it and its name. */
const DOT = 12;
const GAP = 4;
const SIDES: Side[] = ['right', 'left', 'below', 'above'];

const covered = (a: Box, b: Box) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** The box a name takes on a side of its dot at (px, py). */
export function boxAt(side: Side, px: number, py: number, wide: number): Box {
  const reach = DOT / 2 + GAP;
  if (side === 'right') return { left: px + reach, top: py - TALL / 2, right: px + reach + wide, bottom: py + TALL / 2 };
  if (side === 'left') return { left: px - reach - wide, top: py - TALL / 2, right: px - reach, bottom: py + TALL / 2 };
  if (side === 'below') return { left: px - wide / 2, top: py + reach, right: px + wide / 2, bottom: py + reach + TALL };
  return { left: px - wide / 2, top: py - reach - TALL, right: px + wide / 2, bottom: py - reach };
}

/** The side each mark's name takes on a sheet of this size, by the mark's id. */
export function sidesFor(marks: Marked[], sheetWide: number, sheetTall: number): Map<string, Side> {
  const out = new Map<string, Side>();
  if (!(sheetWide > 0 && sheetTall > 0)) return out;
  const dots = marks.map((m) => {
    const px = m.x * sheetWide; const py = m.y * sheetTall;
    return { id: m.id, box: { left: px - DOT / 2, top: py - DOT / 2, right: px + DOT / 2, bottom: py + DOT / 2 } };
  });
  const placed: Box[] = [];
  for (const m of [...marks].sort((a, b) => a.x - b.x || a.y - b.y)) {
    const px = m.x * sheetWide; const py = m.y * sheetTall;
    const wide = m.name.length * LETTER + PAD + (m.extra ?? 0);
    let best: { side: Side; cost: number } | null = null;
    for (const side of SIDES) {
      const box = boxAt(side, px, py, wide);
      const off = Math.max(0, -box.left) + Math.max(0, box.right - sheetWide) + Math.max(0, -box.top) + Math.max(0, box.bottom - sheetTall);
      const cost = off * TALL
        + placed.reduce((sum, other) => sum + covered(box, other), 0)
        + dots.reduce((sum, d) => sum + (d.id === m.id ? 0 : covered(box, d.box) * 2), 0);
      if (!best || cost < best.cost) best = { side, cost };
      if (cost === 0) break;
    }
    const side = best?.side ?? 'right';
    out.set(m.id, side);
    placed.push(boxAt(side, px, py, wide));
  }
  return out;
}
