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

  it('is listened for by the surface whose records a thread can make', () => {
    expect(read('src/editorial/pages/Characters.tsx')).toMatch(/useRefreshOnFiled\(/);
  });

  it('hands the record control somewhere to report it', () => {
    expect(read('src/editorial/components/RecordFields.tsx')).toMatch(/onFiled=\{onAsked\}/);
  });
});
