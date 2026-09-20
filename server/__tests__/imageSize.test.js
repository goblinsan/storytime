import { describe, expect, it } from 'vitest';
import { dimensionsOf } from '../imageSize.js';

const png = (w, h) => {
  const b = Buffer.alloc(33, 0);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
};
const gif = (w, h) => { const b = Buffer.alloc(13, 0); b.write('GIF89a', 0); b.writeUInt16LE(w, 6); b.writeUInt16LE(h, 8); return b; };
const jpeg = (w, h) => Buffer.concat([
  Buffer.from([0xff, 0xd8]),
  // An APP0 segment first, as cameras write, then the frame header.
  Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]),
  Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03]),
  Buffer.alloc(12, 0),
]);
const webpVP8X = (w, h) => {
  const b = Buffer.alloc(30, 0);
  b.write('RIFF', 0); b.write('WEBP', 8); b.write('VP8X', 12);
  b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3);
  return b;
};
const webpLossy = (w, h) => {
  const b = Buffer.alloc(30, 0);
  b.write('RIFF', 0); b.write('WEBP', 8); b.write('VP8 ', 12);
  b.writeUInt16LE(w, 26); b.writeUInt16LE(h, 28);
  return b;
};

describe('dimensionsOf', () => {
  it('reads a PNG, a GIF, a JPEG and both WebP kinds', () => {
    expect(dimensionsOf(png(832, 1248))).toEqual({ width: 832, height: 1248 });
    expect(dimensionsOf(gif(320, 200))).toEqual({ width: 320, height: 200 });
    expect(dimensionsOf(jpeg(1536, 1024))).toEqual({ width: 1536, height: 1024 });
    expect(dimensionsOf(webpVP8X(1920, 1080))).toEqual({ width: 1920, height: 1080 });
    expect(dimensionsOf(webpLossy(640, 427))).toEqual({ width: 640, height: 427 });
  });

  it('is nothing for what it does not know, or too little of it', () => {
    expect(dimensionsOf(Buffer.from('not a picture at all, just words'))).toBeNull();
    expect(dimensionsOf(Buffer.from([0x89, 0x50]))).toBeNull();
    expect(dimensionsOf(null)).toBeNull();
  });
});
