import { describe, expect, it } from 'vitest';
import { parseScript } from '../workPages.js';

const chapter = `PAGE 1

PANEL 1: Wide establishing shot. A drifting field of broken hulls stretches into starless black.
CAPTION: Slipway 9. The rim's own boneyard.

PANEL 2: Close on Malakor's face-plate -- twin slits of azure fire.
MALAKOR: Better a rumour than a name.
LYRA (small): Is that him?
SFX: THKT

PAGE 2

A quiet page: nothing is said on it.

PANEL 1: The frigate hangs motionless among the wreckage.
`;

describe('reading a comic script as pages and panels', () => {
  const pages = parseScript(chapter);

  it('finds the pages, in order', () => {
    expect(pages.map((p) => p.pageNumber)).toEqual([1, 2]);
  });

  it('finds the panels of a page', () => {
    expect(pages[0].panels.map((p) => p.panelNumber)).toEqual([1, 2]);
    expect(pages[1].panels).toHaveLength(1);
  });

  it('reads what is drawn, the caption, who speaks, and the sound', () => {
    const [first, second] = pages[0].panels;
    expect(first.description).toMatch(/^Wide establishing shot/);
    expect(first.caption).toBe("Slipway 9. The rim's own boneyard.");
    expect(second.dialogue).toEqual([
      { speaker: 'MALAKOR', line: 'Better a rumour than a name.' },
      { speaker: 'LYRA', line: '(small) Is that him?' },
    ]);
    expect(second.sfx).toEqual(['THKT']);
  });

  it('reads the framing the description gives when none is written down', () => {
    expect(pages[0].panels[0].framing).toBe('Establishing');
    expect(pages[0].panels[1].framing).toBe('Close');
  });

  it('keeps what a page says before its first panel as the page\'s own note', () => {
    expect(pages[1].note).toBe('A quiet page: nothing is said on it.');
  });

  it('reads a storyboard, where a shot is a panel', () => {
    const shots = parseScript('SHOT 1: Wide on the yard.\nSHOT 2: Close on her hands.');
    expect(shots).toHaveLength(1);
    expect(shots[0].panels.map((p) => p.framing)).toEqual(['Wide', 'Close']);
  });

  it('is not fooled by prose', () => {
    expect(parseScript('He woke in the wreck. The cold had found him first.')).toBeNull();
    expect(parseScript('')).toBeNull();
  });
});
