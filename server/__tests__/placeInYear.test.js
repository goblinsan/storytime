import { describe, expect, it } from 'vitest';
import { placeInYear } from '../placeInYear.js';

describe('where in its year a date places an event, by its own words', () => {
  it('reads an ordinal in words', () => {
    expect(placeInYear('Year of the Iron Dirge 304, fifth day')).toBe(5);
    expect(placeInYear('Year of the Iron Dirge 304, first day')).toBe(1);
    expect(placeInYear('the Twelfth night of the siege, year 88')).toBe(12);
  });

  it('reads a numbered day, hour or watch', () => {
    expect(placeInYear('Year 304, day 12')).toBe(12);
    expect(placeInYear('Year 304, the 3rd hour')).toBe(3);
    expect(placeInYear('304, watch 2')).toBe(2);
  });

  it('does not take the year for a place in it, or a name for an order', () => {
    expect(placeInYear('Year of the Iron Dirge 304')).toBeNull();
    expect(placeInYear('Year of the Iron Dirge 304, The Hour of the Falling Star')).toBeNull();
    expect(placeInYear('')).toBeNull();
    expect(placeInYear(null)).toBeNull();
  });
});
