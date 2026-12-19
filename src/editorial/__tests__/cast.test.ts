import { describe, expect, it } from 'vitest';
import { across, aliveIn, lived } from '../cast';

describe('the cast page, who was alive in a year', () => {
  it('places someone inside their recorded span, ends included', () => {
    const elyse = { from: 274, to: 348, open: false };
    expect([273, 274, 300, 348, 349].map((y) => aliveIn(elyse, y))).toEqual([false, true, true, true, false]);
  });

  it('does not let a missing end rule anybody out, and keeps an unending life going', () => {
    expect(aliveIn({ from: 601, to: null, open: false }, 900)).toBe(true);
    expect(aliveIn({ from: 270, to: null, open: true }, 624)).toBe(true);
    // An unending life outlasts an end year somebody also wrote down.
    expect(aliveIn({ from: 270, to: 304, open: true }, 624)).toBe(true);
    expect(aliveIn({ from: 270, to: null, open: true }, 269)).toBe(false);
  });

  it('places nobody whose first year is not recorded', () => {
    expect(aliveIn({ from: null, to: null, open: false }, 300)).toBe(false);
    expect(aliveIn({ from: null, to: 400, open: false }, 300)).toBe(false);
  });

  it('says a life in words, telling an unending one from one whose end nobody wrote', () => {
    expect(lived({ from: 292, to: 304, open: false })).toBe('292 to 304');
    expect(lived({ from: 270, to: null, open: true })).toBe('270 onward');
    expect(lived({ from: 601, to: null, open: false })).toBe('from 601');
    expect(lived({ from: null, to: 400, open: false })).toBe('until 400');
    expect(lived({ from: null, to: null, open: false })).toBe('');
  });
});

describe('the cast page, portraits across', () => {
  it('fits as many as the room holds', () => {
    expect(across(7, 665, 84, 12)).toBe(7);
    expect(across(3, 665, 84, 12)).toBe(3);
    // The page's own least width: seven main characters in the middle column go four and three.
    expect(across(7, 665, 104, 12)).toBe(4);
    expect(across(7, 900, 104, 12)).toBe(7);
  });

  it('spreads them so the rows come out even, never one left alone', () => {
    // Room for five: seven is four and three, eleven is four, four and three.
    expect(across(7, 480, 84, 12)).toBe(4);
    expect(across(11, 480, 84, 12)).toBe(4);
    expect(across(6, 480, 84, 12)).toBe(3);
  });

  it('always puts at least one across, however little room', () => {
    expect(across(4, 40, 84, 12)).toBe(1);
    expect(across(0, 665, 84, 12)).toBe(1);
  });
});
