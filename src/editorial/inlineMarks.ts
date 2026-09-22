/**
 * The two marks prose is written with by hand: **bold** and *italic*, the
 * way Markdown writes them. Read as marks in the reader, on paper and in
 * the book; kept as typed in the prose itself, so editing sees them.
 *
 * Bold is asked for by two stars either side; italic by one, or by an
 * underscore either side. A lone star, or one with a space inside it
 * ("2 * 3"), is a star. Nothing else Markdown does is read.
 */
export interface Span { text: string; bold?: boolean; italic?: boolean }

const MARK = /(\*\*(?=\S)([^*]+?)(?<=\S)\*\*|\*(?=\S)([^*\n]+?)(?<=\S)\*|_(?=\S)([^_\n]+?)(?<=\S)_)/g;

export function spansOf(text: string): Span[] {
  const out: Span[] = [];
  let at = 0;
  for (const m of text.matchAll(MARK)) {
    const start = m.index ?? 0;
    if (start > at) out.push({ text: text.slice(at, start) });
    if (m[2] !== undefined) out.push({ text: m[2], bold: true });
    else out.push({ text: m[3] ?? m[4] ?? '', italic: true });
    at = start + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The words without their marks, for a count or a search. */
export const unmarked = (text: string): string => spansOf(text).map((s) => s.text).join('');
