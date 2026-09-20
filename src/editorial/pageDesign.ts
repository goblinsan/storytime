import type { WorkPanel } from './api';

/**
 * Where one caption, balloon or sound effect sits, as a share of its panel.
 *
 * `width` is the box the words are given; without it the box is as wide as its
 * longest line, up to the panel. Height is never stored: a box is as tall as
 * the words inside it, and a stored height would have to be right again every
 * time the script changed.
 */
export interface TextPlacement { x: number; y: number; width?: number }

export interface PanelFrame {
  x: number; y: number; width: number; height: number; imageX: number; imageY: number;
  /**
   * How large the artwork is drawn inside the frame, as a percentage.
   *
   * 100 is the frame filled edge to edge, which is what every panel has until
   * somebody changes it. Above that the art is enlarged around the point the
   * position sliders choose, so a face can be pushed to fill a close-up;
   * below it the art is inset and the paper shows around it.
   */
  imageScale?: number;
  /**
   * The words this panel's author has moved by hand, by their piece id.
   *
   * Absent means "wherever the automatic lettering puts it", which is what
   * every panel starts as and what most of them stay. A piece appears here the
   * moment it is dragged, and leaves again when the words are reset.
   */
  text?: Record<string, TextPlacement>;
}

/** One piece of lettering: a caption, a line of dialogue, or a sound. */
export interface LetteringPiece {
  id: string;
  kind: 'caption' | 'balloon' | 'sound';
  speaker?: string;
  words: string;
}

/**
 * A panel's words in reading order, each with an id that survives a reload.
 *
 * Dialogue is keyed by its place in the line-up rather than by its text, so
 * rewriting a line keeps where it sits, and re-ordering two lines swaps their
 * places along with their words.
 */
export function letteringOf(panel: Pick<WorkPanel, 'caption' | 'dialogue' | 'sfx'>): LetteringPiece[] {
  const pieces: LetteringPiece[] = [];
  if (panel.caption) pieces.push({ id: 'caption', kind: 'caption', words: panel.caption });
  panel.dialogue.forEach((line, i) => {
    pieces.push({ id: `line-${i}`, kind: 'balloon', speaker: line.speaker, words: line.line });
  });
  if (panel.sfx.length) pieces.push({ id: 'sfx', kind: 'sound', words: panel.sfx.join(' ') });
  return pieces;
}

/** What a piece is called when a control has to name it. */
export const LETTERING_NAMES: Record<LetteringPiece['kind'], string> = {
  caption: 'caption', balloon: 'balloon', sound: 'sound effect',
};
export interface PageDesign {
  preset: 'grid' | 'cinematic' | 'hero' | 'focus';
  /** `picture`: the page takes the shape of the picture in its first frame. */
  format: 'comic' | 'manga' | 'square' | 'landscape' | 'picture';
  /** `none`: no paper at all; the frame stands on the page it is read on. */
  paper: 'ivory' | 'white' | 'black' | 'none';
  gutter: number; margin: number; border: number; showText: boolean;
  frames: Record<string, PanelFrame>;
  /**
   * Where this plate goes on paper, chosen in the print preview: a page to
   * itself, a column, or with its text. Absent, the print's own choice for
   * all plates applies.
   */
  print?: 'page' | 'column' | 'text';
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
  picture: { label: "The picture's own shape", ratio: 2 / 3 },
};
export const PAPERS = {
  ivory: 'Warm ivory', white: 'Clean white', black: 'Black ink', none: 'No paper',
};
/**
 * A plate in an illustrated work, until its author says otherwise: the
 * picture's own shape, standing on the page with no paper, margin or border.
 * A plate is one illustration, not a page of panels, so the comic page's
 * cream paper around a cropped frame was the wrong default for it: a wide
 * picture came out cropped to a portrait frame, on a beige card.
 */
export const PLATE_DESIGN: PageDesign = {
  ...DEFAULT_DESIGN, format: 'picture', paper: 'none', margin: 0, border: 0,
};
/**
 * How wide a page is for its height: its format's ratio, or the picture's
 * own when the format is the picture's shape and the picture's size is
 * known. A picture whose size was never recorded falls back to a comic page.
 */
export const pageRatio = (design: Pick<PageDesign, 'format'>, art?: { width?: number | null; height?: number | null } | null): number => (
  design.format === 'picture' && art?.width && art?.height ? art.width / art.height : PAGE_FORMATS[design.format].ratio
);
export const LAYOUTS = [
  { id: 'grid', name: 'Classic', detail: 'A steady, balanced rhythm', count: 6 },
  { id: 'cinematic', name: 'Widescreen', detail: 'Room for the world to breathe', count: 3 },
  { id: 'hero', name: 'Establishing', detail: 'Open wide, then move closer', count: 5 },
  { id: 'focus', name: 'Big finish', detail: 'Build toward the last moment', count: 4 },
] as const;
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** How small a lettering box may be squeezed, and how large the art may be drawn. */
export const MIN_TEXT_WIDTH = 8;
export const IMAGE_SCALE = { min: 50, max: 400, default: 100 };

/** How the artwork sits in its frame: where it is centred, and how large. */
export function artworkStyle(frame: PanelFrame) {
  const scale = frame.imageScale ?? IMAGE_SCALE.default;
  const at = `${frame.imageX}% ${frame.imageY}%`;
  return scale === IMAGE_SCALE.default
    ? { objectPosition: at }
    // Scaled about the same point it is positioned by, so enlarging the art
    // pushes into the part of it the author chose rather than into the middle.
    : { objectPosition: at, transform: `scale(${scale / 100})`, transformOrigin: at };
}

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

export function designFor(value?: Partial<PageDesign>, { plated = false } = {}): PageDesign {
  return { ...(plated ? PLATE_DESIGN : DEFAULT_DESIGN), ...value, frames: value?.frames ?? {} };
}
export function framesFor(panels: WorkPanel[], design: PageDesign): Record<string, PanelFrame> {
  const slots = layoutFrames(panels.length, design.preset);
  // Adding a panel to a custom composition needs new room, so reflow the whole
  // page until the author saves its new geometry. No panel is hidden or omitted.
  const custom = panels.every((p) => design.frames[p.id]);
  return Object.fromEntries(panels.map((p, i) => [p.id, custom ? design.frames[p.id] : slots[i]]));
}
