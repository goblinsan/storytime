import { inflateRawSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { zip } from './zip.js';
import { markedXhtml } from './inlineMarks.js';

/**
 * A story as an EPUB: one file to send, that opens in Apple Books, Kindle
 * (after its import), Kobo and every reader app, with the pictures where
 * they fall in the prose.
 *
 * EPUB 3, kept plain: a package, a navigation document, one XHTML file per
 * chapter, one stylesheet, the pictures, and the first picture as the cover.
 * Nothing here depends on how the reader app pages the text; the pictures
 * sit between the paragraphs they were placed between, as they do on screen.
 */
const escape = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const paragraphsOf = (content) => String(content ?? '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'story';

const STYLE = `
body { font-family: Charter, Georgia, serif; line-height: 1.5; margin: 1em; }
h1 { font-size: 1.6em; line-height: 1.2; margin: 1.5em 0 1em; }
p { margin: 0 0 0.8em; text-align: left; }
figure { margin: 1em 0; text-align: center; page-break-inside: avoid; }
figure img { max-width: 100%; max-height: 90vh; height: auto; }
figcaption { font-size: 0.85em; font-style: italic; color: #555; margin-top: 0.4em; }
.title-page { text-align: center; margin-top: 30%; }
.title-page h1 { font-size: 2em; }
.title-page ol { list-style: none; padding: 0; }
`;

/**
 * @param {object} story
 * @param {string} story.title
 * @param {Array<{ id: string, title: string, content: string, pages: Array<{ id: string, afterParagraph: number|null, note: string, panels: Array<{ id: string }> }> }>} story.chapters
 * @param {(panelId: string) => Promise<{ name: string, bytes: Buffer, contentType: string } | null>} pictureFor
 */
export async function buildEpub(story, pictureFor, { now = new Date(), identifier = `urn:uuid:${randomUUID()}` } = {}) {
  const images = new Map();
  const chapters = [];
  for (const [n, chapter] of story.chapters.entries()) {
    const paragraphs = paragraphsOf(chapter.content);
    const plates = new Map();
    for (const page of chapter.pages) {
      const panel = page.panels?.[0];
      const picture = panel ? await pictureFor(panel.id) : null;
      if (!picture) continue;
      if (!images.has(picture.name)) images.set(picture.name, picture);
      const at = page.afterParagraph == null || page.afterParagraph > paragraphs.length ? paragraphs.length : page.afterParagraph;
      if (!plates.has(at)) plates.set(at, []);
      plates.get(at).push({ name: picture.name, note: page.note ?? '' });
    }
    const figure = (p) => `<figure><img src="images/${escape(p.name)}" alt="${escape(p.note || chapter.title)}"/>${p.note ? `<figcaption>${escape(p.note)}</figcaption>` : ''}</figure>`;
    const body = [
      `<h1>${escape(chapter.title)}</h1>`,
      ...(plates.get(0) ?? []).map(figure),
      ...paragraphs.flatMap((text, i) => [`<p>${markedXhtml(text, escape)}</p>`, ...(plates.get(i + 1) ?? []).map(figure)]),
    ].join('\n');
    chapters.push({
      file: `chapter-${n + 1}.xhtml`,
      id: `chapter-${n + 1}`,
      title: chapter.title,
      xhtml: `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">
<head><meta charset="utf-8"/><title>${escape(chapter.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${body}
</body>
</html>
`,
    });
  }
  // The cover the work designed, else the first picture in the book.
  if (story.cover && !images.has(story.cover.name)) images.set(story.cover.name, story.cover);
  const cover = story.cover ? images.get(story.cover.name) : images.size ? [...images.values()][0] : null;
  const titlePage = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en" xml:lang="en">
<head><meta charset="utf-8"/><title>${escape(story.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body><section class="title-page"><h1>${escape(story.title)}</h1><ol>${chapters.map((c) => `<li>${escape(c.title)}</li>`).join('')}</ol></section></body>
</html>
`;
  const nav = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">
<head><meta charset="utf-8"/><title>Contents</title></head>
<body><nav epub:type="toc" id="toc"><h1>Contents</h1><ol>
${chapters.map((c) => `<li><a href="${c.file}">${escape(c.title)}</a></li>`).join('\n')}
</ol></nav></body>
</html>
`;
  const modified = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="style" href="style.css" media-type="text/css"/>',
    '<item id="title-page" href="title.xhtml" media-type="application/xhtml+xml"/>',
    ...chapters.map((c) => `<item id="${c.id}" href="${c.file}" media-type="application/xhtml+xml"/>`),
    ...[...images.values()].map((p, i) => `<item id="img-${i + 1}" href="images/${escape(p.name)}" media-type="${escape(p.contentType)}"${p === cover ? ' properties="cover-image"' : ''}/>`),
  ].join('\n    ');
  const spine = ['<itemref idref="title-page"/>', ...chapters.map((c) => `<itemref idref="${c.id}"/>`)].join('\n    ');
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="en">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">${escape(identifier)}</dc:identifier>
    <dc:title>${escape(story.title)}</dc:title>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    ${manifest}
  </manifest>
  <spine>
    ${spine}
  </spine>
</package>
`;
  const container = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`;
  const entries = [
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    { name: 'META-INF/container.xml', data: container },
    { name: 'OEBPS/package.opf', data: opf },
    { name: 'OEBPS/nav.xhtml', data: nav },
    { name: 'OEBPS/style.css', data: STYLE.trim() },
    { name: 'OEBPS/title.xhtml', data: titlePage },
    ...chapters.map((c) => ({ name: `OEBPS/${c.file}`, data: c.xhtml })),
    ...[...images.values()].map((p) => ({ name: `OEBPS/images/${p.name}`, data: p.bytes, store: true })),
  ];
  return { bytes: zip(entries, { now }), filename: `${slug(story.title)}.epub` };
}

/** Text of a deflated entry, for tests. */
export const inflate = (entry) => (entry.method === 8 ? inflateRawSync(entry.data) : entry.data).toString('utf8');
