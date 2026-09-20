import type { WorkPage } from './api';
import type { Paragraph } from './readerText';

/**
 * How a chapter goes onto paper.
 *
 * Letter paper either way up; one column or two; where the pictures go; the
 * type size in points, which is what a printer understands; and whether the
 * sheets are printed flat or folded into a booklet.
 */
export type PrintPaper = 'portrait' | 'landscape';
/**
 * Where a picture goes, for every picture that has no choice of its own:
 * a page to itself; set into a column at the column's width; or with its
 * text, which is the column for a tall picture and the width of the page,
 * between the columns, for a wide one.
 */
export type PrintPlates = 'page' | 'column' | 'text';
/** What one picture does on paper, once its shape is known. */
export type PlateMode = 'page' | 'column' | 'span';
export type PrintScope = 'chapter' | 'story';
export type PrintLayout = 'sheets' | 'booklet';
export interface PrintOptions {
  scope: PrintScope;
  paper: PrintPaper;
  columns: 1 | 2;
  plates: PrintPlates;
  size: number;
  layout: PrintLayout;
}

export const PRINT_SIZES = [11, 12, 14] as const;
export const PRINT_DEFAULTS: PrintOptions = {
  scope: 'chapter', paper: 'landscape', columns: 2, plates: 'text', size: 12, layout: 'sheets',
};

const oneOf = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T => (
  allowed.includes(value as T) ? value as T : fallback
);

/** The options named in a query string; anything missing or odd is the fallback. */
export function printOptionsFrom(search: string, fallback: PrintOptions = PRINT_DEFAULTS): PrintOptions {
  const q = new URLSearchParams(search);
  const columns = Number(q.get('columns'));
  const size = Number(q.get('size'));
  return {
    scope: oneOf(q.get('scope'), ['chapter', 'story'], fallback.scope),
    paper: oneOf(q.get('paper'), ['portrait', 'landscape'], fallback.paper),
    columns: columns === 1 || columns === 2 ? columns : fallback.columns,
    plates: oneOf(q.get('plates'), ['page', 'column', 'text'], fallback.plates),
    size: (PRINT_SIZES as readonly number[]).includes(size) ? size : fallback.size,
    layout: oneOf(q.get('layout'), ['sheets', 'booklet'], fallback.layout),
  };
}

export function printOptionsQuery(options: PrintOptions): string {
  return new URLSearchParams({
    scope: options.scope, paper: options.paper, columns: String(options.columns),
    plates: options.plates, size: String(options.size), layout: options.layout,
  }).toString();
}

/** A picture wider than this, set with its text, spans the page rather than a column. */
export const WIDE = 1.25;

/**
 * What one picture does on paper: its own choice, made in the print preview
 * and kept with it, or the print's choice for all of them. "With the text"
 * needs the picture's shape to decide: a wide one spans the page, a tall one
 * takes a column.
 */
export function plateModeFor(
  page: Pick<WorkPage, 'design'>, ratio: number, plates: PrintPlates,
): PlateMode {
  const own = (page.design as { print?: PrintPlates } | undefined)?.print;
  const mode = own ?? plates;
  if (mode === 'text') return ratio > WIDE ? 'span' : 'column';
  return mode;
}

export type PrintItem =
  | { kind: 'paragraph'; paragraph: Paragraph }
  | { kind: 'plate'; page: WorkPage; span: boolean };
export type PrintBlock =
  | { kind: 'columns'; items: PrintItem[] }
  | { kind: 'plate'; page: WorkPage };

/**
 * The chapter as blocks to set on paper, in reading order.
 *
 * Prose runs in columns. A plate given its own page interrupts the columns:
 * it is a block on its own, and the columns start again after it. A plate
 * set with its text is an item in the flow, at the column's width or, when
 * it spans, the page's. A plate that is not placed, or is placed past the
 * end, comes last, as it does on screen: read at the end rather than left
 * out.
 */
export function printBlocks(
  paragraphs: Paragraph[], pages: WorkPage[], modeOf: (page: WorkPage) => PlateMode,
): PrintBlock[] {
  const blocks: PrintBlock[] = [];
  let items: PrintItem[] = [];
  const flush = () => { if (items.length) blocks.push({ kind: 'columns', items }); items = []; };
  const place = (page: WorkPage) => {
    const mode = modeOf(page);
    if (mode === 'page') { flush(); blocks.push({ kind: 'plate', page }); } else items.push({ kind: 'plate', page, span: mode === 'span' });
  };
  const after = (count: number) => pages.filter((p) => p.afterParagraph === count).forEach(place);

  after(0);
  for (const paragraph of paragraphs) {
    items.push({ kind: 'paragraph', paragraph });
    after(paragraph.index + 1);
  }
  pages.filter((p) => p.afterParagraph == null || p.afterParagraph > paragraphs.length).forEach(place);
  flush();
  return blocks;
}
