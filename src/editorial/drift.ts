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

/**
 * The outline (1 where what is near is), with nothing it marks taken away, and two kinds of far scene added, as
 * they belong to what is near: holes it surrounds on every side smaller than `most` of the picture, and gaps no
 * wider than `gap` pixels between parts of it (between a walker's legs, where the painting's lit ground showed
 * through him). Blurring the outline to close it rounded every inside corner and erased thin parts: a railing's
 * lower rails, a ship's masts. A hole is small indeed (three ten-thousandths of the picture, a ring's opening): a
 * railing's thin rails and cables cut the sky behind it into pieces many times that, and those stay far. `may` has
 * the last word on each pixel: given, only far scene the painting gets wrong is added (the lit ground between the
 * walker's legs, not the sky through a tower's lattice, which then sat inside the tower like a bell jar).
 */
export function filledOutline(mask: Uint8Array, width: number, height: number, { most = 0.0003, gap = 4, may = null as ((i: number) => boolean) | null } = {}): Uint8Array {
  const n = width * height;
  const out = Uint8Array.from(mask);
  // Far scene the picture's edges can reach without crossing what is near is open; the rest is enclosed.
  const open = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0; let tail = 0;
  const reach = (i: number) => { if (!mask[i] && !open[i]) { open[i] = 1; queue[tail] = i; tail += 1; } };
  for (let x = 0; x < width; x += 1) { reach(x); reach((height - 1) * width + x); }
  for (let y = 0; y < height; y += 1) { reach(y * width); reach(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head]; head += 1;
    const x = i % width;
    if (x > 0) reach(i - 1);
    if (x < width - 1) reach(i + 1);
    if (i >= width) reach(i - width);
    if (i < n - width) reach(i + width);
  }
  const seen = new Uint8Array(n);
  for (let start = 0; start < n; start += 1) {
    if (mask[start] || open[start] || seen[start]) continue;
    head = 0; tail = 0;
    queue[tail] = start; tail += 1; seen[start] = 1;
    while (head < tail) {
      const i = queue[head]; head += 1;
      const x = i % width;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i >= width ? i - width : -1, i < n - width ? i + width : -1]) {
        if (j >= 0 && !mask[j] && !seen[j]) { seen[j] = 1; queue[tail] = j; tail += 1; }
      }
    }
    if (tail <= most * n) for (let k = 0; k < tail; k += 1) if (!may || may(queue[k])) out[queue[k]] = 1;
  }
  // Narrow gaps: far scene with what is near within `gap` pixels on both sides, across or down.
  if (gap > 0) {
    const near = (x: number, y: number) => mask[y * width + x] === 1;
    const fill = new Uint8Array(n);
    for (let y = 0; y < height; y += 1) {
      let last = -Infinity;
      const fromLeft = new Float64Array(width);
      for (let x = 0; x < width; x += 1) { if (near(x, y)) last = x; fromLeft[x] = x - last; }
      last = Infinity;
      for (let x = width - 1; x >= 0; x -= 1) {
        if (near(x, y)) last = x;
        if (!near(x, y) && fromLeft[x] <= gap && last - x <= gap) fill[y * width + x] = 1;
      }
    }
    for (let x = 0; x < width; x += 1) {
      let last = -Infinity;
      const fromTop = new Float64Array(height);
      for (let y = 0; y < height; y += 1) { if (near(x, y)) last = y; fromTop[y] = y - last; }
      last = Infinity;
      for (let y = height - 1; y >= 0; y -= 1) {
        if (near(x, y)) last = y;
        if (!near(x, y) && fromTop[y] <= gap && last - y <= gap) fill[y * width + x] = 1;
      }
    }
    for (let i = 0; i < n; i += 1) if (fill[i] && (!may || may(i))) out[i] = 1;
  }
  return out;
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
  /**
   * How much of each edge of the far layer the lined-up painting does not reach, as fractions of the picture (filled
   * with it mirrored): the drift zooms the far layer enough that these never come into view (components/Drift.tsx).
   */
  margins: { left: number; right: number; top: number; bottom: number };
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
  const none = { left: 0, right: 0, top: 0, bottom: 0 };
  if (!depth) return { width, height, far: await image('image/png'), near: null, subject: null, anchored: false, apart: null, margins: none };

  const pixels = read();
  fresh();
  context.drawImage(depth.outline, 0, 0, width, height);
  const drawn = read();
  const marked = new Uint8Array(width * height);
  for (let i = 0; i < marked.length; i += 1) marked[i] = drawn.data[i * 4] > 127 ? 1 : 0;

  // Compared where both show the far scene: outside the outline as drawn, with a margin, at a small size.
  const sw = Math.max(8, Math.round(Math.min(width, 192))); const sh = Math.max(8, Math.round(sw * height / width));
  const outlineSmall = lumaOf(depth.outline, sw, sh);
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

  // The painting, laid where it matches best. A shift uncovers a band along an edge; the band takes the painting's
  // own edge, stretched across it and softened, which reads as the scene going on (a mirror made chevrons in a
  // sky; the picture's own pixels left a cliff's twin and a mast's tip; the painting unmoved, a seam). The drift
  // zooms the far layer a little so little of a band ever shows (components/Drift.tsx).
  const k = width / sw;
  const cx = (width - 1) / 2; const cy = (height - 1) / 2;
  const s0 = fit.scale;
  const tx = cx * (1 - s0) + fit.dx * k; const ty = cy * (1 - s0) + fit.dy * k;
  const pw = s0 * width; const ph = s0 * height;
  const lined = document.createElement('canvas');
  lined.width = width;
  lined.height = height;
  const lc = lined.getContext('2d');
  if (!lc) throw new Error('This browser cannot draw the layers.');
  lc.setTransform(s0, 0, 0, s0, tx, ty);
  lc.drawImage(depth.far, 0, 0, width, height);
  lc.setTransform(1, 0, 0, 1, 0, 0);
  const left = Math.max(0, Math.ceil(tx)); const right = Math.min(width, Math.floor(tx + pw));
  const top = Math.max(0, Math.ceil(ty)); const bottom = Math.min(height, Math.floor(ty + ph));
  // Stretched from a strip thick enough not to streak, and softened well.
  const strip = Math.max(2, Math.round(Math.min(width, height) * 0.1));
  const soft = Math.max(2, Math.round(width * 0.01));
  const fadeBy = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  const stretched = document.createElement('canvas');
  stretched.width = width;
  stretched.height = height;
  const sc = stretched.getContext('2d');
  if (!sc) throw new Error('This browser cannot draw the layers.');
  // Under everything, so no corner is ever empty: the painting itself, softened.
  sc.filter = `blur(${soft}px)`;
  sc.drawImage(depth.far, 0, 0, width, height);
  sc.filter = `blur(${soft * 3}px)`;
  if (top > 0) sc.drawImage(lined, left, top, right - left, strip, left, 0, right - left, top + strip);
  if (bottom < height) sc.drawImage(lined, left, bottom - strip, right - left, strip, left, bottom - strip, right - left, height - bottom + strip);
  if (left > 0) sc.drawImage(lined, left, top, strip, bottom - top, 0, top, left + strip, bottom - top);
  if (right < width) sc.drawImage(lined, right - strip, top, strip, bottom - top, right - strip, top, width - right + strip, bottom - top);
  sc.filter = 'none';
  // The lined-up painting over it, its uncovered edges faded across a few pixels into the soft band.
  lc.globalCompositeOperation = 'destination-out';
  const fade = (x0: number, y0: number, x1: number, y1: number, rect: [number, number, number, number]) => {
    const g = lc.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    lc.fillStyle = g;
    lc.fillRect(...rect);
  };
  if (top > 0) fade(0, top, 0, top + fadeBy, [0, top, width, fadeBy]);
  if (bottom < height) fade(0, bottom, 0, bottom - fadeBy, [0, bottom - fadeBy, width, fadeBy]);
  if (left > 0) fade(left, 0, left + fadeBy, 0, [left, 0, fadeBy, height]);
  if (right < width) fade(right, 0, right - fadeBy, 0, [right - fadeBy, 0, fadeBy, height]);
  lc.globalCompositeOperation = 'source-over';
  fresh();
  context.drawImage(stretched, 0, 0);
  context.drawImage(lined, 0, 0);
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
  fresh();
  context.putImageData(painted, 0, 0);
  const far = await image('image/jpeg');

  // The outline as drawn, with its small holes and narrow gaps filled where the painting gets the far scene wrong
  // (filledOutline), then softened by a pixel or two, so the cut does not show as a hard line where the drawings
  // disagree.
  const luma = (d: Uint8ClampedArray, i: number) => 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  const filled = filledOutline(marked, width, height, {
    gap: Math.max(2, Math.round(width * 0.003)),
    may: (i) => Math.abs(luma(pixels.data, i) - luma(painted.data, i)) > 20,
  });
  for (let i = 0; i < filled.length; i += 1) { const on = filled[i] ? 255 : 0; drawn.data.set([on, on, on, 255], i * 4); }
  fresh();
  context.putImageData(drawn, 0, 0);
  const closed = document.createElement('canvas');
  closed.width = width;
  closed.height = height;
  closed.getContext('2d')?.drawImage(canvas, 0, 0);
  fresh();
  context.filter = `blur(${Math.max(1, Math.round(width / 900))}px)`;
  context.drawImage(closed, 0, 0);
  const outline = read().data;
  // Softened outward only: everything the outline marks stays solid, so a thin mast is not made see-through.
  for (let i = 0; i < filled.length; i += 1) if (filled[i]) outline[i * 4] = 255;
  const near = new ImageData(cutOut(pixels.data, outline), width, height);
  fresh();
  context.putImageData(near, 0, 0);
  return {
    width, height, far, near: await image('image/png'),
    subject: subjectOf(outline, width, height), anchored: anchoredOf(outline, width, height), apart: Number.isFinite(fit.apart) ? fit.apart : null,
    margins: {
      left: Math.max(0, tx / width), right: Math.max(0, 1 - (tx + pw) / width),
      top: Math.max(0, ty / height), bottom: Math.max(0, 1 - (ty + ph) / height),
    },
  };
}
