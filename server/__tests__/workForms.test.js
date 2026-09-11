import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AUDIENCES, WORK_FORMS } from '../workForms.js';

/**
 * The page offers the forms and audiences in src/editorial/workFormats.ts;
 * the server accepts, and tells the agent about, the ones in workForms.js. A
 * form offered on one side only is a work the server refuses to make, or one
 * the agent writes as prose because it was never told what it is.
 */
const client = readFileSync(resolve(process.cwd(), 'src/editorial/workFormats.ts'), 'utf8');
const listed = (name) => {
  const block = client.slice(client.indexOf(`export const ${name}`), client.indexOf('] as const', client.indexOf(`export const ${name}`)));
  return [...block.matchAll(/key: '(\w*)'/g)].map((m) => m[1]).filter(Boolean).sort();
};

describe('the forms and audiences a work can have', () => {
  it('offers on the page exactly the forms the server knows', () => {
    expect(listed('WORK_FORMATS')).toEqual(Object.keys(WORK_FORMS).sort());
  });

  it('offers on the page exactly the audiences the server knows', () => {
    expect(listed('AUDIENCES')).toEqual(Object.keys(AUDIENCES).sort());
  });

  it('calls a part a script on the page exactly where the agent is asked for one', () => {
    const scripts = [...client.match(/const SCRIPTS = new Set\(\[([^\]]*)\]/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
    expect(scripts).toEqual(Object.entries(WORK_FORMS).filter(([, f]) => f.script).map(([k]) => k).sort());
  });

  it('tells the agent what a part of every form is', () => {
    for (const [key, form] of Object.entries(WORK_FORMS)) {
      expect(form.content, key).toMatch(/\w{3,}/);
      expect(form.parts, key).toMatch(/\w+s$/);
    }
  });
});
