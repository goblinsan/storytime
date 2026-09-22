import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { markedXhtml, spansOf } from '../inlineMarks.js';

describe('inline marks on the server', () => {
  it('reads the same marks the client reads', () => {
    expect(spansOf('a **b** c *d* e _f_')).toEqual([
      { text: 'a ' }, { text: 'b', bold: true }, { text: ' c ' }, { text: 'd', italic: true }, { text: ' e ' }, { text: 'f', italic: true },
    ]);
    // Both sides carry the one pattern.
    const client = readFileSync(new URL('../../src/editorial/inlineMarks.ts', import.meta.url), 'utf8');
    const server = readFileSync(new URL('../inlineMarks.js', import.meta.url), 'utf8');
    const pattern = (s) => s.match(/const MARK = (.*);/)[1];
    expect(pattern(server)).toBe(pattern(client));
  });

  it('sets marks as strong and em, escaping the words', () => {
    const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    expect(markedXhtml('**Bold** & <safe>, *soft*', escape)).toBe('<strong>Bold</strong> &amp; &lt;safe>, <em>soft</em>');
  });
});
