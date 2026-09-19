import type { WorkPage } from './api';
import type { Paragraph } from './readerText';

/**
 * How a chapter goes onto paper.
 *
 * Letter paper either way up; one column or two; each plate given a page of
 * its own or set into a column at the column's width; and the type size in
 * points, which is what a printer understands.
 */
export type PrintPaper = 'portrait' | 'landscape';
export type PrintPlates = 'page' | 'column';
export type PrintScope = 'chapter' | 'story';
export interface PrintOptions {
  scope: PrintScope;
  paper: PrintPaper;
  columns: 1 | 2;
  plates: PrintPlates;
  size: number;
}

export const PRINT_SIZES = [11, 12, 14] as const;
export const PRINT_DEFAULTS: PrintOptions = {
  scope: 'chapter', paper: 'landscape', columns: 2, plates: 'page', size: 12,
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
    plates: oneOf(q.get('plates'), ['page', 'column'], fallback.plates),
    size: (PRINT_SIZES as readonly number[]).includes(size) ? size : fallback.size,
  };
}

export function printOptionsQuery(options: PrintOptions): string {
  return new URLSearchParams({
    scope: options.scope, paper: options.paper, columns: String(options.columns),
    plates: options.plates, size: String(options.size),
  }).toString();
}

export type PrintItem =
  | { kind: 'paragraph'; paragraph: Paragraph }
  | { kind: 'plate'; page: WorkPage };
export type PrintBlock =
  | { kind: 'columns'; items: PrintItem[] }
  | { kind: 'plate'; page: WorkPage };

/**
 * The chapter as blocks to set on paper, in reading order.
 *
 * Prose runs in columns. A plate given its own page interrupts the columns:
 * it is a block on its own, and the columns start again after it. A plate
 * set into a column is an item in the flow, and the columns run on around it.
 * A plate that is not placed, or is placed past the end, comes last, as it
 * does on screen: read at the end rather than left out.
 */
export function printBlocks(paragraphs: Paragraph[], pages: WorkPage[], plates: PrintPlates): PrintBlock[] {
  const blocks: PrintBlock[] = [];
  let items: PrintItem[] = [];
  const flush = () => { if (items.length) blocks.push({ kind: 'columns', items }); items = []; };
  const place = (page: WorkPage) => {
    if (plates === 'page') { flush(); blocks.push({ kind: 'plate', page }); } else items.push({ kind: 'plate', page });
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
