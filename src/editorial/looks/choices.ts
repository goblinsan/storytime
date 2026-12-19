import type { CSSProperties } from 'react';
import { getTheme, themeVariables, type Appearance } from '../themes';
import { artColors } from './imagePalette';

// Each row pairs the day and night colors in the same order. The specimens
// and the full workspace consume the same tokens, including hover colors.
const roles = ['paper', 'ground', 'rail', 'ink', 'body', 'quiet', 'accent', 'second'] as const;
function pair(day: string, night: string) {
  const row = (values: string) => values.split(' ').map(hex => '#' + hex);
  return { light: row(day), dark: row(night) };
}

export const palettes = {
  Vector: pair('ffffff eff1f6 e5e9f3 111826 27334b 47546e 1844c2 a3370b',
               '181b22 101117 181d2a f4f6ff d4daec aab8d3 92b6ff ffa576'),
  Tide: pair('fbffff e7f2f1 d5e9ea 082c36 214451 395961 006766 9a3835',
             '10292e 06181d 12363a e5fffb c4e5e5 a3c7ca 51e2c4 ff9687'),
  Signal: pair('ffffff f3f3f2 e7e7e5 131312 2a2a29 50504e b42219 343434',
               '201f1e 101010 2b2928 ffffff e5e2df c2bfbc ff7569 f6eee4'),
  Iris: pair('fffdff f2eefb eae2fa 241937 453753 574768 6832a8 a02166',
             '251d33 140f20 30223f faf3ff e4daef c8b7db c7a0ff ff90c4'),
  Grove: pair('fcfff9 eff3e9 dfead9 162c21 304839 465844 245936 8d480a',
              '19261c 0f1711 253126 f3fae6 d3e3cb bbcab3 b5dd73 f6b65a'),
  Carbon: pair('ffffff f5f5f5 e6e6e6 101010 303030 525252 151515 555555',
               '191919 070707 272727 fafafa d8d8d8 b4b4b4 eeeeee bbbbbb'),
  Solar: pair('fffef7 fff4ce f8e7af 231e18 423a2e 5d503c 814200 004f85',
              '28241b 16140e 383023 fff7de e9dfbc d2c5a2 ffd040 75ceff'),
  Orbit: pair('faffff ebf6fd d9ebfa 0b203c 223b58 395273 005677 673ed1',
              '0c203e 03132c 142d54 f2f7ff ccdeff a4c4ed 43d8ff c0a1ff'),
};

export const headings = ['Space Grotesk', 'Outfit', 'Plus Jakarta Sans', 'IBM Plex Sans', 'Exo 2', 'Roboto Slab', 'Source Serif 4', 'Fraunces'] as const;
export const bodies = ['IBM Plex Sans', 'Source Sans 3', 'Atkinson Hyperlegible Next', 'Plus Jakarta Sans', 'Outfit', 'Source Serif 4'] as const;
export type Choice = {
  palette: keyof typeof palettes | 'Artwork';
  seeds?: [string, string];
  heading: typeof headings[number];
  body: typeof bodies[number];
  weight: number;
};
export const orbit: Choice = {
  palette: 'Orbit', heading: 'Plus Jakarta Sans', body: 'Source Sans 3', weight: 650,
};

export const family = (name: string) => `"${name} Variable", ${['Source Serif 4', 'Fraunces', 'Roboto Slab'].includes(name) ? 'serif' : 'sans-serif'}`;

export function colorsFor(choice: Choice, mode: Appearance) {
  const row = choice.palette === 'Artwork'
    ? (choice.seeds ? artColors(choice.seeds, mode) : palettes.Orbit[mode])
    : palettes[choice.palette][mode];
  return Object.fromEntries(roles.map((role, i) => [`--${role}`, row[i]])) as Record<`--${typeof roles[number]}`, string>;
}

export function treatment(choice: Choice, mode: Appearance): CSSProperties {
  const colors = colorsFor(choice, mode);
  const heading = family(choice.heading);
  const copy = family(choice.body);
  const variables = themeVariables({
    ...getTheme(), canvas: colors['--ground'], surface: colors['--paper'], surfaceElevated: colors['--rail'],
    borderSubtle: colors['--rail'], borderStrong: colors['--quiet'],
    textHeading: colors['--ink'], textBody: colors['--body'], textMuted: colors['--quiet'],
    accentPrimary: colors['--accent'], accentSecondary: colors['--second'], accentTertiary: colors['--second'],
    fontHeading: heading, fontReader: copy, fontBody: copy,
  }, mode, true);
  return {
    ...variables, ...colors,
    '--display': heading, '--copy': copy, '--title-weight': choice.weight,
    '--action': mode === 'dark' ? '#11211d' : '#ffffff',
  } as CSSProperties;
}

export function readChoice(value?: string): Choice | undefined {
  if (typeof value !== 'string') return;
  try {
    const { palette, heading, weight, body, seeds } = JSON.parse(value);
    if (!headings.includes(heading) || !bodies.includes(body) ||
        !Number.isInteger(weight) || weight < 400 || weight > 700) return;
    if (palette === 'Artwork') {
      if (Array.isArray(seeds) && seeds.length === 2 && seeds.every(s => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s)))
        return { palette, heading, body, weight, seeds: [seeds[0], seeds[1]] };
    } else if (typeof palette === 'string' && Object.hasOwn(palettes, palette)) return { palette: palette as Choice['palette'], heading, weight, body };
  } catch { /* A malformed or retired setting inherits its parent. */ }
}

type Theme = { id: string; overrides: Record<string, string> };
export const themeKey = (storyId?: string) => storyId ? `story:${storyId}` : 'universe';
export function resolveChoice(theme?: Theme, storyId?: string): Choice {
  const story = storyId && readChoice(theme?.overrides[themeKey(storyId)]);
  return story || readChoice(theme?.overrides.universe) || orbit;
}

export function withChoice(theme: Theme, storyId: string | undefined, choice: Choice | null) {
  const overrides = { ...theme.overrides };
  if (choice) overrides[themeKey(storyId)] = JSON.stringify(choice);
  else delete overrides[themeKey(storyId)];
  return overrides;
}

export function appearanceNow(): Appearance {
  try { return window.localStorage.getItem('editorial.appearance') === 'dark' ? 'dark' : 'light'; }
  catch { return 'light'; }
}
