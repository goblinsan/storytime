import { describe, expect, it } from 'vitest';
import type { WorkPage } from '../api';
import { printBlocks, type PlateMode } from '../printLayout';
import { itemKey, paginate, titleKey, type Sheet } from '../printPages';
import { toParagraphs } from '../readerText';

const page = (id: string, afterParagraph: number | null): WorkPage => ({ id, pageNumber: 1, note: '', afterParagraph, panels: [] });
const shape = (sheets: Sheet[]) => sheets.map((s) => (
  s.kind === 'title' ? 'title'
    : s.kind === 'cover' ? `cover:${s.page.id}`
    : s.kind === 'plate' ? `plate:${s.page.id}${s.withTitle ? '+title' : ''}`
      : `${s.withTitle ? 'title ' : ''}${s.bands.map((b) => (b.kind === 'span'
        ? `[[${(b.item as { page: WorkPage }).page.id}]]`
        : b.columns.map((c) => c.map((i) => (i.kind === 'plate' ? `[${i.page.id}]` : `¶${i.paragraph.index}`)).join(' ')).join(' | '))).join(' / ')}`
));
const modes = (of: Record<string, PlateMode>) => (p: WorkPage) => of[p.id] ?? 'column';

describe('paginate', () => {
  const six = toParagraphs(['a', 'b', 'c', 'd', 'e', 'f'].join('\n\n'));
  const chapter = (blocks: ReturnType<typeof printBlocks>) => [{ id: 'ch', blocks }];
  // Every paragraph 10 tall, the title 15, a spanning picture 20.
  const heights = (key: string) => (key === titleKey('ch') ? 15 : key.endsWith(':span') ? 20 : 10);

  it('fills a column with whole paragraphs, then the next column, then the next sheet', () => {
    const sheets = paginate(chapter(printBlocks(six, [], modes({}))), heights, { columns: 2, innerHeight: 35, titlePage: false });
    // The first sheet has the title, so its columns hold two each; the last run is balanced.
    expect(shape(sheets)).toEqual(['title ¶0 ¶1 | ¶2 ¶3', '¶4 | ¶5']);
  });

  it('gives a full-page plate its own sheet, and the opening one the title', () => {
    const sheets = paginate(chapter(printBlocks(six, [page('x', 0), page('y', 4)], modes({ x: 'page', y: 'page' }))), heights, { columns: 1, innerHeight: 30, titlePage: true });
    expect(shape(sheets)).toEqual(['title', 'plate:x+title', '¶0 ¶1 ¶2', '¶3', 'plate:y', '¶4 ¶5']);
  });

  it('sets a column plate in the flow at its measured height', () => {
    const tall = (key: string) => (key === itemKey('ch', { kind: 'plate', page: page('x', 2), span: false }) ? 25 : heights(key));
    const sheets = paginate(chapter(printBlocks(six, [page('x', 2)], modes({}))), tall, { columns: 1, innerHeight: 30, titlePage: false });
    expect(shape(sheets)).toEqual(['title ¶0', '¶1', '[x]', '¶2 ¶3 ¶4', '¶5']);
  });

  it('a spanning picture sits between balanced columns of the text around it', () => {
    // Room 55 under the title: the two paragraphs before the picture balance
    // one per column (10), the picture spans (20), and the rest fills the
    // room left (25), two per column.
    const sheets = paginate(chapter(printBlocks(six, [page('w', 2)], modes({ w: 'span' }))), heights, { columns: 2, innerHeight: 70, titlePage: false });
    expect(shape(sheets)).toEqual(['title ¶0 | ¶1 / [[w]] / ¶2 ¶3 | ¶4 ¶5']);
    // With less room the text after the picture runs on to the next sheet.
    const tight = paginate(chapter(printBlocks(six, [page('w', 2)], modes({ w: 'span' }))), heights, { columns: 2, innerHeight: 60, titlePage: false });
    expect(shape(tight)).toEqual(['title ¶0 | ¶1 / [[w]] / ¶2 | ¶3', '¶4 | ¶5']);
  });

  it('a spanning picture that does not fit what is left waits for the next sheet', () => {
    const sheets = paginate(chapter(printBlocks(six, [page('w', 4)], modes({ w: 'span' }))), heights, { columns: 2, innerHeight: 35, titlePage: false });
    // Sheet one: four paragraphs fill the room under the title; the picture
    // (20) will not fit in what is left, so it opens the next sheet.
    expect(shape(sheets)).toEqual(['title ¶0 ¶1 | ¶2 ¶3', '[[w]] / ¶4 | ¶5']);
  });

  it('puts a paragraph taller than a column in anyway', () => {
    const sheets = paginate(chapter(printBlocks(six.slice(0, 2), [], modes({}))), () => 100, { columns: 2, innerHeight: 30, titlePage: false });
    expect(shape(sheets)).toEqual(['title ¶0 | ¶1']);
  });

  it('a cover opens the print, before the title page', () => {
    const sheets = paginate(chapter(printBlocks(six.slice(0, 1), [], modes({}))), heights, { columns: 1, innerHeight: 30, titlePage: true, cover: page('c', null) });
    expect(shape(sheets)).toEqual(['cover:c', 'title', 'title ¶0']);
  });

  it('a chapter with no prose is a sheet with its title', () => {
    expect(shape(paginate(chapter([]), heights, { columns: 2, innerHeight: 30, titlePage: false }))).toEqual(['title ']);
  });
});
