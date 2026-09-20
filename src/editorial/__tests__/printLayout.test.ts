import { describe, expect, it } from 'vitest';
import type { WorkPage } from '../api';
import { plateModeFor, PRINT_DEFAULTS, printBlocks, printOptionsFrom, printOptionsQuery } from '../printLayout';
import { toParagraphs } from '../readerText';

const page = (id: string, afterParagraph: number | null): WorkPage => ({
  id, pageNumber: 1, note: '', afterParagraph, panels: [],
});
const kinds = (blocks: ReturnType<typeof printBlocks>) => blocks.map((b) => (
  b.kind === 'plate' ? `plate:${b.page.id}` : b.items.map((i) => (i.kind === 'plate' ? (i.span ? `[[${i.page.id}]]` : `[${i.page.id}]`) : `¶${i.paragraph.index}`)).join(' ')
));
const all = (mode: 'page' | 'column' | 'span') => () => mode;

describe('printBlocks', () => {
  const paragraphs = toParagraphs('one\n\ntwo\n\nthree');

  it('a plate given the page breaks the columns where it is placed', () => {
    const blocks = printBlocks(paragraphs, [page('a', 0), page('b', 2)], all('page'));
    expect(kinds(blocks)).toEqual(['plate:a', '¶0 ¶1', 'plate:b', '¶2']);
  });

  it('a plate set into a column runs in the flow', () => {
    const blocks = printBlocks(paragraphs, [page('a', 0), page('b', 2)], all('column'));
    expect(kinds(blocks)).toEqual(['[a] ¶0 ¶1 [b] ¶2']);
  });

  it('an unplaced plate, or one placed past the end, comes last', () => {
    expect(kinds(printBlocks(paragraphs, [page('x', null), page('y', 9)], all('page'))))
      .toEqual(['¶0 ¶1 ¶2', 'plate:x', 'plate:y']);
    expect(kinds(printBlocks(paragraphs, [page('x', null)], all('column')))).toEqual(['¶0 ¶1 ¶2 [x]']);
  });

  it('a plate set with its text spans the page when it is wide, and takes a column when it is tall', () => {
    expect(kinds(printBlocks(paragraphs, [page('a', 1)], (p) => plateModeFor(p, 16 / 9, 'text')))).toEqual(['¶0 [[a]] ¶1 ¶2']);
    expect(kinds(printBlocks(paragraphs, [page('a', 1)], (p) => plateModeFor(p, 2 / 3, 'text')))).toEqual(['¶0 [a] ¶1 ¶2']);
    // A picture's own choice, kept with it, wins over the print's.
    expect(plateModeFor({ design: { print: 'page' } as WorkPage['design'] }, 16 / 9, 'text')).toBe('page');
    expect(plateModeFor({ design: {} }, 16 / 9, 'column')).toBe('column');
  });

  it('a chapter with no plates is one run of columns, and an empty one is nothing', () => {
    expect(kinds(printBlocks(paragraphs, [], all('page')))).toEqual(['¶0 ¶1 ¶2']);
    expect(printBlocks([], [], all('page'))).toEqual([]);
  });
});

describe('print options', () => {
  it('reads what the query names and falls back per key', () => {
    expect(printOptionsFrom('?paper=portrait&columns=1&size=14&plates=column&scope=story&layout=booklet')).toEqual({
      scope: 'story', paper: 'portrait', columns: 1, plates: 'column', size: 14, layout: 'booklet',
    });
    expect(printOptionsFrom('?paper=a3&columns=3&size=9')).toEqual(PRINT_DEFAULTS);
    expect(printOptionsFrom('')).toEqual(PRINT_DEFAULTS);
  });

  it('survives a round trip through the query string', () => {
    const options = { ...PRINT_DEFAULTS, columns: 1 as const, size: 14 };
    expect(printOptionsFrom(`?${printOptionsQuery(options)}`)).toEqual(options);
  });
});
