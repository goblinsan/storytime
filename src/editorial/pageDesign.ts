import type { WorkPanel } from './api';
import { mediaUrl } from './mediaUrl';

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
   * The page's backdrop rather than a picture on it: drawn first, under
   * every other frame and the words, filling the page and cropped to it,
   * with none of a frame's chrome. Not the picture the page takes its
   * shape from.
   */
  background?: boolean;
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
   * How the picture meets the frame: filling it, cropped at the edges, which
   * is what every frame does until told otherwise; or fitted whole inside
   * it, smaller than the frame, with the frame's own ground showing around.
   */
  fit?: 'cover' | 'contain';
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
/**
 * Words set on the page itself, for a storybook: a box of text placed
 * anywhere on the spread, with its own type, color and dress. Not a panel's
 * caption or balloon, which belong to a frame; this belongs to the page.
 * Positions and the width are shares of the page; the type size is a share
 * of the page's width, so the words scale with the page.
 */
export interface TextStyle {
  /** A family name: one of the FONT_CHOICES, or any Google Font by name. */
  font?: string;
  /** As a percentage of the page's width. */
  size?: number;
  color?: string;
  align?: 'left' | 'center' | 'right';
  weight?: 'normal' | 'bold';
  italic?: boolean;
  lineHeight?: number;
  /**
   * A first letter set large, in its own face and color: a drop cap. With a
   * picture, the picture stands in for the letter: an illuminated initial,
   * drawn or uploaded, as tall as the cap would be.
   */
  dropCap?: { on: boolean; scale?: number; color?: string; font?: string; image?: string | null };
  /** The box the words sit in: no fill by default. */
  box?: {
    fill?: string | null; opacity?: number; radius?: number; padding?: number;
    border?: { width: number; color: string } | null; shadow?: boolean;
    /** A kept picture behind the words, filling the box. */
    image?: string | null;
  };
  /** What is done to the letters themselves. */
  effect?: { stroke?: { width: number; color: string } | null; shadow?: boolean };
}
export interface TextBox {
  id: string;
  x: number; y: number; width: number;
  /** Absent: as tall as its words. */
  height?: number;
  text: string;
  style: TextStyle;
}

export interface PageDesign {
  /** A comic page's rhythm, or a storybook spread's layout. */
  preset: 'grid' | 'cinematic' | 'hero' | 'focus' | SpreadPreset | PagePreset;
  /**
   * `picture`: the page takes the shape of the picture in its first frame.
   * `spread`: two facing pages of a book, the fold down the middle: a
   * landscape letter sheet, which folded gives two half-letter pages.
   */
  format: 'comic' | 'manga' | 'square' | 'landscape' | 'picture' | 'spread' | 'page' | 'cover' | 'custom';
  /** The page's own size, width by height in any one unit, when the format is custom. */
  size?: { width: number; height: number };
  /** A cover: the page that opens the work, before its first chapter. */
  role?: 'cover';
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
  /** Words set on the page, for a storybook. */
  texts?: TextBox[];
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
  spread: { label: 'Storybook spread · two pages', ratio: 11 / 8.5 },
  page: { label: 'Storybook page · one side of a spread', ratio: 5.5 / 8.5 },
  cover: { label: 'Cover · upright', ratio: 5.5 / 8.5 },
  custom: { label: 'Custom size…', ratio: 1 },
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
 * A spread of a storybook, until its author says otherwise: two facing
 * pages on white, no margin and no frame border, so a picture can run to
 * the edges, and across the fold.
 */
/**
 * A cover: one upright page, white, edge to edge, with a frame for its
 * picture and the title set on it. The same page for every form.
 */
export const COVER_DESIGN: PageDesign = {
  ...DEFAULT_DESIGN, preset: 'grid', format: 'cover', paper: 'white', margin: 0, border: 0, gutter: 0, role: 'cover', texts: [],
};
/** The title, set across the top of a new cover, to dress as the work wants. */
export const coverTexts = (title: string): TextBox[] => [{
  id: 'cover-title', x: 8, y: 8, width: 84, text: title,
  style: { ...DEFAULT_TEXT_STYLE, size: 7, align: 'center', weight: 'bold', color: '#ffffff', effect: { stroke: null, shadow: true } },
}];
export const isCover = (design?: Partial<PageDesign> | null): boolean => design?.role === 'cover';

export const BOOK_DESIGN: PageDesign = {
  ...DEFAULT_DESIGN, preset: 'spread-full', format: 'spread', paper: 'white', margin: 0, border: 0, gutter: 0, texts: [],
};

/**
 * Faces to choose from without knowing a name: the reader's own serif, a
 * plain sans, and a handful of Google Fonts a picture book might want. Any
 * other Google Font can be typed by name.
 */
export const FONT_CHOICES: Array<{ family: string; note: string; google?: boolean }> = [
  { family: 'Charter', note: 'The reading face' },
  { family: 'Georgia', note: 'A classic serif' },
  { family: 'Helvetica Neue', note: 'A plain sans' },
  { family: 'Fredoka', note: 'Round and friendly', google: true },
  { family: 'Baloo 2', note: 'Bouncy and bold', google: true },
  { family: 'Patrick Hand', note: 'Handwritten', google: true },
  { family: 'Caveat', note: 'A quick pen', google: true },
  { family: 'Amatic SC', note: 'Tall and playful', google: true },
  { family: 'Lobster', note: 'A swash script', google: true },
  { family: 'Bangers', note: 'Comic shout', google: true },
  { family: 'Cinzel Decorative', note: 'Storybook capitals', google: true },
  { family: 'Alegreya', note: 'A warm book face', google: true },
];
/** Faces the system has; anything else is asked of Google Fonts. */
export const SYSTEM_FONTS = new Set(['Charter', 'Georgia', 'Helvetica Neue', 'Times New Roman', 'Arial', 'Palatino', 'Verdana', 'Courier New', 'Newsreader']);

export const DEFAULT_TEXT_STYLE: TextStyle = {
  font: 'Charter', size: 2.6, color: '#24221f', align: 'left', weight: 'normal', italic: false, lineHeight: 1.35,
  dropCap: { on: false, scale: 3, color: '', font: '' },
  box: { fill: null, opacity: 1, radius: 0, padding: 2, border: null, shadow: false },
  effect: { stroke: null, shadow: false },
};

let textBoxes = 0;
/** A new box of words, on the right-hand page unless asked for the left, with some words to replace. */
/**
 * Where a box of words starts out: on the left or right page of a spread,
 * across the top or bottom of a single page, or down the page on its own.
 */
export type WordsPlace = 'left' | 'right' | 'top' | 'bottom' | 'page';
export const WORDS_PLACES: Record<WordsPlace, Pick<TextBox, 'x' | 'y' | 'width'>> = {
  left: { x: 8, y: 12, width: 36 }, right: { x: 56, y: 12, width: 36 },
  top: { x: 8, y: 6, width: 84 }, bottom: { x: 8, y: 66, width: 84 }, page: { x: 10, y: 12, width: 80 },
};
export const newTextBox = (place: WordsPlace = 'right', text = 'Once upon a time…'): TextBox => ({
  id: `text-${Date.now().toString(36)}-${(textBoxes += 1)}`,
  ...WORDS_PLACES[place], text, style: { ...DEFAULT_TEXT_STYLE },
});

/**
 * A page or spread made for words that already exist: the picture takes its
 * place and the words theirs, as a box the studio can then dress and move. A
 * single page puts the picture over the words; a spread puts the picture on
 * the left page and the words on the right.
 */
export const wordsLayout = (text: string, as: 'page' | 'spread' = 'page'): PageDesign => (as === 'spread'
  ? { ...BOOK_DESIGN, preset: 'spread-left', frames: {}, texts: [newTextBox('right', text)] }
  : { ...BOOK_DESIGN, format: 'page', preset: 'page-top', frames: {}, texts: [newTextBox('bottom', text)] });

/** The first few words of a passage, enough to know it in a list. */
export const excerpt = (text: string, length = 40): string => {
  const plain = text.replace(/\*\*|\*|_/g, '').replace(/\s+/g, ' ').trim();
  if (plain.length <= length) return plain;
  const cut = plain.slice(0, length);
  const space = cut.lastIndexOf(' ');
  return `${(space > length / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

const quoted = (family: string) => (/[^a-zA-Z0-9-]/.test(family) ? `"${family}"` : family);
const withFallback = (family?: string) => (family ? `${quoted(family)}, ` : '') + 'Charter, Georgia, serif';

/**
 * The style a text box is drawn with, as inline CSS and the variables the
 * stylesheet reads for the parts inline styles cannot reach: the first
 * letter, and the letters' outline and shadow.
 */
export function textBoxStyle(box: TextBox): Record<string, string | number> {
  const s = { ...DEFAULT_TEXT_STYLE, ...box.style };
  const cap = { ...DEFAULT_TEXT_STYLE.dropCap, ...s.dropCap };
  const frame = { ...DEFAULT_TEXT_STYLE.box, ...s.box };
  const effect = { ...DEFAULT_TEXT_STYLE.effect, ...s.effect };
  const out: Record<string, string | number> = {
    left: `${box.x}%`, top: `${box.y}%`, width: `${box.width}%`,
    fontFamily: withFallback(s.font),
    fontSize: `${s.size}cqw`,
    color: s.color ?? '#24221f',
    textAlign: s.align ?? 'left',
    fontWeight: s.weight ?? 'normal',
    fontStyle: s.italic ? 'italic' : 'normal',
    lineHeight: s.lineHeight ?? 1.35,
    padding: `${frame.padding ?? 0}cqw`,
    borderRadius: `${frame.radius ?? 0}cqw`,
    backgroundColor: frame.fill ? frame.fill : 'transparent',
    backgroundImage: frame.image ? `url("${mediaUrl(frame.image)}")` : 'none',
    backgroundSize: 'cover', backgroundPosition: 'center',
    opacity: frame.opacity ?? 1,
    border: frame.border ? `${frame.border.width}px solid ${frame.border.color}` : 'none',
    boxShadow: frame.shadow ? '0.3cqw 0.4cqw 0.8cqw rgba(0, 0, 0, 0.35)' : 'none',
    '--cap-scale': cap.on ? `${cap.scale ?? 3}em` : '1em',
    '--cap-color': cap.on && cap.color ? cap.color : 'inherit',
    '--cap-font': cap.on && cap.font ? withFallback(cap.font) : 'inherit',
    '--letter-stroke': effect.stroke ? `${effect.stroke.width}px ${effect.stroke.color}` : '0 transparent',
    '--letter-shadow': effect.shadow ? '0.08em 0.1em 0.12em rgba(0, 0, 0, 0.45)' : 'none',
  };
  if (box.height !== undefined) out.height = `${box.height}%`;
  return out;
}

/** The faces a page's boxes ask for, each once, for loading. */
export const fontsOf = (texts: TextBox[] = []): string[] => [...new Set(texts.flatMap((t) => [t.style.font, t.style.dropCap?.font]).filter((f): f is string => Boolean(f)))];
/**
 * How wide a page is for its height: its format's ratio, or the picture's
 * own when the format is the picture's shape and the picture's size is
 * known. A picture whose size was never recorded falls back to a comic page.
 */
/** The formats whose size is theirs to set: a custom page, and a spread or single page sized to its picture. */
const SIZED: ReadonlyArray<PageDesign['format']> = ['custom', 'spread', 'page'];
export const pageRatio = (design: Pick<PageDesign, 'format' | 'size'>, art?: { width?: number | null; height?: number | null } | null): number => (
  design.format === 'picture' && art?.width && art?.height ? art.width / art.height
    : SIZED.includes(design.format) && design.size?.width && design.size?.height ? design.size.width / design.size.height
      : PAGE_FORMATS[design.format].ratio
);

/**
 * Where a page's backdrop goes: the whole page, or, on a spread, the page
 * the words are on, which is the page the picture is not on. A spread
 * with words on the right takes its backdrop on the right; with no words
 * yet, the side the first picture frame leaves free; failing both, the
 * whole spread.
 */
export type BackdropSide = 'left' | 'right' | 'both';
export function backdropSide(design: Pick<PageDesign, 'format' | 'texts'>, frames: Record<string, PanelFrame>): BackdropSide {
  if (design.format !== 'spread') return 'both';
  const texts = design.texts ?? [];
  if (texts.length) {
    const centers = texts.map((t) => t.x + t.width / 2);
    const left = centers.filter((c) => c < 50).length;
    const right = centers.length - left;
    return left && right ? 'both' : left ? 'left' : 'right';
  }
  const picture = Object.values(frames).find((f) => !f.background && f.width <= 55);
  if (picture) return picture.x + picture.width / 2 < 50 ? 'right' : 'left';
  return 'both';
}
export const backdropFrame = (side: BackdropSide): PanelFrame => ({
  x: side === 'right' ? 50 : 0, y: 0, width: side === 'both' ? 100 : 50, height: 100, imageX: 50, imageY: 50, fit: 'cover', background: true,
});

/** A spread's or single page's width on paper, in inches; the height is what varies. */
export const PAGE_WIDTHS: Partial<Record<PageDesign['format'], number>> = { spread: 11, page: 5.5 };

/**
 * The page shaped by its picture rather than the picture by the page: the
 * picture runs this wide across the page, from this side, and the page's
 * height becomes the picture's at that width, so the picture runs from
 * the top edge to the bottom with nothing bare above or below it. A
 * spread keeps its two pages; the picture may cross the fold or not.
 */
export function pageToPicture(
  design: PageDesign, frameId: string, art: { width?: number | null; height?: number | null },
  { width, side }: { width: number; side: 'left' | 'right' | 'center' },
): Partial<PageDesign> | null {
  const across = PAGE_WIDTHS[design.format];
  if (!across || !art.width || !art.height) return null;
  const share = clamp(width, 10, 100);
  const height = (across * share / 100) / (art.width / art.height);
  const x = side === 'left' ? 0 : side === 'right' ? 100 - share : (100 - share) / 2;
  return {
    size: { width: across, height: Math.round(height * 100) / 100 },
    frames: { ...design.frames, [frameId]: { x, y: 0, width: share, height: 100, fit: 'cover', imageScale: IMAGE_SCALE.default, imageX: 50, imageY: 50 } },
  };
}

/**
 * The frame sized to its picture's own proportions: the width kept and the
 * height set to match, or, where that would run off the page, the height
 * kept and the width set. Frame shares are of a page that is not square, so
 * the page's ratio is part of the sum.
 */
export function frameForPicture(frame: PanelFrame, pageRatioValue: number, art: { width?: number | null; height?: number | null }): PanelFrame {
  if (!art.width || !art.height) return frame;
  const r = art.width / art.height;
  let width = frame.width;
  let height = width * pageRatioValue / r;
  if (frame.y + height > 100) {
    height = 100 - frame.y;
    width = height * r / pageRatioValue;
  }
  return { ...frame, width: clamp(width, 2, 100 - frame.x), height: clamp(height, 2, 100 - frame.y) };
}
/**
 * How a storybook spread lays out its pictures: across both pages, one to a
 * page, a picture on one page with the words on the other, or several
 * small ones. A frame can be dragged and sized afterwards; the layout is
 * where it starts.
 */
export type SpreadPreset = 'spread-full' | 'spread-pages' | 'spread-left' | 'spread-right' | 'spread-quads' | 'spread-trio';
export const SPREAD_LAYOUTS: ReadonlyArray<{ id: SpreadPreset; name: string; detail: string; count: number; words?: 'left' | 'right' }> = [
  { id: 'spread-full', name: 'Across the spread', detail: 'One picture over both pages, edge to edge', count: 1 },
  { id: 'spread-pages', name: 'One each page', detail: 'A picture on the left page and one on the right', count: 2 },
  { id: 'spread-left', name: 'Picture left, words right', detail: 'The picture fills the left page; the words sit on the right', count: 1, words: 'right' },
  { id: 'spread-right', name: 'Words left, picture right', detail: 'The words sit on the left page; the picture fills the right', count: 1, words: 'left' },
  { id: 'spread-quads', name: 'Small pictures', detail: 'Two small pictures on each page, with room around them', count: 4 },
  { id: 'spread-trio', name: 'One big, two small', detail: 'A picture over the left page, two smaller ones on the right', count: 3 },
];
export const isSpreadPreset = (preset: string): preset is SpreadPreset => preset.startsWith('spread-');

/**
 * A storybook's single page, one side of a spread: two of them face each
 * other when the book is printed or read, so fourteen pages make seven
 * spreads without any page having to be drawn across the fold.
 */
export type PagePreset = 'page-full' | 'page-top' | 'page-bottom' | 'page-picture' | 'page-words';
export const PAGE_LAYOUTS: ReadonlyArray<{ id: PagePreset; name: string; detail: string; count: number; words?: WordsPlace }> = [
  { id: 'page-full', name: 'Words over the picture', detail: 'The picture fills the page; the words sit over its foot', count: 1, words: 'bottom' },
  { id: 'page-top', name: 'Picture above, words below', detail: 'The picture takes the top of the page and the words the rest', count: 1, words: 'bottom' },
  { id: 'page-bottom', name: 'Words above, picture below', detail: 'The words open the page and the picture fills the rest', count: 1, words: 'top' },
  { id: 'page-picture', name: 'Picture only', detail: 'The picture fills the page and nothing is written on it', count: 1 },
  { id: 'page-words', name: 'Words only', detail: 'A page of words with no picture', count: 0, words: 'page' },
];
export const isPagePreset = (preset: string): preset is PagePreset => preset.startsWith('page-');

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
  // Filling the frame is what the stylesheet does; only fitting whole is said.
  const fit = frame.fit === 'contain' ? { objectFit: 'contain' as const } : {};
  return scale === IMAGE_SCALE.default
    ? { ...fit, objectPosition: at }
    // Scaled about the same point it is positioned by, so enlarging the art
    // pushes into the part of it the author chose rather than into the middle.
    : { ...fit, objectPosition: at, transform: `scale(${scale / 100})`, transformOrigin: at };
}

/** Every panel receives a slot, including counts beyond a preset's illustration. */
export function layoutFrames(count: number, preset: PageDesign['preset']): PanelFrame[] {
  if (count === 0) return [];
  const frame = (x: number, y: number, width: number, height: number): PanelFrame =>
    ({ x, y, width, height, imageX: 50, imageY: 50 });
  const grid = (n: number, y: number, height: number, columns: number) => {
    columns = Math.max(columns, Math.ceil(n / Math.floor(height / 2)));
    const rows = Math.ceil(n / columns);
    return Array.from({ length: n }, (_, i) => {
      const row = Math.floor(i / columns);
      const inRow = Math.min(columns, n - row * columns);
      return frame((i % columns) * 100 / inRow, y + row * height / rows, 100 / inRow, height / rows);
    });
  };
  if (isPagePreset(preset)) {
    const set: PanelFrame[] = preset === 'page-words' ? []
      : preset === 'page-top' ? [frame(0, 0, 100, 62)]
        : preset === 'page-bottom' ? [frame(0, 38, 100, 62)]
          : [frame(0, 0, 100, 100)];
    // More pictures than the layout has places for take small places at the foot.
    return [...set, ...grid(Math.max(0, count - set.length), 64, 30, 2)].slice(0, count);
  }
  if (isSpreadPreset(preset)) {
    const set: PanelFrame[] = preset === 'spread-full' ? [frame(0, 0, 100, 100)]
      : preset === 'spread-pages' ? [frame(0, 0, 50, 100), frame(50, 0, 50, 100)]
        : preset === 'spread-left' ? [frame(0, 0, 50, 100)]
          : preset === 'spread-right' ? [frame(50, 0, 50, 100)]
            : preset === 'spread-quads' ? [frame(5, 6, 40, 42), frame(5, 52, 40, 42), frame(55, 6, 40, 42), frame(55, 52, 40, 42)]
              : [frame(0, 0, 50, 100), frame(56, 6, 38, 42), frame(56, 52, 38, 42)];
    // More pictures than the layout has places for take small places on the right page.
    return [...set, ...grid(Math.max(0, count - set.length), 60, 36, 2).map((f) => ({ ...f, x: 50 + f.x / 2, width: f.width / 2 }))].slice(0, count);
  }
  if (count === 1) return [frame(0, 0, 100, 100)];
  if (preset === 'cinematic') return grid(count, 0, 100, 1);
  if (preset === 'hero') return [frame(0, 0, 100, 44), ...grid(count - 1, 44, 56, 2)];
  if (preset === 'focus') return [...grid(count - 1, 0, 56, 2), frame(0, 56, 100, 44)];
  return grid(count, 0, 100, count <= 3 ? 1 : count > 8 ? 3 : 2);
}

export function designFor(value?: Partial<PageDesign>, { plated = false, book = false } = {}): PageDesign {
  return { ...(book ? BOOK_DESIGN : plated ? PLATE_DESIGN : DEFAULT_DESIGN), ...value, frames: value?.frames ?? {} };
}
export function framesFor(panels: WorkPanel[], design: PageDesign): Record<string, PanelFrame> {
  const slots = layoutFrames(panels.length, design.preset);
  // Adding a panel to a custom composition needs new room, so reflow the whole
  // page until the author saves its new geometry. No panel is hidden or omitted.
  const custom = panels.every((p) => design.frames[p.id]);
  return Object.fromEntries(panels.map((p, i) => [p.id, custom ? design.frames[p.id] : slots[i]]));
}
