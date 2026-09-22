import type { WorkPage } from './api';
import type { PrintBlock, PrintItem } from './printLayout';

/**
 * The chapters set onto sheets of paper, the way the printer will set them.
 *
 * Every paragraph and plate is measured at its printed width, and the sheets
 * are filled here. A sheet is a stack of bands: a run of columns, or a
 * picture spanning the page. A column holds as many whole paragraphs as fit,
 * the next column takes up where it left off, and the next sheet after
 * that. A run that ends before the foot of the sheet, because a spanning
 * picture or the chapter's end comes next, is balanced across its columns
 * rather than left with one full and one empty. What prints is these
 * sheets, so the preview is the print.
 */
export type Band =
  | { kind: 'columns'; columns: PrintItem[][] }
  | { kind: 'span'; item: PrintItem };

export type Sheet =
  | { kind: 'title' }
  | { kind: 'cover'; page: WorkPage }
  | { kind: 'plate'; chapter: string; page: WorkPage; withTitle: boolean }
  | { kind: 'columns'; chapter: string; withTitle: boolean; bands: Band[] };

export interface ChapterToSet { id: string; blocks: PrintBlock[] }

export const itemKey = (chapter: string, item: PrintItem) => (
  item.kind === 'plate' ? `${chapter}:plate:${item.page.id}${item.span ? ':span' : ''}` : `${chapter}:p${item.paragraph.index}`
);
export const titleKey = (chapter: string) => `${chapter}:title`;

/** Greedy: whole items into up to `columns` columns no taller than `height`. */
function pour(items: PrintItem[], heights: number[], columns: number, height: number): PrintItem[][] {
  const set: PrintItem[][] = [];
  let i = 0;
  for (let c = 0; c < columns && i < items.length; c += 1) {
    const column: PrintItem[] = [];
    let used = 0;
    while (i < items.length) {
      // An item taller than a column goes in anyway, rather than never.
      if (used + heights[i] > height && column.length) break;
      column.push(items[i]);
      used += heights[i];
      i += 1;
    }
    set.push(column);
  }
  return set;
}
const poured = (set: PrintItem[][]) => set.reduce((n, c) => n + c.length, 0);

/** The shortest columns that hold the whole run: found by halving between the tallest item and the total. */
function balanced(items: PrintItem[], heights: number[], columns: number): PrintItem[][] {
  const total = heights.reduce((a, b) => a + b, 0);
  let low = Math.max(...heights, 0);
  let high = total;
  let best = pour(items, heights, columns, high);
  for (let step = 0; step < 24 && high - low > 0.5; step += 1) {
    const mid = (low + high) / 2;
    const set = pour(items, heights, columns, mid);
    if (poured(set) === items.length) { best = set; high = mid; } else low = mid;
  }
  return best;
}

export function paginate(chapters: ChapterToSet[], heightOf: (key: string) => number, {
  columns, innerHeight, titlePage, cover = null,
}: { columns: number; innerHeight: number; titlePage: boolean; cover?: WorkPage | null }): Sheet[] {
  const sheets: Sheet[] = [];
  // The cover opens the print, before the title page.
  if (cover) sheets.push({ kind: 'cover', page: cover });
  if (titlePage) sheets.push({ kind: 'title' });
  for (const chapter of chapters) {
    // The title goes on the chapter's first sheet, whatever that sheet holds.
    let withTitle = true;
    const titleHeight = heightOf(titleKey(chapter.id));
    const height = (item: PrintItem) => heightOf(itemKey(chapter.id, item));
    for (const block of chapter.blocks) {
      if (block.kind === 'plate') {
        sheets.push({ kind: 'plate', chapter: chapter.id, page: block.page, withTitle });
        withTitle = false;
        continue;
      }
      const items = block.items;
      let i = 0;
      while (i < items.length) {
        const room = innerHeight - (withTitle ? titleHeight : 0);
        const bands: Band[] = [];
        let used = 0;
        while (i < items.length) {
          const item = items[i];
          if (item.kind === 'plate' && item.span) {
            const h = height(item);
            // A spanning picture that does not fit what is left waits for the next sheet.
            if (used > 0 && used + h > room) break;
            bands.push({ kind: 'span', item });
            used += h;
            i += 1;
            continue;
          }
          // The run of column items up to the next spanning picture, or the end.
          let j = i;
          while (j < items.length && !(items[j].kind === 'plate' && (items[j] as { span: boolean }).span)) j += 1;
          const run = items.slice(i, j);
          const runHeights = run.map(height);
          const left = room - used;
          let set = pour(run, runHeights, columns, left);
          const all = poured(set) === run.length;
          // The whole run fits with room to spare, so it is balanced across
          // the columns; whether the sheet then ends, or a picture follows.
          if (all) set = balanced(run, runHeights, columns);
          if (poured(set) === 0) break;
          bands.push({ kind: 'columns', columns: set });
          used += Math.max(...set.map((column) => column.reduce((n, it) => n + height(it), 0)));
          i += poured(set);
          if (!all) break;
        }
        if (!bands.length) {
          // Nothing fit on an empty sheet: a picture taller than the sheet goes in anyway.
          bands.push({ kind: 'span', item: items[i] });
          i += 1;
        }
        sheets.push({ kind: 'columns', chapter: chapter.id, withTitle, bands });
        withTitle = false;
      }
    }
    // A chapter with nothing in it still has its title.
    if (withTitle) sheets.push({ kind: 'columns', chapter: chapter.id, withTitle: true, bands: [] });
  }
  return sheets;
}
