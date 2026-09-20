import { describe, expect, it } from 'vitest';
import { impose } from '../printBooklet';

const rows = (count: number) => impose(count).map((s) => `${s.sheet}${s.side[0]}:${s.left}|${s.right}`);

describe('impose', () => {
  it('lays eight leaves out from the outside in, two a side', () => {
    expect(rows(8)).toEqual(['1f:8|1', '1b:2|7', '2f:6|3', '2b:4|5']);
  });

  it('pads to a multiple of four with blank leaves', () => {
    expect(rows(6)).toEqual(['1f:0|1', '1b:2|0', '2f:6|3', '2b:4|5']);
    expect(rows(1)).toEqual(['1f:0|1', '1b:0|0']);
  });

  it('every leaf appears exactly once, folded in order', () => {
    const laid = impose(12);
    const seen = laid.flatMap((s) => [s.left, s.right]).filter(Boolean).sort((a, b) => a - b);
    expect(seen).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    // Folded, the sheets nest: the outermost sheet's front holds the last and the first.
    expect(laid[0]).toMatchObject({ left: 12, right: 1 });
    expect(laid[laid.length - 1]).toMatchObject({ left: 6, right: 7 });
  });
});
