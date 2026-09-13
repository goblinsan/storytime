/**
 * Every picture the editorial surfaces render goes through mediaUrl.
 *
 * Stored pictures are root paths (/media-files/..., /reference/...) and the
 * deployed app lives under a prefix. Pictures rendered with the stored path as
 * their src worked on a workstation and were broken images on the deployed
 * site, where the GPT had just saved one. An <img> added later with a bare
 * `src={asset.url}` would bring that back on one page, so it fails here.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../src/editorial/', import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((entry) => {
  const full = join(dir, entry);
  return statSync(full).isDirectory() ? walk(full) : [full];
});
const components = walk(root).filter((f) => /\.tsx$/.test(f) && !f.includes('__tests__'));

describe('picture sources on the editorial surfaces', () => {
  it('resolve stored paths against the deployed base', () => {
    const bare = [];
    for (const file of components) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/\bsrc=\{([^{}]+)\}/g)) {
        const expr = match[1].trim();
        if (expr.startsWith('mediaUrl(') || expr.includes('import.meta.env.BASE_URL')) continue;
        bare.push(`${relative(root, file)}: src={${expr}}`);
      }
    }
    expect(bare, 'wrap it: src={mediaUrl(...)}').toEqual([]);
  });
});
