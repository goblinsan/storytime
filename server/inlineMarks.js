/**
 * The same two marks the client reads (src/editorial/inlineMarks.ts), for
 * prose set into XHTML on the server: **bold** and *italic* or _italic_.
 * A test holds the two to the same answers.
 */
const MARK = /(\*\*(?=\S)([^*]+?)(?<=\S)\*\*|\*(?=\S)([^*\n]+?)(?<=\S)\*|_(?=\S)([^_\n]+?)(?<=\S)_)/g;

export function spansOf(text) {
  const out = [];
  let at = 0;
  for (const m of String(text).matchAll(MARK)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    if (m[2] !== undefined) out.push({ text: m[2], bold: true });
    else out.push({ text: m[3] ?? m[4] ?? '', italic: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The prose as XHTML, escaped, with its marks as strong and em. */
export const markedXhtml = (text, escape) => spansOf(text).map((s) => (
  s.bold ? `<strong>${escape(s.text)}</strong>` : s.italic ? `<em>${escape(s.text)}</em>` : escape(s.text)
)).join('');
