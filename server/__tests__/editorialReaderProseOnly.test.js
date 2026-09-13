/**
 * The reader is for reading the work, not its planning.
 *
 * It printed a chapter's In brief under its title, so every chapter opened on a
 * summary of what was about to happen in it. The fields a work is planned with
 * -- what it is, what it holds to, its image style -- belong on the work's own
 * page; the reader shows its title and its prose, and the plates placed in it.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const reader = readFileSync(path.join(here, '..', '..', 'src', 'editorial', 'pages', 'Reader.tsx'), 'utf8')
  // Comments may say what is left out; only the code is held to it.
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('the reader', () => {
  it('reads the prose of the work it opens', () => {
    expect(reader).toMatch(/toParagraphs\(work\.data\?\.content/);
    expect(reader).toMatch(/work\.data\.title/);
  });

  it('prints none of the fields a work is planned with', () => {
    for (const field of ['description', 'metadata', 'imageStyle', 'imageStyleNegative', 'audience']) {
      expect(reader, `the reader prints the work's ${field}`).not.toMatch(new RegExp(`work\\.data\\??\\.${field}\\b`));
    }
  });
});
