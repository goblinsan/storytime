import { describe, expect, it } from 'vitest';
import type { WorkPage } from '../api';
import { PRINT_DEFAULTS, printBlocks, printOptionsFrom, printOptionsQuery } from '../printLayout';
import { toParagraphs } from '../readerText';

const page = (id: string, afterParagraph: number | null): WorkPage => ({
  id, pageNumber: 1, note: '', afterParagraph, panels: [],
});
const kinds = (blocks: ReturnType<typeof printBlocks>) => blocks.map((b) => (
  b.kind === 'plate' ? `plate:${b.page.id}` : b.items.map((i) => (i.kind === 'plate' ? `[${i.page.id}]` : `¶${i.paragraph.index}`)).join(' ')
));

describe('printBlocks', () => {
  const paragraphs = toParagraphs('one\n\ntwo\n\nthree');

  it('a plate given the page breaks the columns where it is placed', () => {
    const blocks = printBlocks(paragraphs, [page('a', 0), page('b', 2)], 'page');
    expect(kinds(blocks)).toEqual(['plate:a', '¶0 ¶1', 'plate:b', '¶2']);
  });

  it('a plate set into a column runs in the flow', () => {
    const blocks = printBlocks(paragraphs, [page('a', 0), page('b', 2)], 'column');
    expect(kinds(blocks)).toEqual(['[a] ¶0 ¶1 [b] ¶2']);
  });

  it('an unplaced plate, or one placed past the end, comes last', () => {
    expect(kinds(printBlocks(paragraphs, [page('x', null), page('y', 9)], 'page')))
      .toEqual(['¶0 ¶1 ¶2', 'plate:x', 'plate:y']);
    expect(kinds(printBlocks(paragraphs, [page('x', null)], 'column'))).toEqual(['¶0 ¶1 ¶2 [x]']);
  });

  it('a chapter with no plates is one run of columns, and an empty one is nothing', () => {
    expect(kinds(printBlocks(paragraphs, [], 'page'))).toEqual(['¶0 ¶1 ¶2']);
    expect(printBlocks([], [], 'page')).toEqual([]);
  });
});

describe('print options', () => {
  it('reads what the query names and falls back per key', () => {
    expect(printOptionsFrom('?paper=portrait&columns=1&size=14&plates=column&scope=story')).toEqual({
      scope: 'story', paper: 'portrait', columns: 1, plates: 'column', size: 14,
    });
    expect(printOptionsFrom('?paper=a3&columns=3&size=9')).toEqual(PRINT_DEFAULTS);
    expect(printOptionsFrom('')).toEqual(PRINT_DEFAULTS);
  });

  it('survives a round trip through the query string', () => {
    const options = { ...PRINT_DEFAULTS, columns: 1 as const, size: 14 };
    expect(printOptionsFrom(`?${printOptionsQuery(options)}`)).toEqual(options);
  });
});
