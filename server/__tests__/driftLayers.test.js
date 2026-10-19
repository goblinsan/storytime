/**
 * A drifting picture's layers, made in the browser (src/editorial/drift.ts)
 * from the picture and the outline of what is near in it: the near layer cut
 * out by the outline, where it is, and whether it reaches the picture's
 * edges, which decides how it moves ("Lyra is sitting on the Railing so she
 * should be moving with the railing").
 */
import { describe, expect, it } from 'vitest';
import { anchoredOf, cutOut, subjectOf } from '../../src/editorial/drift.ts';

/** A picture as RGBA, every pixel `color`. */
const picture = (width, height, color) => {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) rgba.set([...color, 255], i * 4);
  return rgba;
};
/** An outline, black, with the rectangle from (x0, y0) up to (x1, y1) white. */
const outline = (width, height, [x0, y0, x1, y1]) => {
  const mask = picture(width, height, [0, 0, 0]);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) mask.set([255, 255, 255, 255], (y * width + x) * 4);
  return mask;
};

describe('the near layer', () => {
  it('takes the outline for its alpha, clear where the outline is dark', () => {
    const rgba = picture(2, 1, [10, 20, 30]);
    const mask = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]);
    const near = cutOut(rgba, mask);
    expect([...near.slice(0, 4)]).toEqual([10, 20, 30, 255]);
    expect(near[7]).toBe(0);
    expect([...rgba.slice(0, 4)]).toEqual([10, 20, 30, 255]);
  });

  it('is placed at the middle of what the outline marks', () => {
    expect(subjectOf(outline(10, 10, [6, 2, 10, 6]), 10, 10)).toEqual({ x: 0.8, y: 0.4 });
    expect(subjectOf(picture(4, 4, [0, 0, 0]), 4, 4)).toBeNull();
  });
});

describe('how the near layer moves', () => {
  it('holds still when it reaches an edge: a railing across the bottom, a figure cut by the side', () => {
    expect(anchoredOf(outline(100, 60, [0, 40, 100, 60]), 100, 60)).toBe(true);
    expect(anchoredOf(outline(100, 60, [70, 10, 100, 50]), 100, 60)).toBe(true);
    expect(anchoredOf(outline(100, 60, [30, 0, 60, 20]), 100, 60)).toBe(true);
  });

  it('drifts when it floats free of every edge', () => {
    expect(anchoredOf(outline(100, 60, [30, 10, 70, 50]), 100, 60)).toBe(false);
  });

  it('does not take a fringe left at the border for something near', () => {
    // A line of white along the very edge only, as a drawing can leave at its border.
    expect(anchoredOf(outline(100, 60, [0, 59, 100, 60]), 100, 60)).toBe(false);
    // A speck at an edge, smaller than a hundredth of it.
    expect(anchoredOf(outline(400, 300, [0, 100, 4, 102]), 400, 300)).toBe(false);
  });
});
