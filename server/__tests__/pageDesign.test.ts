import { describe, expect, it } from 'vitest';
import { DEFAULT_DESIGN, framesFor, layoutFrames } from '../../src/editorial/pageDesign';
import { validatePageDesign } from '../pageDesign.js';

describe('page composition', () => {
  for (const preset of ['grid', 'cinematic', 'hero', 'focus'] as const) {
    it(`${preset} keeps every panel in bounds without overlapping slots`, () => {
      for (let count = 0; count <= 24; count++) {
        const frames = layoutFrames(count, preset);
        expect(frames).toHaveLength(count);
        for (const [i, f] of frames.entries()) {
          expect(f.x).toBeGreaterThanOrEqual(0);
          expect(f.y).toBeGreaterThanOrEqual(0);
          expect(f.x + f.width).toBeLessThanOrEqual(100.001);
          expect(f.y + f.height).toBeLessThanOrEqual(100.001);
          for (const other of frames.slice(i + 1)) {
            const overlapX = Math.min(f.x + f.width, other.x + other.width) - Math.max(f.x, other.x);
            const overlapY = Math.min(f.y + f.height, other.y + other.height) - Math.max(f.y, other.y);
            expect(overlapX < 0.001 || overlapY < 0.001).toBe(true);
          }
        }
      }
    });
  }
  it('reflows when adding a panel and removes obsolete saved frames', () => {
    const panels = ['a', 'b'].map((id) => ({ id }));
    const custom = { ...DEFAULT_DESIGN, frames: { a: { x: 10, y: 10, width: 50, height: 50, imageX: 50, imageY: 50 } } };
    const result = framesFor(panels as never, custom);
    expect(result.b).toBeDefined();
    expect(result.a.x).toBe(0);
    expect(Object.keys(framesFor([{ id: 'a' }] as never, { ...custom, frames: { ...result, stale: result.a } }))).toEqual(['a']);
  });
  it('rejects malformed compositions, unsafe coordinates, and invalid settings', () => {
    expect(validatePageDesign(DEFAULT_DESIGN)).toBeNull();
    for (const patch of [null, [], { ...DEFAULT_DESIGN, margin: -1 }, { ...DEFAULT_DESIGN, preset: 'unknown' },
      { ...DEFAULT_DESIGN, showText: 'true' }, { ...DEFAULT_DESIGN, frames: { a: { x: 99, y: 0, width: 20, height: 10, imageX: 50, imageY: 50 } } },
      { ...DEFAULT_DESIGN, frames: { a: null } }, { ...DEFAULT_DESIGN, gutter: Infinity }]) {
      expect(validatePageDesign(patch)).toBeTypeOf('string');
    }
  });
});
