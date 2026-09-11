import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * A record shows its first picture. Ordered by date alone, a character drawn
 * for the graphic novel showed whichever picture was newest, painted or inked,
 * whatever the universe was being read through.
 */
const ROUTES = ['bestiary.js', 'events.js', 'technologies.js', 'societies.js', 'maps.js'];

describe("a record's pictures put the active work's first", () => {
  for (const file of ROUTES) {
    it(`${file} orders every record's pictures by the active work`, () => {
      const src = readFileSync(resolve(process.cwd(), 'server/routes', file), 'utf8');
      const queries = [...src.matchAll(/SELECT id, url, kind, title, caption\s+FROM media_assets[\s\S]*?`/g)].map((m) => m[0]);
      expect(queries.length, `no picture query found in ${file}`).toBeGreaterThan(0);
      for (const q of queries) expect(q).toContain('${ACTIVE_WORK_FIRST}');
    });
  }
});
