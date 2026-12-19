import { describe, expect, it } from 'vitest';
import { layOut, numbered, type Moment } from '../timeLine';

const m = (id: string, name: string, from: number, to = from, inside = 0): Moment => ({ id, name, from, to, inside });
const overlap = (a: { left: number; wide: number; row: number }, b: typeof a) =>
  a.row === b.row && a.left < b.left + b.wide && b.left < a.left + a.wide;

describe('a drawn timeline', () => {
  it('runs left to right in years, each event at its year', () => {
    const d = layOut([m('a', 'Infiltration', 299), m('b', 'Defense', 301), m('c', 'Treaty Breach', 303)], 700);
    const x = (id: string) => d.placed.find((p) => p.id === id)!.x;
    expect(x('a')).toBeLessThan(x('b'));
    expect(x('b')).toBeLessThan(x('c'));
    expect(d.ticks.map((t) => t.year)).toEqual([299, 301, 303]);
    expect(d.folds).toEqual([]);
  });

  it('folds a long empty stretch and says how many years it skips, so both ends stay on the page', () => {
    const d = layOut([m('a', 'The Fall', 304), m('b', 'The Burning', 622)], 700);
    expect(d.folds).toHaveLength(1);
    expect(d.folds[0].years).toBe(318);
    expect(d.wide).toBe(700);
    // The fold is short however long the stretch: three centuries take no more room than one.
    const longer = layOut([m('a', 'The Fall', 304), m('b', 'The Burning', 922)], 700);
    expect(longer.folds[0].x2 - longer.folds[0].x).toBe(d.folds[0].x2 - d.folds[0].x);
  });

  it('opens a crowded year out, its events side by side in the order they happened', () => {
    const many = Array.from({ length: 15 }, (_, i) => m(`e${i}`, `Hour ${i + 1} of the falling star`, 304));
    const d = layOut([m('a', 'Infiltration', 299), ...many], 700);
    const xs = many.map((e) => d.placed.find((p) => p.id === e.id)!.x);
    // Side by side with room between them, even drawn in so their names stay on the sheet.
    for (let i = 1; i < xs.length; i += 1) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(20);
    const tick = d.ticks.find((t) => t.year === 304)!;
    expect(xs[0]).toBeGreaterThan(tick.x);
    expect(xs.at(-1)!).toBeLessThan(tick.x2);
  });

  it('keeps names from covering one another, and on the sheet', () => {
    const many = Array.from({ length: 15 }, (_, i) => m(`e${i}`, `Destruction of the Civilian Evacuation Fleet ${i}`, 304));
    const d = layOut([m('a', 'Vander-Thorne Infiltration', 299), ...many, m('z', 'The Burning of the Nexus Warrens', 622)], 700);
    for (let i = 0; i < d.placed.length; i += 1) {
      for (let j = i + 1; j < d.placed.length; j += 1) expect(overlap(d.placed[i], d.placed[j]), `${d.placed[i].id} over ${d.placed[j].id}`).toBe(false);
      expect(d.placed[i].left).toBeGreaterThanOrEqual(0);
      expect(d.placed[i].left + d.placed[i].wide).toBeLessThanOrEqual(d.wide);
    }
    expect(d.rows).toBeGreaterThan(1);
  });

  it('never lays a name across the stem of another event, so it is plain which name is whose', () => {
    // The Fall of Oakhaven: three years with one event each, then four in 304, the long names among them.
    const fall = [
      m('a', 'Vander-Thorne Infiltration', 299), m('b', 'Oakhaven Defense', 301), m('c', 'Treaty Breach', 303),
      m('d', 'Breach of the Inner Sanctuary', 304, 304, 4), m('e', 'Destruction of the Civilian Evacuation Shuttle', 304, 304, 2),
      m('f', 'Glassing of Oakhaven', 304, 304, 5), m('g', "Malakor's Cybernetic Resurrection", 304),
    ];
    for (const room of [665, 686, 930]) {
      const d = layOut(fall, room);
      for (const name of d.placed) {
        for (const other of d.placed) {
          if (other.id === name.id || other.row <= name.row) continue;
          // `other` is set higher, so its stem passes this name's row: it must pass clear of the name.
          expect(other.x > name.left - 1 && other.x < name.left + name.wide + 1, `${name.id} lies across the stem of ${other.id} at ${room}`).toBe(false);
        }
      }
    }
  });

  it('draws an event that runs over several years as a span to its last year', () => {
    const d = layOut([m('fall', 'The Fall of Oakhaven', 299, 304, 7), m('after', 'The Long Dark', 348)], 700);
    const fall = d.placed.find((p) => p.id === 'fall')!;
    expect(fall.span).toBe(true);
    expect(fall.x2).toBeGreaterThan(fall.x);
    expect(fall.x2).toBe(d.ticks.find((t) => t.year === 304)!.x2);
    expect(d.placed.find((p) => p.id === 'after')!.span).toBe(false);
  });

  it('leaves out a year number that would run into the one before it', () => {
    const tick = (year: number, x: number) => ({ year, x, x2: x + 21 });
    expect(numbered([tick(348, 0), tick(350, 60), tick(351, 81), tick(352, 102), tick(552, 200)]).map((t) => t.year)).toEqual([348, 350, 352, 552]);
  });

  it('scrolls sideways sooner than squeeze a chronicle too long for the room', () => {
    const many = Array.from({ length: 40 }, (_, i) => m(`e${i}`, `Event ${i}`, 300 + i));
    expect(layOut(many, 500).wide).toBeGreaterThan(500);
  });
});
