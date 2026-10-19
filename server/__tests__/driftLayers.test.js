/**
 * The two layers of a drifting picture, made in the browser from the picture
 * and its mask (src/editorial/drift.ts): the hole the subject leaves, grown
 * past its soft edge; the hole filled from what is around it, so no ghost of
 * the subject shows when it drifts away; the subject cut out by its mask.
 */
import { describe, expect, it } from 'vitest';
import { cutOut, fillHole, holeOf } from '../../src/editorial/drift.ts';

/** A picture as RGBA, every pixel `color`, with `paint` to change some. */
const picture = (width, height, color) => {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) rgba.set([...color, 255], i * 4);
  return rgba;
};

describe('the hole a subject leaves', () => {
  it('is where the mask is bright, grown by the given pixels', () => {
    const mask = picture(5, 5, [0, 0, 0]);
    mask.set([255, 255, 255, 255], (2 * 5 + 2) * 4);
    expect([...holeOf(mask, 5, 5, 0)].filter(Boolean)).toHaveLength(1);
    const grown = holeOf(mask, 5, 5, 1);
    expect([...grown].filter(Boolean)).toHaveLength(5);
    expect(grown[2 * 5 + 1]).toBe(1);
    expect(grown[0]).toBe(0);
  });
});

describe('filling the hole', () => {
  it('takes the colors around it, not the subject, and leaves the rest alone', () => {
    const width = 16; const height = 8;
    const rgba = picture(width, height, [40, 120, 200]);
    const hole = new Uint8Array(width * height);
    for (let y = 2; y < 6; y += 1) {
      for (let x = 6; x < 10; x += 1) { hole[y * width + x] = 1; rgba.set([250, 10, 10, 255], (y * width + x) * 4); }
    }
    const before = Uint8ClampedArray.from(rgba);
    fillHole(rgba, width, height, hole);
    for (let i = 0; i < width * height; i += 1) {
      const pixel = [...rgba.slice(i * 4, i * 4 + 4)];
      if (hole[i]) expect(pixel).toEqual([40, 120, 200, 255]);
      else expect(pixel).toEqual([...before.slice(i * 4, i * 4 + 4)]);
    }
  });

  it('blends between different surroundings rather than copying one side', () => {
    const width = 20; const height = 4;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) rgba.set(x < 10 ? [0, 0, 0, 255] : [200, 200, 200, 255], (y * width + x) * 4);
    }
    const hole = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 8; x < 12; x += 1) hole[y * width + x] = 1;
    fillHole(rgba, width, height, hole);
    const middle = rgba[(1 * width + 10) * 4];
    expect(middle).toBeGreaterThan(20);
    expect(middle).toBeLessThan(180);
  });
});

describe('the subject', () => {
  it('takes the mask for its alpha, clear where the mask is dark', () => {
    const rgba = picture(2, 1, [10, 20, 30]);
    const mask = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]);
    const subject = cutOut(rgba, mask);
    expect([...subject.slice(0, 4)]).toEqual([10, 20, 30, 255]);
    expect(subject[7]).toBe(0);
    expect([...rgba.slice(0, 4)]).toEqual([10, 20, 30, 255]);
  });
});
