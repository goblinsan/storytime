import { describe, expect, it } from 'vitest';
import { artworkStyle, DEFAULT_DESIGN, framesFor, layoutFrames, letteringOf } from '../../src/editorial/pageDesign';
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

  describe('the words inside a panel', () => {
    const panel = {
      caption: 'Slipway 9.',
      dialogue: [{ speaker: 'MALAKOR', line: 'Better a rumor.' }, { speaker: '', line: 'Quiet now.' }],
      sfx: ['THKT'],
    };

    it('gives every piece an id that survives a rewrite of its words', () => {
      const pieces = letteringOf(panel);
      expect(pieces.map((p) => p.id)).toEqual(['caption', 'line-0', 'line-1', 'sfx']);
      expect(pieces.map((p) => p.kind)).toEqual(['caption', 'balloon', 'balloon', 'sound']);
      // The place a line sits belongs to the line-up, not to the words, so
      // rewriting a line keeps the box where the author put it.
      const rewritten = letteringOf({ ...panel, dialogue: [{ speaker: 'MALAKOR', line: 'Something else.' }, panel.dialogue[1]] });
      expect(rewritten[1].id).toBe('line-0');
      expect(rewritten[1].words).toBe('Something else.');
    });

    it('leaves out what a panel does not have', () => {
      expect(letteringOf({ caption: '', dialogue: [], sfx: [] })).toEqual([]);
      expect(letteringOf({ ...panel, caption: '' }).map((p) => p.id)).toEqual(['line-0', 'line-1', 'sfx']);
    });

    it('accepts placements inside the panel and refuses the rest', () => {
      const framed = (text: unknown) => ({
        ...DEFAULT_DESIGN,
        frames: { a: { x: 0, y: 0, width: 50, height: 50, imageX: 50, imageY: 50, text } },
      });
      expect(validatePageDesign(framed({ caption: { x: 0, y: 0 }, 'line-0': { x: 62.5, y: 88 } }))).toBeNull();
      expect(validatePageDesign(framed(undefined))).toBeNull();
      for (const bad of [null, 'caption', { caption: null }, { caption: { x: -1, y: 0 } },
        { caption: { x: 0, y: 101 } }, { caption: { x: 0 } }, { caption: { x: NaN, y: 0 } },
        Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`line-${i}`, { x: 0, y: 0 }]))]) {
        expect(validatePageDesign(framed(bad)), JSON.stringify(bad)?.slice(0, 40)).toBeTypeOf('string');
      }
    });

    it('accepts a width that fits the panel and refuses one that does not', () => {
      const framed = (text: unknown) => ({
        ...DEFAULT_DESIGN,
        frames: { a: { x: 0, y: 0, width: 50, height: 50, imageX: 50, imageY: 50, text } },
      });
      expect(validatePageDesign(framed({ caption: { x: 30, y: 0, width: 70 } }))).toBeNull();
      // A box is measured against its panel, not against the page: the width is
      // in the same percentages as the position it starts from.
      for (const bad of [{ caption: { x: 30, y: 0, width: 70.5 } }, { caption: { x: 0, y: 0, width: 7 } },
        { caption: { x: 0, y: 0, width: 101 } }, { caption: { x: 0, y: 0, width: '40' } }]) {
        expect(validatePageDesign(framed(bad)), JSON.stringify(bad)).toBeTypeOf('string');
      }
    });
  });

  describe('the artwork inside a frame', () => {
    const frame = { x: 0, y: 0, width: 50, height: 50, imageX: 25, imageY: 70 };

    it('draws an unscaled frame with nothing but its position', () => {
      expect(artworkStyle(frame)).toEqual({ objectPosition: '25% 70%' });
      expect(artworkStyle({ ...frame, imageScale: 100 })).toEqual({ objectPosition: '25% 70%' });
    });

    it('scales around the point the position chose, not around the middle', () => {
      expect(artworkStyle({ ...frame, imageScale: 250 }))
        .toEqual({ objectPosition: '25% 70%', transform: 'scale(2.5)', transformOrigin: '25% 70%' });
    });

    it('refuses a scale outside what the controls offer', () => {
      const scaled = (imageScale: unknown) => ({ ...DEFAULT_DESIGN, frames: { a: { ...frame, imageScale } } });
      expect(validatePageDesign(scaled(50))).toBeNull();
      expect(validatePageDesign(scaled(400))).toBeNull();
      expect(validatePageDesign(scaled(undefined))).toBeNull();
      for (const bad of [49, 401, '120', NaN, null]) {
        expect(validatePageDesign(scaled(bad)), String(bad)).toBeTypeOf('string');
      }
    });
  });
});
