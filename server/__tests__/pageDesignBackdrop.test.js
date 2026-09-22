import { describe, expect, it } from 'vitest';
import { validatePageDesign } from '../pageDesign.js';

const base = { preset: 'page-words', format: 'page', paper: 'white', gutter: 0, margin: 0, border: 0, showText: true, frames: {}, texts: [] };
const box = { id: 't', x: 10, y: 10, width: 80, text: 'Words', style: {} };

describe('a page with a picture behind the words', () => {
  it('lets a frame be the backdrop, and a box carry a kept picture', () => {
    expect(validatePageDesign({ ...base, frames: { f: { x: 0, y: 0, width: 100, height: 100, imageX: 50, imageY: 50, fit: 'cover', background: true } } })).toBeNull();
    expect(validatePageDesign({ ...base, texts: [{ ...box, style: { box: { image: '/media-files/0123456789abcdef.jpg' } } }] })).toBeNull();
    expect(validatePageDesign({ ...base, texts: [{ ...box, style: { box: { image: null } } }] })).toBeNull();
  });

  it('refuses a backdrop that is not a yes or no, and a box picture that is not a kept one', () => {
    expect(validatePageDesign({ ...base, frames: { f: { x: 0, y: 0, width: 100, height: 100, imageX: 50, imageY: 50, background: 'yes' } } })).toMatch(/background/);
    expect(validatePageDesign({ ...base, texts: [{ ...box, style: { box: { image: 'https://elsewhere.example/x.png' } } }] })).toMatch(/kept picture/);
    expect(validatePageDesign({ ...base, texts: [{ ...box, style: { box: { image: 'javascript:alert(1)' } } }] })).toMatch(/kept picture/);
  });
});
