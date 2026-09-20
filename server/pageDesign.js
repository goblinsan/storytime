/** Validate the entire composition before changing a page. Coordinates are percentages. */
export function validatePageDesign(design) {
  const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const number = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  if (!object(design)) return 'design must be an object.';
  if (!['grid', 'cinematic', 'hero', 'focus'].includes(design.preset)) return 'Unknown page layout.';
  // 'picture' is the picture's own shape; 'none' is no paper at all: both for
  // a plate in an illustrated work, which is one picture rather than a page.
  if (!['comic', 'manga', 'square', 'landscape', 'picture'].includes(design.format)) return 'Unknown page format.';
  if (!['ivory', 'white', 'black', 'none'].includes(design.paper)) return 'Unknown paper color.';
  // Where the plate goes on paper, chosen in the print preview; absent means the print's choice.
  if (design.print !== undefined && !['page', 'column', 'text'].includes(design.print)) return 'Unknown place on paper.';
  if (!number(design.gutter, 0, 5) || !number(design.margin, 0, 10) || !number(design.border, 0, 5)) {
    return 'Page spacing or border is out of range.';
  }
  if (typeof design.showText !== 'boolean') return 'showText must be a boolean.';
  if (!object(design.frames) || Object.keys(design.frames).length > 500) return 'Invalid panel frames.';
  for (const frame of Object.values(design.frames)) {
    if (!object(frame) || !number(frame.x, 0, 100) || !number(frame.y, 0, 100)
      || !number(frame.width, 2, 100) || !number(frame.height, 2, 100)
      || frame.x + frame.width > 100.001 || frame.y + frame.height > 100.001
      || !number(frame.imageX, 0, 100) || !number(frame.imageY, 0, 100)) return 'A panel frame is outside the page.';
    if (frame.imageScale !== undefined && !number(frame.imageScale, 50, 400)) return 'Artwork scale is out of range.';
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
