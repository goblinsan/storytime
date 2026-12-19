import { describe, expect, it } from 'vitest';
import { orbit, palettes, readChoice, resolveChoice, treatment, withChoice, type Choice } from '../looks/choices';

describe('theme inheritance', () => {
  it('stores a story separately, follows changed defaults after reset and preserves sibling settings', () => {
    const initial = { id: 'neutral-codex', overrides: { accentPrimary: '#004455' } };
    expect(resolveChoice(initial)).toEqual(orbit);
    const art: Choice = { ...orbit, palette: 'Artwork', seeds: ['#673ed1', '#005677'] };
    const story = { ...initial, overrides: withChoice(initial, 'one', art) };
    const next = { ...initial, overrides: withChoice(story, undefined, { ...orbit, palette: 'Iris' }) };
    expect(resolveChoice(next, 'one')).toEqual(art);
    expect(resolveChoice(next, 'two').palette).toBe('Iris');
    const reset = { ...next, overrides: withChoice(next, 'one', null) };
    expect(resolveChoice(reset, 'one').palette).toBe('Iris');
    expect(reset.overrides.accentPrimary).toBe('#004455');
  });

  it('does not apply untrusted font, color or weight data', () => {
    for (const fields of [{ body: 'unknown' }, { weight: 2000 }, { palette: '__proto__' },
      { palette: 'Artwork', seeds: ['red', '#123456'] }, { heading: 'var(--other)' }]) {
      expect(readChoice(JSON.stringify({ ...orbit, ...fields }))).toBeUndefined();
    }
  });
});

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(index => {
    const v = parseInt(hex.slice(index, index + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

const choices: Choice[] = (Object.keys(palettes) as Choice['palette'][]).map(palette => ({ ...orbit, palette }));
for (const seed of ['#000000', '#ffffff', '#eeee00', '#ff00bb', '#123456', '#05ff33']) {
  choices.push({ ...orbit, palette: 'Artwork', seeds: [seed, seed] });
}
for (const mode of ['light', 'dark'] as const) {
  it.each(choices)(`${mode} $palette keeps its ink readable`, choice => {
    const vars = treatment(choice, mode) as Record<string, string>;
    function check(fg: string, bg: string) {
      const x = luminance(vars['--' + fg]);
      const y = luminance(vars['--' + bg]);
      expect((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05), fg + ' on ' + bg).toBeGreaterThanOrEqual(4.5);
    }
    for (const bg of ['paper', 'ground', 'rail']) {
      for (const fg of ['body', 'ink', 'quiet', 'accent', 'second']) check(fg, bg);
    }
    check('action', 'accent');
  });
}
