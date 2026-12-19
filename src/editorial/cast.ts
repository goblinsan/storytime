/**
 * The cast page's own reckoning: who the canon places alive in a year, a life
 * in words, and how many portraits go across so the rows come out even.
 */

export interface Lived { from: number | null; to: number | null; open: boolean }

/**
 * Whether the canon places someone alive in a year: the year falls inside
 * their recorded span. A missing end is an open span, not a closed one
 * (recorded from 164 with no end is no evidence they stopped in 164), so the
 * only people a year rules out are the ones the canon can place outside it.
 * Someone with no first year is not placed at all. The same rule today's
 * Characters page uses for "Active in year".
 */
export const aliveIn = (p: Lived, year: number): boolean => p.from !== null && year >= p.from && (p.open || p.to === null || year <= p.to);

/** A life in words: "292 to 304", "270 onward" (the canon says it has no end), "from 601" (no end written). */
export const lived = (p: Lived): string => {
  if (p.from === null) return p.to === null ? '' : `until ${p.to}`;
  if (p.open) return `${p.from} onward`;
  return p.to === null ? `from ${p.from}` : `${p.from} to ${p.to}`;
};

/**
 * How many go across in a room, each at least `least` wide with `gap`
 * between: as many as fit, but spread so the rows come out even. Seven in
 * room for five is four and three, never five and two.
 */
export const across = (count: number, room: number, least: number, gap: number): number => {
  if (count <= 0) return 1;
  const most = Math.max(1, Math.floor((room + gap) / (least + gap)));
  return Math.ceil(count / Math.ceil(count / most));
};
