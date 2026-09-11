import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * The text size in Settings multiplies one token, and it reaches only what is
 * built from that token. A step of the type scale written as a bare number
 * would stay the same size while everything around it grew.
 */
describe('the text size setting reaches all of the type', () => {
  const tokens = read('src/editorial/styles/tokens.css');

  it('scales every step of the type scale', () => {
    const steps = [...tokens.matchAll(/--editorial-font-size-([\w-]+):\s*([^;]+);/g)];
    expect(steps.length).toBe(8);
    const unscaled = steps.filter((m) => !m[2].includes('var(--editorial-text-scale)')).map((m) => m[1]);
    expect(unscaled, 'a type step that ignores the text size setting').toEqual([]);
  });

  it('declares a scale for every size Settings offers', () => {
    const offered = [...read('src/editorial/textSize.ts').matchAll(/id: '(\w+)'/g)].map((m) => m[1]);
    expect(offered.length).toBeGreaterThan(1);
    for (const size of offered.filter((s) => s !== 'normal')) {
      expect(tokens, `no scale for the "${size}" text size`).toContain(`html[data-editorial-text='${size}']`);
    }
  });

  it('applies the stored size before the first paint, from the key Settings writes', () => {
    const key = read('src/editorial/textSize.ts').match(/TEXT_SIZE_KEY = '([^']+)'/)[1];
    const page = read('index.html');
    expect(page).toContain(`localStorage.getItem('${key}')`);
    expect(page).toContain('dataset.editorialText');
  });
});
