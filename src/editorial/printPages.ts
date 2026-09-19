import type { WorkPage } from './api';
import type { PrintBlock, PrintItem } from './printLayout';

/**
 * The chapters set onto sheets of paper, the way the printer will set them.
 *
 * The preview used to show the page's width and let the printer decide
 * where the pages broke, so what was on the screen was not what came out.
 * Now every paragraph and plate is measured at its printed width, and the
 * sheets are filled here: a column holds as many whole paragraphs as fit,
 * the next column takes up where it left off, and the next sheet after
 * that. What prints is these sheets, so the preview is the print.
 */
export type Sheet =
  | { kind: 'title' }
  | { kind: 'plate'; chapter: string; page: WorkPage; withTitle: boolean }
  | { kind: 'columns'; chapter: string; withTitle: boolean; columns: PrintItem[][] };

export interface ChapterToSet { id: string; blocks: PrintBlock[] }

export const itemKey = (chapter: string, item: PrintItem) => (
  item.kind === 'plate' ? `${chapter}:plate:${item.page.id}` : `${chapter}:p${item.paragraph.index}`
);
export const titleKey = (chapter: string) => `${chapter}:title`;

export function paginate(chapters: ChapterToSet[], heightOf: (key: string) => number, {
  columns, innerHeight, titlePage,
}: { columns: number; innerHeight: number; titlePage: boolean }): Sheet[] {
  const sheets: Sheet[] = [];
  if (titlePage) sheets.push({ kind: 'title' });
  for (const chapter of chapters) {
    // The title goes on the chapter's first sheet, whatever that sheet holds.
    let withTitle = true;
    const titleHeight = heightOf(titleKey(chapter.id));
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
        const set: PrintItem[][] = [];
        for (let c = 0; c < columns && i < items.length; c += 1) {
          const column: PrintItem[] = [];
          let used = 0;
          while (i < items.length) {
            const height = heightOf(itemKey(chapter.id, items[i]));
            // A paragraph taller than a column goes in anyway, rather than never.
            if (used + height > room && column.length) break;
            column.push(items[i]);
            used += height;
            i += 1;
          }
          set.push(column);
        }
        sheets.push({ kind: 'columns', chapter: chapter.id, withTitle, columns: set });
        withTitle = false;
      }
    }
    // A chapter with nothing in it still has its title.
    if (withTitle) sheets.push({ kind: 'columns', chapter: chapter.id, withTitle: true, columns: [] });
  }
  return sheets;
}
