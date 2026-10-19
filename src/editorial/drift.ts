/**
 * A picture's two layers, for Inspiration (docs/story-shaping-intent.md,
 * "Inspiration"): the subject, cut out by its mask (made on the picture
 * service, server/pictureLayers.js), and the background with the hole the
 * subject leaves filled from what is around it, so the two can drift apart
 * without a hole or a ghost showing. Made here, in the browser, from the
 * picture and its mask; nothing but the mask is kept.
 *
 * The fill is a push-pull pyramid: the picture is halved again and again,
 * each level carrying the colors around the hole inward, then the levels are
 * laid back from the coarsest, so the hole takes a smooth blend of its
 * surroundings. The drift uncovers only a few percent of the subject's edge,
 * which is where the fill shows.
 */

/** The hole the subject leaves: its mask brighter than half, grown by `grow` pixels so its soft edge goes too. */
export function holeOf(mask: Uint8ClampedArray, width: number, height: number, grow: number): Uint8Array {
  let hole = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i += 1) hole[i] = mask[i * 4] > 127 ? 1 : 0;
  for (let step = 0; step < grow; step += 1) {
    const next = new Uint8Array(hole);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (hole[i]) continue;
        if ((x > 0 && hole[i - 1]) || (x < width - 1 && hole[i + 1]) || (y > 0 && hole[i - width]) || (y < height - 1 && hole[i + width])) next[i] = 1;
      }
    }
    hole = next;
  }
  return hole;
}

/** Fills the hole in `rgba` (width by height) from what is around it, in place. Pixels outside the hole are not touched. */
export function fillHole(rgba: Uint8ClampedArray, width: number, height: number, hole: Uint8Array): void {
  type Level = { w: number; h: number; color: Float32Array; weight: Float32Array };
  const first: Level = { w: width, h: height, color: new Float32Array(width * height * 3), weight: new Float32Array(width * height) };
  for (let i = 0; i < width * height; i += 1) {
    if (hole[i]) continue;
    first.weight[i] = 1;
    first.color[i * 3] = rgba[i * 4];
    first.color[i * 3 + 1] = rgba[i * 4 + 1];
    first.color[i * 3 + 2] = rgba[i * 4 + 2];
  }
  // Push: each level halves the one below, keeping the weighted mean of what is known.
  const levels: Level[] = [first];
  while (levels.at(-1)!.w > 1 || levels.at(-1)!.h > 1) {
    const below = levels.at(-1)!;
    const w = Math.max(1, Math.ceil(below.w / 2));
    const h = Math.max(1, Math.ceil(below.h / 2));
    const level: Level = { w, h, color: new Float32Array(w * h * 3), weight: new Float32Array(w * h) };
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let sum = 0; let r = 0; let g = 0; let b = 0;
        for (let dy = 0; dy < 2; dy += 1) {
          for (let dx = 0; dx < 2; dx += 1) {
            const sx = Math.min(below.w - 1, x * 2 + dx);
            const sy = Math.min(below.h - 1, y * 2 + dy);
            const j = sy * below.w + sx;
            const wt = below.weight[j];
            sum += wt; r += below.color[j * 3] * wt; g += below.color[j * 3 + 1] * wt; b += below.color[j * 3 + 2] * wt;
          }
        }
        const k = y * w + x;
        if (sum > 0) { level.color[k * 3] = r / sum; level.color[k * 3 + 1] = g / sum; level.color[k * 3 + 2] = b / sum; }
        level.weight[k] = Math.min(1, sum);
      }
    }
    levels.push(level);
  }
  // Pull: from the coarsest, each level's unknown part takes the level above, sampled smoothly.
  for (let n = levels.length - 2; n >= 0; n -= 1) {
    const level = levels[n];
    const above = levels[n + 1];
    for (let y = 0; y < level.h; y += 1) {
      for (let x = 0; x < level.w; x += 1) {
        const k = y * level.w + x;
        const own = level.weight[k];
        if (own >= 1) continue;
        // Bilinear, in the coarser level's own pixel centers.
        const fx = Math.min(above.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
        const fy = Math.min(above.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
        const x0 = Math.floor(fx); const y0 = Math.floor(fy);
        const x1 = Math.min(above.w - 1, x0 + 1); const y1 = Math.min(above.h - 1, y0 + 1);
        const ax = fx - x0; const ay = fy - y0;
        for (let c = 0; c < 3; c += 1) {
          const top = above.color[(y0 * above.w + x0) * 3 + c] * (1 - ax) + above.color[(y0 * above.w + x1) * 3 + c] * ax;
          const bottom = above.color[(y1 * above.w + x0) * 3 + c] * (1 - ax) + above.color[(y1 * above.w + x1) * 3 + c] * ax;
          const pulled = top * (1 - ay) + bottom * ay;
          level.color[k * 3 + c] = level.color[k * 3 + c] * own + pulled * (1 - own);
        }
        level.weight[k] = 1;
      }
    }
  }
  for (let i = 0; i < width * height; i += 1) {
    if (!hole[i]) continue;
    rgba[i * 4] = first.color[i * 3];
    rgba[i * 4 + 1] = first.color[i * 3 + 1];
    rgba[i * 4 + 2] = first.color[i * 3 + 2];
    rgba[i * 4 + 3] = 255;
  }
}

/** Where the subject is in the picture: the middle of its mask's bounding box, as fractions across and down; null when there is none. */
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

/** The subject, as the picture with the mask for its alpha (the mask's soft edge kept, so it sits in cleanly). */
export function cutOut(rgba: Uint8ClampedArray, mask: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(rgba.length);
  out.set(rgba);
  for (let i = 0; i < out.length; i += 4) out[i + 3] = Math.max(0, Math.min(255, Math.round((mask[i] - 16) * 1.1)));
  return out;
}

/**
 * The layers of a picture, as images to show: the background (the whole picture when there is no mask) and,
 * with a mask, the subject. Worked at no more than `most` pixels across, which is plenty for a drift.
 */
export async function layersOf(picture: ImageBitmap, mask: ImageBitmap | null, most = 1800): Promise<{ width: number; height: number; background: Blob; foreground: Blob | null; subject: { x: number; y: number } | null }> {
  const scale = Math.min(1, most / picture.width);
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser cannot draw the layers.');
  const png = () => new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The layer could not be made.'))), 'image/png'));
  context.drawImage(picture, 0, 0, width, height);
  if (!mask) return { width, height, background: await png(), foreground: null, subject: null };

  const pixels = context.getImageData(0, 0, width, height);
  context.clearRect(0, 0, width, height);
  context.drawImage(mask, 0, 0, width, height);
  const masked = context.getImageData(0, 0, width, height).data;

  const where = subjectOf(masked, width, height);
  const subject = new ImageData(cutOut(pixels.data, masked), width, height);
  const hole = holeOf(masked, width, height, Math.max(2, Math.round(width * 0.004)));
  fillHole(pixels.data, width, height, hole);
  context.putImageData(pixels, 0, 0);
  const background = await png();
  context.clearRect(0, 0, width, height);
  context.putImageData(subject, 0, 0);
  return { width, height, background, foreground: await png(), subject: where };
}
