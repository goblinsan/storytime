/**
 * Routes are built from src/editorial/paths.ts, and only there.
 *
 * The rule was written down (docs/editorial-ux-rebuild.md 2.2.2) and a test
 * checked the links a render produced -- but a link on a page that test never
 * rendered, `to={`/editorial/search?...`}` on the Encyclopedia, sailed past it
 * for months and would have broken the moment the prefix was retired. So the
 * source is read instead of a render: no component may spell a route prefix.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../src/', import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((entry) => {
  const full = join(dir, entry);
  return statSync(full).isDirectory() ? walk(full) : [full];
});

// The frontend's own API client talks to /api/editorial/*, which is a server
// route and not a page address; those calls are `request('GET', '/editorial/...')`.
const API_CALL = /request(?:<[^>]*>)?\(\s*'[A-Z]+',\s*[`'"]\/editorial\//;

describe('route prefixes', () => {
  const sources = walk(root)
    .filter((f) => /\.(tsx?|jsx?)$/.test(f) && !f.includes('__tests__'))
    .filter((f) => !f.endsWith('src/editorial/paths.ts'));

  it('finds the sources it is checking', () => {
    expect(sources.length).toBeGreaterThan(40);
  });

  it('are spelled nowhere but paths.ts', () => {
    const offenders = [];
    for (const file of sources) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (/^\s*(\*|\/\/)/.test(line)) return; // prose, not a route
        if (!/["'`]\/editorial(\/|["'`?#])/.test(line)) return;
        // A call can break its path onto the line after `request(`.
        if (API_CALL.test(lines.slice(Math.max(0, i - 2), i + 1).join(' '))) return;
        offenders.push(`${relative(root, file)}:${i + 1}: ${line.trim().slice(0, 90)}`);
      });
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });
});
