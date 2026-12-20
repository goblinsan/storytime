/**
 * Opening the universe's new view lands on what was in view last, so the
 * author picks up where they left off. Choosing "The universe as a whole" is
 * not arriving: it has to stay there. It did not (seen 2026-10-19, Desk
 * 0.2.9): the link went to the universe and the landing sent the author
 * straight back to the story they had open, because nothing told the two
 * apart and the whole universe was never remembered. So the stories side by
 * side could only be reached before anything had been opened.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { landOn, lastInView, rememberInView } from '../../src/editorial/viewThread.ts';

const U = 'universe-1';
const story = { kind: 'story', id: 'story-1' };

describe('where the view of a universe lands', () => {
  beforeEach(() => {
    const kept = new Map();
    globalThis.window = { localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) } };
  });
  afterEach(() => { delete globalThis.window; });

  it('goes back to what was in view last when the author arrives', () => {
    rememberInView(U, story);
    expect(landOn(U, false)).toEqual(story);
  });

  it('stays on the universe as a whole when the author chose it, and lands there next time', () => {
    rememberInView(U, story);
    expect(landOn(U, true)).toBeNull();
    expect(lastInView(U)).toBeNull();
    expect(landOn(U, false)).toBeNull();
  });

  it('lands on a story again once one is opened after the whole', () => {
    landOn(U, true);
    rememberInView(U, { kind: 'story', id: 'story-2' });
    expect(landOn(U, false)).toEqual({ kind: 'story', id: 'story-2' });
  });

  it('marks the link to the universe as a whole as a choice, and the landing honors it', () => {
    const page = readFileSync(fileURLToPath(new URL('../../src/editorial/pages/UniverseView.tsx', import.meta.url)), 'utf8');
    // The way there is the mark at the top left (the button that said "The universe as a whole" went the same
    // place and was dropped, 2026-12-19): it is the one link that must say the whole was chosen.
    const link = page.match(/<Link className="uv-home"[^>]*>/)?.[0] ?? '';
    expect(link).toContain('state={WHOLE}');
    expect(page).not.toMatch(/The universe as a whole<\/span>/);
    expect(page).toMatch(/landOn\(universeId, choseWhole\)/);
  });
});
