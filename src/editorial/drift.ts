/**
 * A picture's two layers, for Inspiration (docs/story-shaping-intent.md,
 * "Inspiration"): the far scene the author's ChatGPT painted, and the near
 * layer, the picture's own pixels inside the outline ChatGPT drew of what is
 * near (server/pictureLayers.js). Made here, in the browser, from the
 * picture, its outline and its far scene.
 *
 * How they move is read from the outline. What is near and reaches the
 * picture's edges (a railing, the deck underfoot) holds still while the far
 * scene drifts behind it: moved, it would slide off its own edge, and what
 * sits on it would go with it ("Lyra is sitting on the Railing so she should
 * be moving with the railing"). What is near and floats free drifts twice as
 * far as the far scene.
 */

/** Where the near part is: the middle of its outline's bounding box, as fractions across and down; null when there is none. */
export function subjectOf(mask: Uint8ClampedArray, width: number, height: number): { x: number; y: number } | null {
  let left = width; let right = -1; let top = height; let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mask[(y * width + x) * 4] <= 127) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { x: (left + right + 1) / 2 / width, y: (top + bottom + 1) / 2 / height };
}

/**
 * Whether the near part reaches the picture's edges: white along more than `share` of any edge, read a couple of
 * pixels in, past any fringe the drawing left at its border.
 */
export function anchoredOf(mask: Uint8ClampedArray, width: number, height: number, share = 0.01): boolean {
  const white = (x: number, y: number) => mask[(y * width + x) * 4] > 127;
  const inX = Math.min(2, width - 1); const inY = Math.min(2, height - 1);
  let top = 0; let bottom = 0; let left = 0; let right = 0;
  for (let x = 0; x < width; x += 1) {
    if (white(x, inY)) top += 1;
    if (white(x, height - 1 - inY)) bottom += 1;
  }
  for (let y = 0; y < height; y += 1) {
    if (white(inX, y)) left += 1;
    if (white(width - 1 - inX, y)) right += 1;
  }
  const across = Math.max(2, width * share); const down = Math.max(2, height * share);
  return top >= across || bottom >= across || left >= down || right >= down;
}

/** The near layer, as the picture with the outline for its alpha (the outline's soft edge kept, so it sits in cleanly). */
export function cutOut(rgba: Uint8ClampedArray, mask: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(rgba.length);
  out.set(rgba);
  for (let i = 0; i < out.length; i += 4) out[i + 3] = Math.max(0, Math.min(255, Math.round((mask[i] - 16) * 1.1)));
  return out;
}

export interface Layers {
  width: number;
  height: number;
  /** The far scene: the whole picture when it has no depth. */
  far: Blob;
  /** What is near, cut from the picture, when it has depth. */
  near: Blob | null;
  subject: { x: number; y: number } | null;
  /** The near part reaches the picture's edges, so it holds still. */
  anchored: boolean;
}

/**
 * The layers of a picture, as images to show, its outline and far scene laid to the picture's own size (ChatGPT
 * draws at sizes of its own). Worked at no more than `most` pixels across, which is plenty for a drift.
 */
export async function layersOf(picture: ImageBitmap, depth: { outline: ImageBitmap; far: ImageBitmap } | null, most = 1800): Promise<Layers> {
  const scale = Math.min(1, most / picture.width);
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser cannot draw the layers.');
  const image = (type: string) => new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The layer could not be made.'))), type, 0.92));
  context.drawImage(picture, 0, 0, width, height);
  if (!depth) return { width, height, far: await image('image/png'), near: null, subject: null, anchored: false };

  const pixels = context.getImageData(0, 0, width, height);
  // The outline softened by a pixel or two, so the cut does not show as a hard line where the drawings disagree.
  context.clearRect(0, 0, width, height);
  context.filter = `blur(${Math.max(1, Math.round(width / 900))}px)`;
  context.drawImage(depth.outline, 0, 0, width, height);
  context.filter = 'none';
  const outline = context.getImageData(0, 0, width, height).data;
  const near = new ImageData(cutOut(pixels.data, outline), width, height);

  context.clearRect(0, 0, width, height);
  context.drawImage(depth.far, 0, 0, width, height);
  const far = await image('image/jpeg');
  context.clearRect(0, 0, width, height);
  context.putImageData(near, 0, 0);
  return { width, height, far, near: await image('image/png'), subject: subjectOf(outline, width, height), anchored: anchoredOf(outline, width, height) };
}
