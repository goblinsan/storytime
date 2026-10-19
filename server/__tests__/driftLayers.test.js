/**
 * A drifting picture's layers, made in the browser (src/editorial/drift.ts)
 * from the picture, the outline of what is near in it, and the far scene
 * ChatGPT painted: the near layer cut out by the outline, where it is, and
 * whether it reaches the picture's edges, which decides how it moves ("Lyra
 * is sitting on the Railing so she should be moving with the railing"); the
 * painting laid where it matches the picture (ChatGPT raised Slipway 9's
 * horizon by a seventh of the picture) and brought to its colors.
 */
import { describe, expect, it } from 'vitest';
import { alignOf, anchoredOf, colorShiftOf, cutOut, subjectOf } from '../../src/editorial/drift.ts';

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

describe('laying the painting on the picture', () => {
  /** A scene as luminance, with texture enough to be told apart from itself moved; `up` moves it up by that many rows. */
  const scene = (width, height, up = 0) => {
    const luma = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const v = y + up;
        luma[y * width + x] = 128 + 40 * Math.sin(x * 0.21 + v * 0.07) + 30 * Math.sin(x * 0.05 - v * 0.17) + 25 * Math.sin((x + v) * 0.11);
      }
    }
    return luma;
  };
  const everywhere = (width, height) => new Uint8Array(width * height).fill(1);

  it('finds how far ChatGPT moved the scene, and lays it back', () => {
    const width = 96; const height = 64;
    const fit = alignOf(scene(width, height), scene(width, height, 8), everywhere(width, height), width, height);
    expect(fit.scale).toBe(1);
    expect(fit.dy).toBeCloseTo(8, 5);
    expect(fit.dx).toBeCloseTo(0, 5);
    expect(fit.apart).toBeLessThan(0.1);
  });

  it('leaves a painting that already lines up where it is', () => {
    const picture = scene(96, 64);
    const fit = alignOf(picture, Float32Array.from(picture), everywhere(96, 64), 96, 64);
    expect([fit.scale, fit.dx, fit.dy]).toEqual([1, 0, 0]);
    expect(fit.apart).toBeCloseTo(0, 5);
  });

  it('brings the painting to the picture\'s colors, across what is near too', () => {
    const width = 40; const height = 20;
    const rgba = (r, g, b) => { const a = new Uint8ClampedArray(width * height * 4); for (let i = 0; i < width * height; i += 1) a.set([r, g, b, 255], i * 4); return a; };
    const far = everywhere(width, height);
    for (let y = 5; y < 15; y += 1) for (let x = 15; x < 25; x += 1) far[y * width + x] = 0;
    const shift = colorShiftOf(rgba(150, 120, 90), rgba(110, 120, 130), far, width, height, 4);
    for (const i of [0, 10 * width + 20, height * width - 1]) {
      expect(shift[i * 3]).toBeCloseTo(40, 3);
      expect(shift[i * 3 + 1]).toBeCloseTo(0, 3);
      expect(shift[i * 3 + 2]).toBeCloseTo(-40, 3);
    }
  });
});
