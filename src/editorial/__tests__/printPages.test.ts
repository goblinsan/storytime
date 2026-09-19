import { describe, expect, it } from 'vitest';
import type { WorkPage } from '../api';
import { printBlocks } from '../printLayout';
import { itemKey, paginate, titleKey } from '../printPages';
import { toParagraphs } from '../readerText';

const page = (id: string, afterParagraph: number | null): WorkPage => ({ id, pageNumber: 1, note: '', afterParagraph, panels: [] });
const shape = (sheets: ReturnType<typeof paginate>) => sheets.map((s) => (
  s.kind === 'title' ? 'title'
    : s.kind === 'plate' ? `plate:${s.page.id}${s.withTitle ? '+title' : ''}`
      : `${s.withTitle ? 'title ' : ''}${s.columns.map((c) => c.map((i) => (i.kind === 'plate' ? `[${i.page.id}]` : `¶${i.paragraph.index}`)).join(' ')).join(' | ')}`
));

describe('paginate', () => {
  const six = toParagraphs(['a', 'b', 'c', 'd', 'e', 'f'].join('\n\n'));
  const chapter = (blocks: ReturnType<typeof printBlocks>) => [{ id: 'ch', blocks }];
  // Every paragraph 10 tall, the title 15.
  const heights = (key: string) => (key === titleKey('ch') ? 15 : 10);

  it('fills a column with whole paragraphs, then the next column, then the next sheet', () => {
    const sheets = paginate(chapter(printBlocks(six, [], 'page')), heights, { columns: 2, innerHeight: 35, titlePage: false });
    // The first sheet has the title, so its columns hold two each; the next holds three each.
    expect(shape(sheets)).toEqual(['title ¶0 ¶1 | ¶2 ¶3', '¶4 ¶5']);
  });

  it('gives a full-page plate its own sheet, and the opening one the title', () => {
    const sheets = paginate(chapter(printBlocks(six, [page('x', 0), page('y', 4)], 'page')), heights, { columns: 1, innerHeight: 30, titlePage: true });
    expect(shape(sheets)).toEqual(['title', 'plate:x+title', '¶0 ¶1 ¶2', '¶3', 'plate:y', '¶4 ¶5']);
  });

  it('sets a column plate in the flow at its measured height', () => {
    const tall = (key: string) => (key === itemKey('ch', { kind: 'plate', page: page('x', 2) }) ? 25 : heights(key));
    const sheets = paginate(chapter(printBlocks(six, [page('x', 2)], 'column')), tall, { columns: 1, innerHeight: 30, titlePage: false });
    expect(shape(sheets)).toEqual(['title ¶0', '¶1', '[x]', '¶2 ¶3 ¶4', '¶5']);
  });

  it('puts a paragraph taller than a column in anyway', () => {
    const sheets = paginate(chapter(printBlocks(six.slice(0, 2), [], 'page')), () => 100, { columns: 2, innerHeight: 30, titlePage: false });
    expect(shape(sheets)).toEqual(['title ¶0 | ¶1']);
  });

  it('a chapter with no prose is a sheet with its title', () => {
    expect(shape(paginate(chapter([]), heights, { columns: 2, innerHeight: 30, titlePage: false }))).toEqual(['title ']);
  });
});
