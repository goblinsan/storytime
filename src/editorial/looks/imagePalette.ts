import { Hct, TonalPalette, argbFromHex, hexFromArgb, QuantizerCelebi, Score, argbFromRgb } from '@material/material-color-utilities';
import type { Appearance } from '../themes';

// Fixed perceptual lightness keeps ink and page apart even for pale,
// very dark or monochrome art. Hue and chroma come from the source.
export function artColors([first, second]: [string, string], mode: Appearance) {
  const seed = Hct.fromInt(argbFromHex(first));
  const base = TonalPalette.fromHueAndChroma(seed.hue, Math.min(14, seed.chroma / 3));
  const primary = TonalPalette.fromHct(seed);
  const secondary = TonalPalette.fromInt(argbFromHex(second));
  const dark = mode === 'dark';
  return [
    ...(dark ? [13, 7, 19, 97, 89, 77] : [99, 96, 92, 12, 24, 34]).map(t => base.tone(t)),
    primary.tone(dark ? 80 : 34), secondary.tone(dark ? 76 : 35),
  ].map(hexFromArgb);
}

export async function sampleImage(url: string): Promise<[string, string]> {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = url;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  ctx.drawImage(image, 0, 0, 96, 96);
  const { data } = ctx.getImageData(0, 0, 96, 96);
  const pixels = [];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] >= 128) pixels.push(argbFromRgb(data[i], data[i + 1], data[i + 2]));
  }
  if (!pixels.length) throw new Error('Empty picture');
  const clusters = QuantizerCelebi.quantize(pixels, 32);
  const [most] = [...clusters].sort((a, b) => b[1] - a[1])[0];
  const [first, second] = Score.score(clusters, { desired: 2, fallbackColorARGB: most });
  return [hexFromArgb(first), hexFromArgb(second ?? most)];
}
