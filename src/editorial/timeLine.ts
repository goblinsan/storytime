/**
 * Where everything on a drawn timeline goes.
 *
 * Years run left to right, and each event sits at its year. Two things keep
 * that readable on a real chronicle. Years with nothing in them fold: a short
 * stretch keeps its length, a long one is cut to a fixed gap that says how
 * many years it skips, so three empty centuries do not push both ends off the
 * page. And a crowded year opens out: its events stand side by side in the
 * order they happened, the year as wide as they need.
 *
 * An event that runs over several years (it holds others) is a span from its
 * first year to its last. Names sit in rows above the line, each joined to
 * its mark by a stem, and each begins at its stem and runs to the right. A
 * name takes the lowest row where it covers no other name and crosses no
 * other event's stem, which makes close neighbors step down like a staircase,
 * the earliest highest, so they read from the top in the order they happened
 * and it is always plain which name belongs to which mark. The marks are
 * drawn in a little so the last names stay on the sheet; when even that is
 * not room enough, the sheet grows past the room and scrolls sideways. Sizes
 * are estimated from the name's length, which is near enough to keep names
 * apart; the name itself is drawn at its own size.
 */

export interface Moment { id: string; name: string; from: number; to: number; inside: number }
export interface Placed {
  id: string;
  /** The mark, and for a span the far end of it. */
  x: number; x2: number; span: boolean;
  /** The name: its row above the line (0 is nearest), where it starts, and how wide it is taken to be. */
  row: number; left: number; wide: number;
}
export interface Fold { x: number; x2: number; years: number }
export interface Tick { x: number; x2: number; year: number }
export interface Drawing { wide: number; rows: number; placed: Placed[]; ticks: Tick[]; folds: Fold[] }

/** A name's size on the sheet, in pixels: about this much a letter, plus its padding, plus the count it carries. */
const LETTER = 7.3;
const PAD = 20;
const COUNT = 26;
/** The room between two marks in one year, and what an empty year takes while it is not folded. */
const STEP = 30;
const YEAR = 9;
/** How far the marks may be drawn in so that the last names stay on the sheet, and how far out they may be spread. */
const TIGHTEST = 0.7;
const LOOSEST = 2.4;
/** Empty years past this many fold, to this width. */
const FOLD_AFTER = 12;
const FOLDED = 44;
/** Room at each end of the line. */
const EDGE = 16;
const GAP = 8;

export const nameWide = (m: Pick<Moment, 'name' | 'inside'>) => m.name.length * LETTER + PAD + (m.inside ? COUNT : 0);

/** The room a year's number takes under the line. */
const NUMBER = 34;
/**
 * Which years are numbered under the line. Where years stand closer than their numbers are wide, a number that
 * would run into the one before it is left out, so a run of close years shows its first and whichever next has room.
 */
export function numbered(ticks: Tick[]): Tick[] {
  const out: Tick[] = [];
  let last = -Infinity;
  for (const t of ticks) {
    const center = (t.x + t.x2) / 2;
    if (center - last < NUMBER) continue;
    out.push(t);
    last = center;
  }
  return out;
}

/** Lays the moments out, in the order given (the order they happened), on a sheet at least `room` pixels wide. */
export function layOut(moments: Moment[], room: number): Drawing {
  if (!moments.length) return { wide: Math.max(0, room), rows: 0, placed: [], ticks: [], folds: [] };
  const years = [...new Set(moments.flatMap((m) => [m.from, m.to]))].sort((a, b) => a - b);
  const starting = new Map<number, Moment[]>();
  for (const m of moments) starting.set(m.from, [...(starting.get(m.from) ?? []), m]);

  // First in its own units: each year as wide as the marks it holds, each empty stretch as long as it is, or folded.
  const slots = years.map((year) => ({ year, wide: Math.max(1, starting.get(year)?.length ?? 0) * STEP }));
  const gaps = years.slice(1).map((year, i) => {
    const empty = year - years[i] - 1;
    return { years: year - years[i], folded: empty > FOLD_AFTER, wide: empty > FOLD_AFTER ? FOLDED : empty * YEAR };
  });
  const natural = slots.reduce((sum, s) => sum + s.wide, 0) + gaps.reduce((sum, g) => sum + g.wide, 0);
  // Then stretched to the room there is, never squeezed below the least: a long chronicle scrolls sideways instead.
  const draw = (stretch: number) => {
    const ticks: Tick[] = [];
    const folds: Fold[] = [];
    let x = EDGE;
    slots.forEach((slot, i) => {
      const wide = slot.wide * stretch;
      ticks.push({ x, x2: x + wide, year: slot.year });
      x += wide;
      const gap = gaps[i];
      if (gap) {
        // A fold keeps its width: it stands for years that are not drawn.
        const gapWide = gap.folded ? gap.wide : gap.wide * stretch;
        if (gap.folded) folds.push({ x, x2: x + gapWide, years: gap.years });
        x += gapWide;
      }
    });
    const tickOf = new Map(ticks.map((t) => [t.year, t]));
    const marks = [...starting.entries()].sort((a, b) => a[0] - b[0]).flatMap(([year, here]) => {
      const tick = tickOf.get(year)!;
      return here.map((m, i) => {
        const at = tick.x + ((i + 0.5) * (tick.x2 - tick.x)) / here.length;
        return { m, at, end: m.to > m.from ? tickOf.get(m.to)!.x2 : at, nameW: nameWide(m), left: at - GAP };
      });
    });
    // How far the names reach: the sheet has to hold the last of them.
    const reach = Math.max(x + EDGE, ...marks.map((k) => k.left + k.nameW + 2));
    return { ticks, folds, marks, reach };
  };
  const full = Math.max(TIGHTEST, Math.min(LOOSEST, (room - EDGE * 2) / natural));
  let laid = draw(full);
  if (laid.reach > room && full > TIGHTEST) {
    // The marks are drawn in until the names fit the room, or as far as they can be.
    let tight = TIGHTEST;
    let loose = full;
    for (let i = 0; i < 12; i += 1) {
      const mid = (tight + loose) / 2;
      if (draw(mid).reach > room) loose = mid; else tight = mid;
    }
    laid = draw(tight);
  }
  const { ticks, folds, marks } = laid;
  const wide = Math.max(room, laid.reach);

  // Names are set from the right-hand end, each in the lowest row that is clear, so that neighbors whose names
  // would run into each other step down from left to right: a staircase, with no stem crossed.
  const set: Array<{ at: number; row: number; left: number; right: number }> = [];
  const rowOf = new Map<string, number>();
  for (const k of [...marks].sort((a, b) => b.at - a.at)) {
    const right = k.left + k.nameW;
    const covers = (r: number) => set.some((o) => o.row === r && k.left < o.right + GAP && o.left < right + GAP);
    // A stem runs from the line up to its name: this name must not lie across one that goes higher,
    const crossesStem = (r: number) => set.some((o) => o.row > r && o.at > k.left - 2 && o.at < right + 2);
    // and this name's own stem must not run through a name set lower down.
    const stemCrosses = (r: number) => set.some((o) => o.row < r && k.at > o.left - 2 && k.at < o.right + 2);
    // The lowest row that is clear of all three; failing that, the lowest where at least no name is covered.
    const tallest = set.reduce((most, o) => Math.max(most, o.row), -1) + 1;
    let row = -1;
    for (let r = 0; r <= tallest && row < 0; r += 1) if (!covers(r) && !crossesStem(r) && !stemCrosses(r)) row = r;
    for (let r = 0; r <= tallest && row < 0; r += 1) if (!covers(r)) row = r;
    set.push({ at: k.at, row, left: k.left, right });
    rowOf.set(k.m.id, row);
  }
  const placed: Placed[] = marks.map((k) => ({
    id: k.m.id, x: k.at, x2: k.end, span: k.m.to > k.m.from, row: rowOf.get(k.m.id)!, left: k.left, wide: k.nameW,
  }));
  const rows = { length: placed.reduce((most, p) => Math.max(most, p.row + 1), 0) };
  return { wide, rows: rows.length, placed, ticks, folds };
}
