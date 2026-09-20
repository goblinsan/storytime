import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { entriesOf, zip } from '../zip.js';
import { inflate } from '../epub.js';

describe('zip', () => {
  it('writes entries that read back, stored or deflated, and that unzip understands', async () => {
    const archive = zip([
      { name: 'mimetype', data: 'application/epub+zip', store: true },
      { name: 'OEBPS/one.xhtml', data: '<p>' + 'words '.repeat(200) + '</p>' },
      { name: 'OEBPS/images/a.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), store: true },
    ]);
    const entries = entriesOf(archive);
    expect(entries.map((e) => [e.name, e.method])).toEqual([['mimetype', 0], ['OEBPS/one.xhtml', 8], ['OEBPS/images/a.png', 0]]);
    expect(entries[0].data.toString()).toBe('application/epub+zip');
    expect(inflate(entries[1])).toContain('words words');
    expect(entries[2].data).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    // The first entry is stored and uncompressed at the start, as an EPUB requires.
    expect(archive.toString('latin1', 30, 38)).toBe('mimetype');

    const dir = await mkdtemp(path.join(tmpdir(), 'contesora-zip-'));
    const file = path.join(dir, 'a.zip');
    await writeFile(file, archive);
    const listed = execFileSync('unzip', ['-t', file]).toString();
    expect(listed).toContain('No errors detected');
  });
});
