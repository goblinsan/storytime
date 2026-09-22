import { describe, expect, it } from 'vitest';
import { BOOK_DESIGN, designFor, fontsOf, newTextBox, textBoxStyle, type TextBox } from '../pageDesign';

describe('a storybook spread', () => {
  it('starts as two facing pages on white, edge to edge, with no words yet', () => {
    const d = designFor({}, { book: true });
    expect(d).toMatchObject({ format: 'spread', paper: 'white', margin: 0, border: 0, texts: [] });
    expect(designFor({ paper: 'ivory' }, { book: true }).paper).toBe('ivory');
    expect(designFor({}, { plated: true }).format).toBe('picture');
    expect(BOOK_DESIGN.texts).toEqual([]);
  });
});

describe('a page of its own size, and a frame sized to its picture', () => {
  it('reads a custom size as its proportion', async () => {
    const { pageRatio } = await import('../pageDesign');
    expect(pageRatio({ format: 'custom', size: { width: 8, height: 10 } })).toBeCloseTo(0.8);
    expect(pageRatio({ format: 'custom' })).toBe(1);
  });

  it('sizes the frame to the picture, keeping the width where it fits and the height where it does not', async () => {
    const { frameForPicture } = await import('../pageDesign');
    const frame = { x: 10, y: 10, width: 50, height: 20, imageX: 50, imageY: 50 };
    // A square page and a 2:1 picture: the height is half the width.
    expect(frameForPicture(frame, 1, { width: 200, height: 100 })).toMatchObject({ width: 50, height: 25 });
    // A landscape page (2:1) and a square picture: the frame is twice as tall in shares.
    expect(frameForPicture(frame, 2, { width: 100, height: 100 })).toMatchObject({ width: 45, height: 90 });
    expect(frameForPicture(frame, 1, { width: null, height: null })).toEqual(frame);
  });
});

describe('a picture in its frame', () => {
  it('fills the frame unless told to fit whole inside it', async () => {
    const { artworkStyle } = await import('../pageDesign');
    const frame = { x: 0, y: 0, width: 50, height: 50, imageX: 50, imageY: 50 };
    expect(artworkStyle(frame)).toEqual({ objectPosition: '50% 50%' });
    expect(artworkStyle({ ...frame, fit: 'contain' })).toMatchObject({ objectFit: 'contain' });
    expect(artworkStyle({ ...frame, fit: 'contain', imageScale: 150 })).toMatchObject({ objectFit: 'contain', transform: 'scale(1.5)' });
  });
});

describe('a cover', () => {
  it('is an upright white page with the title set on it', async () => {
    const { COVER_DESIGN, coverTexts, isCover, PAGE_FORMATS } = await import('../pageDesign');
    expect(COVER_DESIGN).toMatchObject({ format: 'cover', role: 'cover', paper: 'white', margin: 0 });
    expect(PAGE_FORMATS.cover.ratio).toBeCloseTo(5.5 / 8.5);
    expect(coverTexts('The Lantern')[0]).toMatchObject({ text: 'The Lantern', style: { align: 'center', weight: 'bold' } });
    expect(isCover({ role: 'cover' })).toBe(true);
    expect(isCover({})).toBe(false);
  });
});

describe('a text box', () => {
  const box: TextBox = {
    id: 't1', x: 10, y: 20, width: 40, text: 'Once upon a time',
    style: {
      font: 'Patrick Hand', size: 3, color: '#123456', align: 'center', weight: 'bold', italic: true, lineHeight: 1.5,
      dropCap: { on: true, scale: 4, color: '#c00', font: 'Cinzel Decorative' },
      box: { fill: '#fff', opacity: 0.9, radius: 2, padding: 3, border: { width: 2, color: '#000' }, shadow: true },
      effect: { stroke: { width: 1, color: '#fff' }, shadow: true },
    },
  };

  it('is drawn where it sits, in its face and color, scaled with the page', () => {
    const s = textBoxStyle(box);
    expect(s).toMatchObject({ left: '10%', top: '20%', width: '40%', fontSize: '3cqw', color: '#123456', textAlign: 'center', fontWeight: 'bold', fontStyle: 'italic', lineHeight: 1.5 });
    expect(String(s.fontFamily)).toBe('"Patrick Hand", Charter, Georgia, serif');
    expect(s.height).toBeUndefined();
    expect(textBoxStyle({ ...box, height: 30 }).height).toBe('30%');
  });

  it('carries its first letter, box and letter effects as the stylesheet reads them', () => {
    const s = textBoxStyle(box);
    expect(s).toMatchObject({ '--cap-scale': '4em', '--cap-color': '#c00', '--cap-font': '"Cinzel Decorative", Charter, Georgia, serif' });
    expect(s).toMatchObject({ backgroundColor: '#fff', opacity: 0.9, borderRadius: '2cqw', padding: '3cqw', border: '2px solid #000' });
    expect(String(s.boxShadow)).not.toBe('none');
    expect(s['--letter-stroke']).toBe('1px #fff');
    expect(String(s['--letter-shadow'])).not.toBe('none');
  });

  it('has no fill, border, cap or effects until asked', () => {
    const s = textBoxStyle({ id: 't', x: 0, y: 0, width: 50, text: 'a', style: {} });
    expect(s).toMatchObject({ backgroundColor: 'transparent', backgroundImage: 'none', border: 'none', boxShadow: 'none', '--cap-scale': '1em', '--letter-stroke': '0 transparent', '--letter-shadow': 'none' });
    expect(String(s.fontFamily)).toBe('Charter, Charter, Georgia, serif');
  });

  it('names the faces a page asks for, once each', () => {
    expect(fontsOf([box, { ...box, id: 't2' }, newTextBox()])).toEqual(['Patrick Hand', 'Cinzel Decorative', 'Charter']);
    expect(newTextBox().id).not.toBe(newTextBox().id);
  });
});

describe('a spread layout', () => {
  it('places pictures across the spread, one to a page, on one page, or small', async () => {
    const { layoutFrames, SPREAD_LAYOUTS } = await import('../pageDesign');
    const at = (id: Parameters<typeof layoutFrames>[1], n: number) => layoutFrames(n, id).map((f) => [f.x, f.y, f.width, f.height]);
    expect(at('spread-full', 1)).toEqual([[0, 0, 100, 100]]);
    expect(at('spread-pages', 2)).toEqual([[0, 0, 50, 100], [50, 0, 50, 100]]);
    expect(at('spread-left', 1)).toEqual([[0, 0, 50, 100]]);
    expect(at('spread-right', 1)).toEqual([[50, 0, 50, 100]]);
    expect(at('spread-quads', 4)).toHaveLength(4);
    expect(at('spread-trio', 3)[0]).toEqual([0, 0, 50, 100]);
    // A picture beyond the layout's places takes a small place on the right page.
    const extra = at('spread-full', 2)[1];
    expect(extra[0]).toBeGreaterThanOrEqual(50);
    expect(SPREAD_LAYOUTS.find((l) => l.id === 'spread-left')?.words).toBe('right');
  });
});

describe('words taken from the work', () => {
  it('makes a spread that carries the words on one page and leaves the other to the picture', async () => {
    const { wordsLayout } = await import('../pageDesign');
    const right = wordsLayout('Once, a **turtle**.', 'spread');
    expect(right).toMatchObject({ format: 'spread', preset: 'spread-left', frames: {} });
    expect(right.texts).toHaveLength(1);
    expect(right.texts?.[0]).toMatchObject({ text: 'Once, a **turtle**.', x: 56 });
  });

  it('makes a single page, one side of a spread, with the picture above the words', async () => {
    const { wordsLayout, layoutFrames, PAGE_FORMATS, pageRatio } = await import('../pageDesign');
    const page = wordsLayout('Once.');
    expect(page).toMatchObject({ format: 'page', preset: 'page-top', frames: {} });
    expect(page.texts?.[0]).toMatchObject({ text: 'Once.', x: 8, y: 66, width: 84 });
    // Two single pages side by side are one spread.
    expect(PAGE_FORMATS.page.ratio * 2).toBeCloseTo(PAGE_FORMATS.spread.ratio);
    expect(pageRatio({ format: 'page' })).toBeCloseTo(5.5 / 8.5);
    expect(layoutFrames(1, 'page-top')[0]).toMatchObject({ x: 0, y: 0, width: 100, height: 62 });
    expect(layoutFrames(1, 'page-bottom')[0]).toMatchObject({ y: 38, height: 62 });
    expect(layoutFrames(0, 'page-words')).toEqual([]);
    expect(layoutFrames(1, 'page-full')[0]).toMatchObject({ width: 100, height: 100 });
    // A second picture on a page laid out for one takes a small place at the foot.
    expect(layoutFrames(2, 'page-top')[1].y).toBeGreaterThanOrEqual(64);
  });

  it('names a passage by its first words, without their marks', async () => {
    const { excerpt } = await import('../pageDesign');
    expect(excerpt('**Cherry** had a bag.')).toBe('Cherry had a bag.');
    expect(excerpt('She had a tiny pearl bag that clicked when she opened it.')).toBe('She had a tiny pearl bag that clicked…');
    expect(newTextBox('right', 'Given words').text).toBe('Given words');
  });
});

describe('the page shaped by its picture', () => {
  it('keeps the spread its width and gives it the picture\'s height at the width asked', async () => {
    const { pageToPicture, pageRatio, BOOK_DESIGN } = await import('../pageDesign');
    const design = { ...BOOK_DESIGN, frames: {} };
    // A picture 4:5, run across half the spread: 5.5 in wide, so 6.875 in tall.
    const half = pageToPicture(design, 'f', { width: 800, height: 1000 }, { width: 50, side: 'left' });
    expect(half?.size).toEqual({ width: 11, height: 6.88 });
    expect(half?.frames?.f).toMatchObject({ x: 0, y: 0, width: 50, height: 100, fit: 'cover' });
    expect(pageRatio({ format: 'spread', size: half!.size })).toBeCloseTo(11 / 6.88);
    // Across 60% from the right edge: past the fold, the words' page narrower.
    const more = pageToPicture(design, 'f', { width: 800, height: 1000 }, { width: 60, side: 'right' });
    expect(more?.frames?.f).toMatchObject({ x: 40, width: 60 });
    expect(more?.size?.height).toBeCloseTo(8.25);
    // A single page is 5.5 in wide.
    expect(pageToPicture({ ...design, format: 'page' }, 'f', { width: 1, height: 1 }, { width: 100, side: 'center' })?.size).toEqual({ width: 5.5, height: 5.5 });
    // A comic page is not sized this way, and a picture with no size cannot size anything.
    expect(pageToPicture({ ...design, format: 'comic' }, 'f', { width: 1, height: 1 }, { width: 50, side: 'left' })).toBeNull();
    expect(pageToPicture(design, 'f', {}, { width: 50, side: 'left' })).toBeNull();
    // A spread's standard shape is untouched by a size it does not have.
    expect(pageRatio({ format: 'spread' })).toBeCloseTo(11 / 8.5);
  });

  it('centers a spread of its own height across two leaves', async () => {
    const { halfStyle } = await import('../printBook');
    // The standard spread: twice the leaf, the right leaf starting a leaf in.
    expect(halfStyle(11 / 8.5, 'left', 100)).toEqual({ width: '200%', left: '0%', top: '0%' });
    expect(halfStyle(11 / 8.5, 'right', 100)).toEqual({ width: '200%', left: '-100%', top: '0%' });
    // A spread shorter than two leaves sits a little way down each, the same on both.
    const short = halfStyle(11 / 8.25, 'left', 100);
    expect(parseFloat(short.top)).toBeCloseTo((100 - 200 * (5.5 / 8.5) / (11 / 8.25)) / 2, 5);
    expect(halfStyle(11 / 8.25, 'right', 100).top).toBe(short.top);
    // A spread taller than two leaves is narrowed to fit, and centered.
    const tall = halfStyle(11 / 17, 'left', 100);
    expect(parseFloat(tall.width)).toBeCloseTo(100);
    expect(parseFloat(tall.left)).toBeCloseTo(50);
    expect(parseFloat(halfStyle(11 / 17, 'right', 100).left)).toBeCloseTo(-50);
  });
});

describe('a picture behind the words', () => {
  it('fills the box with a kept picture, the fill color under it', async () => {
    const { textBoxStyle, newTextBox } = await import('../pageDesign');
    const box = newTextBox('right', 'x');
    box.style = { ...box.style, box: { fill: '#fff', image: '/media-files/0123456789abcdef.png' } };
    const s = textBoxStyle(box);
    expect(s.backgroundColor).toBe('#fff');
    expect(String(s.backgroundImage)).toMatch(/^url\(".*\/media-files\/0123456789abcdef\.png"\)$/);
    expect(s.backgroundSize).toBe('cover');
  });
});

describe('where a backdrop goes', () => {
  it('takes the page the words are on, the page the picture leaves free, or the whole spread', async () => {
    const { backdropSide, backdropFrame, BOOK_DESIGN, newTextBox } = await import('../pageDesign');
    expect(backdropSide({ ...BOOK_DESIGN, texts: [newTextBox('right', 'x')] }, {})).toBe('right');
    expect(backdropSide({ ...BOOK_DESIGN, texts: [newTextBox('left', 'x')] }, {})).toBe('left');
    // No words yet: the side the picture is not on.
    expect(backdropSide({ ...BOOK_DESIGN, texts: [] }, { f: { x: 0, y: 0, width: 50, height: 100, imageX: 50, imageY: 50 } })).toBe('right');
    expect(backdropSide({ ...BOOK_DESIGN, texts: [] }, { f: { x: 50, y: 0, width: 50, height: 100, imageX: 50, imageY: 50 } })).toBe('left');
    // A picture across the whole spread, or words on both pages: the whole spread.
    expect(backdropSide({ ...BOOK_DESIGN, texts: [] }, { f: { x: 0, y: 0, width: 100, height: 100, imageX: 50, imageY: 50 } })).toBe('both');
    expect(backdropSide({ ...BOOK_DESIGN, texts: [newTextBox('left', 'x'), newTextBox('right', 'y')] }, {})).toBe('both');
    // A single page is the whole page.
    expect(backdropSide({ ...BOOK_DESIGN, format: 'page', texts: [newTextBox('bottom', 'x')] }, {})).toBe('both');
    expect(backdropFrame('right')).toMatchObject({ x: 50, width: 50, height: 100, background: true, fit: 'cover' });
    expect(backdropFrame('both')).toMatchObject({ x: 0, width: 100 });
  });
});
