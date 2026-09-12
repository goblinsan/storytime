import type { WorkPanel } from './api';

export interface PanelFrame {
  x: number; y: number; width: number; height: number; imageX: number; imageY: number;
}
export interface PageDesign {
  preset: 'grid' | 'cinematic' | 'hero' | 'focus';
  format: 'comic' | 'manga' | 'square' | 'landscape';
  paper: 'ivory' | 'white' | 'black';
  gutter: number; margin: number; border: number; showText: boolean;
  frames: Record<string, PanelFrame>;
}
export const DEFAULT_DESIGN: PageDesign = {
  preset: 'grid', format: 'comic', paper: 'ivory', gutter: 1.6, margin: 5, border: 1.5,
  showText: true, frames: {},
};
export const PAGE_FORMATS = {
  comic: { label: 'Comic · 2:3', ratio: 2 / 3 },
  manga: { label: 'Manga · 5:7', ratio: 5 / 7 },
  square: { label: 'Square · 1:1', ratio: 1 },
  landscape: { label: 'Landscape · 3:2', ratio: 3 / 2 },
};
export const LAYOUTS = [
  { id: 'grid', name: 'Classic', detail: 'A steady, balanced rhythm', count: 6 },
  { id: 'cinematic', name: 'Widescreen', detail: 'Room for the world to breathe', count: 3 },
  { id: 'hero', name: 'Establishing', detail: 'Open wide, then move closer', count: 5 },
  { id: 'focus', name: 'Big finish', detail: 'Build toward the last moment', count: 4 },
] as const;
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Every panel receives a slot, including counts beyond a preset's illustration. */
export function layoutFrames(count: number, preset: PageDesign['preset']): PanelFrame[] {
  if (count === 0) return [];
  const frame = (x: number, y: number, width: number, height: number): PanelFrame =>
    ({ x, y, width, height, imageX: 50, imageY: 50 });
  if (count === 1) return [frame(0, 0, 100, 100)];
  const grid = (n: number, y: number, height: number, columns: number) => {
    columns = Math.max(columns, Math.ceil(n / Math.floor(height / 2)));
    const rows = Math.ceil(n / columns);
    return Array.from({ length: n }, (_, i) => {
      const row = Math.floor(i / columns);
      const inRow = Math.min(columns, n - row * columns);
      return frame((i % columns) * 100 / inRow, y + row * height / rows, 100 / inRow, height / rows);
    });
  };
  if (preset === 'cinematic') return grid(count, 0, 100, 1);
  if (preset === 'hero') return [frame(0, 0, 100, 44), ...grid(count - 1, 44, 56, 2)];
  if (preset === 'focus') return [...grid(count - 1, 0, 56, 2), frame(0, 56, 100, 44)];
  return grid(count, 0, 100, count <= 3 ? 1 : count > 8 ? 3 : 2);
}

export function designFor(value?: Partial<PageDesign>): PageDesign {
  return { ...DEFAULT_DESIGN, ...value, frames: value?.frames ?? {} };
}
export function framesFor(panels: WorkPanel[], design: PageDesign): Record<string, PanelFrame> {
  const slots = layoutFrames(panels.length, design.preset);
  // Adding a panel to a custom composition needs new room, so reflow the whole
  // page until the author saves its new geometry. No panel is hidden or omitted.
  const custom = panels.every((p) => design.frames[p.id]);
  return Object.fromEntries(panels.map((p, i) => [p.id, custom ? design.frames[p.id] : slots[i]]));
}
