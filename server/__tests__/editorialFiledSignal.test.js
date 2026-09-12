import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * A page that lists proposals cannot poll its way to a request filed after it
 * last looked: it refreshes while something it already fetched is unanswered,
 * and a request filed afterwards is in neither the data nor the poll. A
 * character made from a conversation sat empty for as long as anybody was
 * willing to wait, with its nine proposals arriving somewhere the page never
 * looked again.
 */
describe('a thread that files something tells the page', () => {
  const collaborate = read('src/editorial/components/Collaborate.tsx');
  const useAsync = read('src/editorial/useAsync.ts');

  it('offers both halves of the signal', () => {
    expect(useAsync).toMatch(/export const announceFiled/);
    expect(useAsync).toMatch(/export function useRefreshOnFiled/);
  });

  it('announces wherever the thread reports filing', () => {
    const reports = [...collaborate.matchAll(/onFiled\?\.\(\);/g)].length;
    expect(reports, 'the thread should report filing somewhere').toBeGreaterThan(0);
    expect([...collaborate.matchAll(/announceFiled\(\);/g)].length).toBe(reports);
  });

  /**
   * Every surface that lists proposals, not just the one the bug was found
   * on: each of these renders a Collaborate that can file something, and each
   * of them was deaf to it.
   */
  it('is listened for by every surface that lists proposals', () => {
    const deaf = [
      'Characters', 'Timeline', 'Societies', 'Bestiary', 'Technologies',
      'Geography', 'Direction', 'UniverseDashboard', 'Board', 'Works', 'Arcs',
    ].filter((name) => {
      const src = read(`src/editorial/pages/${name}.tsx`);
      // A surface either hears the signal, or refreshes because the thread
      // told it directly through onFiled.
      return !/useRefreshOnFiled\(/.test(src) && !/onFiled=/.test(src);
    });
    expect(deaf, 'these surfaces would not notice a request a thread filed').toEqual([]);
  });

  it('hands the record control somewhere to report it', () => {
    expect(read('src/editorial/components/RecordFields.tsx')).toMatch(/onFiled=\{onAsked\}/);
  });
});
