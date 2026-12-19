import type { CSSProperties } from 'react';

// Each row pairs the day and night colors in the same order. The specimens
// and the full workspace consume the same tokens, including hover colors.
const roles = ['paper', 'ground', 'rail', 'ink', 'body', 'quiet', 'accent', 'second'] as const;
type Colors = { [K in typeof roles[number] as `--${K}`]: string };
function pair(day: string, night: string): Colors {
  const light = day.split(' ');
  const dark = night.split(' ');
  return Object.fromEntries(roles.map((role, i) =>
    [`--${role}`, `light-dark(#${light[i]}, #${dark[i]})`])) as Colors;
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
  palette: keyof typeof palettes;
  heading: typeof headings[number];
  body: typeof bodies[number];
  weight: number;
};
export type Slot = 'A' | 'B';
export const defaults: Record<Slot, Choice> = {
  A: { palette: 'Vector', heading: 'Space Grotesk', body: 'IBM Plex Sans', weight: 650 },
  B: { palette: 'Tide', heading: 'Outfit', body: 'IBM Plex Sans', weight: 650 },
};

export const family = (name: string) => `"${name} Variable", ${['Source Serif 4', 'Fraunces', 'Roboto Slab'].includes(name) ? 'serif' : 'sans-serif'}`;
export const treatment = (choice: Choice) => ({
  ...palettes[choice.palette],
  '--display': family(choice.heading),
  '--copy': family(choice.body),
  '--title-weight': choice.weight,
} as CSSProperties);
export const describe = (choice: Choice) =>
  `${choice.palette} / ${choice.heading} ${choice.weight} / ${choice.body}`;
