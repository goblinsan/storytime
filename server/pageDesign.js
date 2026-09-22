/** Validate the entire composition before changing a page. Coordinates are percentages. */
export function validatePageDesign(design) {
  const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const number = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  if (!object(design)) return 'design must be an object.';
  // The comic page's rhythms, a storybook spread's layouts, and a storybook single page's.
  if (!['grid', 'cinematic', 'hero', 'focus', 'spread-full', 'spread-pages', 'spread-left', 'spread-right', 'spread-quads', 'spread-trio',
    'page-full', 'page-top', 'page-bottom', 'page-picture', 'page-words'].includes(design.preset)) return 'Unknown page layout.';
  // 'picture' is the picture's own shape; 'none' is no paper at all: both for
  // a plate in an illustrated work, which is one picture rather than a page.
  // 'spread' is two facing pages of a storybook, the fold down the middle; 'page' is one side of it.
  if (!['comic', 'manga', 'square', 'landscape', 'picture', 'spread', 'page', 'cover', 'custom'].includes(design.format)) return 'Unknown page format.';
  // A custom size: width by height in any one unit, within reason.
  if (design.size !== undefined && (!object(design.size) || !number(design.size.width, 0.5, 200) || !number(design.size.height, 0.5, 200))) return 'A page size is out of range.';
  // A cover is the page that opens the work.
  if (design.role !== undefined && design.role !== 'cover') return 'Unknown page role.';
  if (!['ivory', 'white', 'black', 'none'].includes(design.paper)) return 'Unknown paper color.';
  // Where the plate goes on paper, chosen in the print preview; absent means the print's choice.
  if (design.print !== undefined && !['page', 'column', 'text'].includes(design.print)) return 'Unknown place on paper.';
  if (!number(design.gutter, 0, 5) || !number(design.margin, 0, 10) || !number(design.border, 0, 5)) {
    return 'Page spacing or border is out of range.';
  }
  if (typeof design.showText !== 'boolean') return 'showText must be a boolean.';
  // Words set on the page itself, for a storybook. Absent is the ordinary page.
  if (design.texts !== undefined) {
    const error = validateTexts(design.texts, object, number);
    if (error) return error;
  }
  if (!object(design.frames) || Object.keys(design.frames).length > 500) return 'Invalid panel frames.';
  for (const frame of Object.values(design.frames)) {
    if (!object(frame) || !number(frame.x, 0, 100) || !number(frame.y, 0, 100)
      || !number(frame.width, 2, 100) || !number(frame.height, 2, 100)
      || frame.x + frame.width > 100.001 || frame.y + frame.height > 100.001
      || !number(frame.imageX, 0, 100) || !number(frame.imageY, 0, 100)) return 'A panel frame is outside the page.';
    if (frame.imageScale !== undefined && !number(frame.imageScale, 50, 400)) return 'Artwork scale is out of range.';
    if (frame.fit !== undefined && !['cover', 'contain'].includes(frame.fit)) return 'Unknown picture fit.';
    // The page's backdrop, under everything else.
    if (frame.background !== undefined && typeof frame.background !== 'boolean') return 'background must be a boolean.';
    // Lettering moved by hand. Absent is the ordinary case: the words are
    // wherever the automatic column puts them.
    if (frame.text !== undefined) {
      if (!object(frame.text) || Object.keys(frame.text).length > 64) return 'Invalid lettering.';
      for (const at of Object.values(frame.text)) {
        if (!object(at) || !number(at.x, 0, 100) || !number(at.y, 0, 100)) return 'A caption or balloon is outside its panel.';
        // Width is optional: without it the box is as wide as its longest line.
        if (at.width !== undefined && (!number(at.width, 8, 100) || at.x + at.width > 100.001)) {
          return 'A caption or balloon is wider than its panel.';
        }
      }
    }
  }
  return null;
}

const COLOR = /^[#a-zA-Z0-9(),.%\s-]{0,40}$/;
const color = (v) => typeof v === 'string' && COLOR.test(v);
const family = (v) => typeof v === 'string' && v.length <= 80 && !/[<>"'\\]/.test(v);

/**
 * Each box: where it sits, what it says (at most 2,000 characters), and a
 * style whose every part is bounded, so a page cannot carry a script, a
 * megabyte of words or a type size the size of the page.
 */
function validateTexts(texts, object, number) {
  if (!Array.isArray(texts) || texts.length > 40) return 'Too many text boxes.';
  for (const box of texts) {
    if (!object(box) || typeof box.id !== 'string' || box.id.length > 40) return 'A text box has no id.';
    if (!number(box.x, 0, 100) || !number(box.y, 0, 100) || !number(box.width, 5, 100) || box.x + box.width > 100.001) return 'A text box is outside the page.';
    if (box.height !== undefined && (!number(box.height, 2, 100) || box.y + box.height > 100.001)) return 'A text box is taller than the page.';
    if (typeof box.text !== 'string' || box.text.length > 2000) return 'A text box holds too much.';
    const s = box.style;
    if (!object(s)) return 'A text box has no style.';
    if (s.font !== undefined && !family(s.font)) return 'A face name is not a name.';
    if (s.size !== undefined && !number(s.size, 0.5, 20)) return 'A type size is out of range.';
    if (s.color !== undefined && !color(s.color)) return 'A color is not a color.';
    if (s.align !== undefined && !['left', 'center', 'right'].includes(s.align)) return 'Unknown alignment.';
    if (s.weight !== undefined && !['normal', 'bold'].includes(s.weight)) return 'Unknown weight.';
    if (s.italic !== undefined && typeof s.italic !== 'boolean') return 'italic must be a boolean.';
    if (s.lineHeight !== undefined && !number(s.lineHeight, 0.8, 3)) return 'A line height is out of range.';
    if (s.dropCap !== undefined) {
      const c = s.dropCap;
      if (!object(c) || typeof c.on !== 'boolean') return 'A drop cap is not a drop cap.';
      if (c.scale !== undefined && !number(c.scale, 1, 8)) return 'A drop cap is out of range.';
      if (c.color !== undefined && !color(c.color)) return 'A drop cap color is not a color.';
      if (c.font !== undefined && !family(c.font)) return 'A drop cap face is not a name.';
      // A picture standing in for the letter: only a kept picture of ours.
      if (c.image !== undefined && c.image !== null && !(typeof c.image === 'string' && /^\/media-files\/[0-9a-f]{16}\.(png|jpg|webp|gif)$/.test(c.image))) return 'An illustrated letter must be a kept picture.';
    }
    if (s.box !== undefined) {
      const b = s.box;
      if (!object(b)) return 'A text box frame is not a frame.';
      if (b.fill !== undefined && b.fill !== null && !color(b.fill)) return 'A fill is not a color.';
      if (b.opacity !== undefined && !number(b.opacity, 0, 1)) return 'An opacity is out of range.';
      if (b.radius !== undefined && !number(b.radius, 0, 50)) return 'A corner radius is out of range.';
      if (b.padding !== undefined && !number(b.padding, 0, 20)) return 'A padding is out of range.';
      if (b.border !== undefined && b.border !== null && (!object(b.border) || !number(b.border.width, 0, 10) || !color(b.border.color))) return 'A border is not a border.';
      if (b.shadow !== undefined && typeof b.shadow !== 'boolean') return 'shadow must be a boolean.';
      // A picture behind the words: only a kept picture of ours.
      if (b.image !== undefined && b.image !== null && !(typeof b.image === 'string' && /^\/media-files\/[0-9a-f]{16}\.(png|jpg|webp|gif)$/.test(b.image))) return 'A picture behind the words must be a kept picture.';
    }
    if (s.effect !== undefined) {
      const e = s.effect;
      if (!object(e)) return 'A letter effect is not an effect.';
      if (e.stroke !== undefined && e.stroke !== null && (!object(e.stroke) || !number(e.stroke.width, 0, 5) || !color(e.stroke.color))) return 'A letter outline is not an outline.';
      if (e.shadow !== undefined && typeof e.shadow !== 'boolean') return 'A letter shadow must be a boolean.';
    }
  }
  return null;
}
