/**
 * A picture's two layers, for Inspiration (docs/story-shaping-intent.md,
 * "Inspiration"), made here, in the browser, from the picture, the outline
 * the author's ChatGPT drew of what is near, and the far scene it painted
 * (server/pictureLayers.js). The near layer is the picture's own pixels
 * inside the outline. The far layer is ChatGPT's painting, which has nothing
 * near left in it, so nothing drifts away as a ghost (the far layer made of
 * the picture's own pixels left behind whatever the outline missed: a ship's
 * thin antennas, a strip of wall). ChatGPT repaints the whole scene and can
 * move it (it raised Slipway 9's horizon by a seventh of the picture), so the
 * painting is laid where it best matches the picture, and its colors are
 * brought to the picture's, area by area. Without motion the picture itself
 * is shown, so at rest it is always the author's own (components/Drift.tsx).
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

/**
 * Where ChatGPT's painting lines up best with the picture, compared where both show the far scene (`far`, 1 there):
 * the scale about the middle and the shift, in pixels, that carry the painting onto the picture, and how far apart
 * they still are (the mean difference of the two, each evened out to the same brightness and contrast). Both are
 * luminance at the same small size. A painting point q lands at p = scale * (q - middle) + middle + shift.
 */
export function alignOf(picture: Float32Array, painting: Float32Array, far: Uint8Array, width: number, height: number): { scale: number; dx: number; dy: number; apart: number } {
  const evened = (values: Float32Array, where: Uint8Array | null) => {
    let n = 0; let sum = 0; let squares = 0;
    for (let i = 0; i < values.length; i += 1) if (!where || where[i]) { n += 1; sum += values[i]; squares += values[i] * values[i]; }
    const mean = n ? sum / n : 0;
    const spread = Math.sqrt(Math.max(1e-6, n ? squares / n - mean * mean : 1));
    return values.map((v) => (v - mean) / spread);
  };
  const a = evened(picture, far);
  const b = evened(painting, null);
  const cx = (width - 1) / 2; const cy = (height - 1) / 2;
  const enough = far.reduce((n, v) => n + v, 0) * 0.5;
  const apartAt = (scale: number, dx: number, dy: number) => {
    let sum = 0; let n = 0;
    for (let y = 0; y < height; y += 1) {
      const qy = (y - cy - dy) / scale + cy;
      if (qy < 0 || qy > height - 1) continue;
      const y0 = Math.floor(qy); const y1 = Math.min(height - 1, y0 + 1); const ay = qy - y0;
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (!far[i]) continue;
        const qx = (x - cx - dx) / scale + cx;
        if (qx < 0 || qx > width - 1) continue;
        const x0 = Math.floor(qx); const x1 = Math.min(width - 1, x0 + 1); const ax = qx - x0;
        const v = (b[y0 * width + x0] * (1 - ax) + b[y0 * width + x1] * ax) * (1 - ay) + (b[y1 * width + x0] * (1 - ax) + b[y1 * width + x1] * ax) * ay;
        sum += Math.abs(v - a[i]); n += 1;
      }
    }
    return n >= enough && n > 0 ? sum / n : Infinity;
  };
  let best = { scale: 1, dx: 0, dy: 0, apart: apartAt(1, 0, 0) };
  const search = (scales: number[], xs: number[], ys: number[]) => {
    for (const scale of scales) for (const dy of ys) for (const dx of xs) {
      const apart = apartAt(scale, dx, dy);
      if (apart < best.apart) best = { scale, dx, dy, apart };
    }
  };
  const steps = (from: number, to: number, by: number) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + i * by);
  // Coarse: up to a fifth of the height up or down, a tenth of the width across, eight percent larger or smaller.
  search([0.92, 0.96, 1, 1.04, 1.08], steps(-0.1 * width, 0.1 * width, 0.02 * width), steps(-0.2 * height, 0.2 * height, 0.02 * height));
  // Then finer, around the best.
  const { scale, dx, dy } = best;
  search(steps(scale - 0.02, scale + 0.02, 0.01), steps(dx - 0.02 * width, dx + 0.02 * width, 0.005 * width), steps(dy - 0.02 * height, dy + 0.02 * height, 0.005 * height));
  return best;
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
  /** The far layer: ChatGPT's painting, laid on the picture and in its colors; the whole picture when it has no depth. */
  far: Blob;
  /** What is near, cut from the picture, when it has depth. */
  near: Blob | null;
  subject: { x: number; y: number } | null;
  /** The near part reaches the picture's edges, so it holds still. */
  anchored: boolean;
  /** How far ChatGPT's painting still is from the picture once laid where it matches best (0 the same; about 0.2 is close). */
  apart: number | null;
}

/**
 * The colors to add to the painting so that, area by area, it has the picture's colors: their difference where both
 * show the far scene, spread smoothly across what is near (each channel's difference, and how much far scene there
 * is, blurred over `radius` and divided). Both RGBA at the same small size; `far` is 1 where both show the far scene.
 */
export function colorShiftOf(picture: Uint8ClampedArray, painting: Uint8ClampedArray, far: Uint8Array, width: number, height: number, radius: number): Float32Array {
  const n = width * height;
  const sums = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i += 1) {
    if (!far[i]) continue;
    for (let c = 0; c < 3; c += 1) sums[c][i] = picture[i * 4 + c] - painting[i * 4 + c];
    sums[3][i] = 1;
  }
  // A box blur, across then down, twice: close enough to a smooth blur, and quick.
  const blur = (values: Float32Array) => {
    let a: Float32Array = values; let b: Float32Array = new Float32Array(n);
    for (let pass = 0; pass < 2; pass += 1) {
      for (let y = 0; y < height; y += 1) {
        let run = 0;
        for (let x = -radius; x <= radius; x += 1) run += a[y * width + Math.min(width - 1, Math.max(0, x))];
        for (let x = 0; x < width; x += 1) {
          b[y * width + x] = run / (radius * 2 + 1);
          run += a[y * width + Math.min(width - 1, x + radius + 1)] - a[y * width + Math.max(0, x - radius)];
        }
      }
      [a, b] = [b, a];
      for (let x = 0; x < width; x += 1) {
        let run = 0;
        for (let y = -radius; y <= radius; y += 1) run += a[Math.min(height - 1, Math.max(0, y)) * width + x];
        for (let y = 0; y < height; y += 1) {
          b[y * width + x] = run / (radius * 2 + 1);
          run += a[Math.min(height - 1, y + radius + 1) * width + x] - a[Math.max(0, y - radius) * width + x];
        }
      }
      [a, b] = [b, a];
    }
    return a;
  };
  const [r, g, bl, weight] = sums.map(blur);
  const shift = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const w = weight[i];
    if (w < 1e-3) continue;
    shift[i * 3] = r[i] / w; shift[i * 3 + 1] = g[i] / w; shift[i * 3 + 2] = bl[i] / w;
  }
  return shift;
}

/** The luminance of an image drawn at a small size, for lining up. */
function lumaOf(image: CanvasImageSource, width: number, height: number): Float32Array {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return new Float32Array(width * height);
  context.drawImage(image, 0, 0, width, height);
  const rgba = context.getImageData(0, 0, width, height).data;
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i += 1) out[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  return out;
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
  const read = () => context.getImageData(0, 0, width, height);
  const fresh = () => { context.setTransform(1, 0, 0, 1, 0, 0); context.filter = 'none'; context.clearRect(0, 0, width, height); };
  context.drawImage(picture, 0, 0, width, height);
  if (!depth) return { width, height, far: await image('image/png'), near: null, subject: null, anchored: false, apart: null };

  const pixels = read();
  // The outline with its small holes closed (the gap between a walker's legs belongs to the walker: left out, it
  // showed the painting's lit ground through him), then softened by a pixel or two, so the cut does not show as a
  // hard line where the drawings disagree. Closed by growing it and shrinking it back, each by blurring and keeping
  // what is nearly all in, or at all in.
  const binary = (keep: (v: number) => boolean) => {
    const image = read();
    for (let i = 0; i < image.data.length; i += 4) { const on = keep(image.data[i]) ? 255 : 0; image.data.set([on, on, on, 255], i); }
    fresh();
    context.putImageData(image, 0, 0);
    const copy = document.createElement('canvas');
    copy.width = width;
    copy.height = height;
    copy.getContext('2d')?.drawImage(canvas, 0, 0);
    return copy;
  };
  const reach = Math.max(2, Math.round(width * 0.005));
  fresh();
  context.drawImage(depth.outline, 0, 0, width, height);
  const drawn = binary((v) => v > 127);
  fresh();
  context.filter = `blur(${reach}px)`;
  context.drawImage(drawn, 0, 0);
  const grown = binary((v) => v > 30);
  fresh();
  context.filter = `blur(${reach}px)`;
  context.drawImage(grown, 0, 0);
  const closed = binary((v) => v > 225);
  fresh();
  context.filter = `blur(${Math.max(1, Math.round(width / 900))}px)`;
  context.drawImage(closed, 0, 0);
  const outline = read().data;
  const near = new ImageData(cutOut(pixels.data, outline), width, height);

  // Compared where both show the far scene: outside the outline, with a margin, at a small size.
  const sw = Math.max(8, Math.round(Math.min(width, 192))); const sh = Math.max(8, Math.round(sw * height / width));
  const outlineSmall = lumaOf(closed, sw, sh);
  const farSmall = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      let clear = true;
      for (let dy = -2; dy <= 2 && clear; dy += 1) for (let dx = -2; dx <= 2 && clear; dx += 1) {
        const yy = Math.min(sh - 1, Math.max(0, y + dy)); const xx = Math.min(sw - 1, Math.max(0, x + dx));
        if (outlineSmall[yy * sw + xx] > 64) clear = false;
      }
      farSmall[y * sw + x] = clear ? 1 : 0;
    }
  }
  const fit = alignOf(lumaOf(picture, sw, sh), lumaOf(depth.far, sw, sh), farSmall, sw, sh);

  // The painting, laid where it matches best. A shift uncovers a strip along an edge; that strip takes the painting
  // mirrored, so it carries on from what is next to it (the painting unmoved showed there as a seam).
  const k = width / sw;
  const cx = (width - 1) / 2; const cy = (height - 1) / 2;
  const s0 = fit.scale;
  const tx = cx * (1 - s0) + fit.dx * k; const ty = cy * (1 - s0) + fit.dy * k;
  const pw = s0 * width; const ph = s0 * height;
  fresh();
  // An opaque ground first: where the mirrored and lined-up paintings meet, each covers part of a pixel, and the bare
  // canvas showing through darkened that column into a line.
  context.drawImage(depth.far, 0, 0, width, height);
  // Across: mirrored to the left, unmoved, mirrored to the right; down likewise; the corners take both.
  const across = [[-s0, tx, tx > 0], [s0, tx, true], [-s0, tx + 2 * pw, tx + pw < width]] as const;
  const down = [[-s0, ty, ty > 0], [s0, ty, true], [-s0, ty + 2 * ph, ty + ph < height]] as const;
  for (const [a, e, wantX] of across) {
    for (const [d, f, wantY] of down) {
      if (!wantX || !wantY || (a > 0 && d > 0)) continue;
      context.setTransform(a, 0, 0, d, e, f);
      context.drawImage(depth.far, 0, 0, width, height);
    }
  }
  context.setTransform(s0, 0, 0, s0, tx, ty);
  context.drawImage(depth.far, 0, 0, width, height);
  context.setTransform(1, 0, 0, 1, 0, 0);
  const painted = read();

  // Its colors brought to the picture's, area by area.
  const small = document.createElement('canvas');
  small.width = sw;
  small.height = sh;
  const smallContext = small.getContext('2d', { willReadFrequently: true });
  let shift: Float32Array | null = null;
  if (smallContext) {
    smallContext.drawImage(picture, 0, 0, sw, sh);
    const pictureSmall = smallContext.getImageData(0, 0, sw, sh).data;
    smallContext.clearRect(0, 0, sw, sh);
    smallContext.drawImage(canvas, 0, 0, sw, sh);
    const paintedSmall = smallContext.getImageData(0, 0, sw, sh).data;
    shift = colorShiftOf(pictureSmall, paintedSmall, farSmall, sw, sh, Math.max(2, Math.round(sw * 0.06)));
  }
  if (shift) {
    for (let y = 0; y < height; y += 1) {
      const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / k - 0.5));
      const y0 = Math.floor(fy); const y1 = Math.min(sh - 1, y0 + 1); const ay = fy - y0;
      for (let x = 0; x < width; x += 1) {
        const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / k - 0.5));
        const x0 = Math.floor(fx); const x1 = Math.min(sw - 1, x0 + 1); const ax = fx - x0;
        const i = (y * width + x) * 4;
        for (let c = 0; c < 3; c += 1) {
          const top = shift[(y0 * sw + x0) * 3 + c] * (1 - ax) + shift[(y0 * sw + x1) * 3 + c] * ax;
          const bottom = shift[(y1 * sw + x0) * 3 + c] * (1 - ax) + shift[(y1 * sw + x1) * 3 + c] * ax;
          painted.data[i + c] += top * (1 - ay) + bottom * ay;
        }
      }
    }
  }
  // Where the shift uncovered an edge, the picture's own far scene carries on from the painting, which now lies
  // where the picture's does (a mirrored strip showed a twin of a cliff, and chevrons in a sky); what is near there
  // keeps the mirrored painting, so nothing near is left behind to drift.
  // Blended across a few pixels, so the painting's own edge does not show as a line.
  const blend = Math.max(4, Math.round(width * 0.006));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // How far outside the painting this pixel is (negative inside it).
      const out = Math.max(tx - x, x + 1 - (tx + pw), ty - y, y + 1 - (ty + ph));
      if (out <= -blend) continue;
      const i = (y * width + x) * 4;
      if (outline[i] > 64) continue;
      const w = Math.min(1, (out + blend) / blend);
      for (let c = 0; c < 3; c += 1) painted.data[i + c] = painted.data[i + c] * (1 - w) + pixels.data[i + c] * w;
    }
  }
  fresh();
  context.putImageData(painted, 0, 0);
  const far = await image('image/jpeg');
  fresh();
  context.putImageData(near, 0, 0);
  return {
    width, height, far, near: await image('image/png'),
    subject: subjectOf(outline, width, height), anchored: anchoredOf(outline, width, height), apart: Number.isFinite(fit.apart) ? fit.apart : null,
  };
}
