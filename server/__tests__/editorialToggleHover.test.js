/**
 * A toggle's selected mark is a 2px rule under its label (workspace.css, the
 * toggle role). Hover changes the ground only. The toggle's hover rule did not
 * state the rule's color, so an unpressed toggle took the filled button's hover
 * border and looked pressed while the pointer was on it; in dark the hover rule
 * was brighter than the selected one (the design critique, 2026-10-19).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../src/editorial/styles/workspace.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('a toggle looks pressed only when it is', () => {
  it('keeps the rule transparent when an unpressed toggle is hovered', () => {
    expect(rule('.editorial-app .editorial-button--toggle:hover:not(:disabled)')).toMatch(/border-bottom-color:\s*transparent/);
  });
  it('keeps the rule when a pressed toggle is hovered', () => {
    expect(rule(".editorial-app .editorial-button--toggle[aria-pressed='true']:hover:not(:disabled)")).toMatch(/border-bottom-color:\s*var\(--editorial-accent-primary/);
  });
});
