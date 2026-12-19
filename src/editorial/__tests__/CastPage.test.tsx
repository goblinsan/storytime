import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import CastPage from '../components/CastPage';
import type { ViewCast, ViewCastMember } from '../api';

const who = (id: string, name: string, from: number | null, to: number | null, more: Partial<ViewCastMember> = {}): ViewCastMember => (
  { id, name, detail: '', main: false, from, to, open: false, ...more }
);
const elias = who('elias', 'Elias Vane', 238, 285);
const malakor = who('malakor', 'Lord Malakor Vane', 270, null, { main: true, open: true, detail: 'Warlord', picture: { url: '/media-files/malakor.png', width: 832, height: 1216 } });
const solenne = who('solenne', 'Solenne Vane', 292, 304, { main: true, detail: 'Heiress', picture: null });
const mara = who('mara', 'Mara Sunder', 605, 646);
const quill = who('quill', 'Quill', null, null);
const cast: ViewCast = {
  main: [malakor, solenne],
  houses: [{ id: 'lineage-vane', name: 'House Vane', members: [elias, malakor, solenne] }],
  apart: [mara, quill],
  total: 5,
  years: { from: 238, to: 646 },
};

const page = () => renderToStaticMarkup(
  <CastPage universeId="u1" of="Void Requiem" cast={cast} chosen={null} onChoose={() => {}} onGoIn={() => {}} />,
);
/** The names listed under a house heading, in order. */
const listed = (html: string, house: string) => {
  const part = html.split(`aria-label="${house}"`)[1]?.split('</section>')[0] ?? '';
  return [...part.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);
};

// Tests run without a browser: the page reads its year from the session's storage, so that much of one is stood in.
const kept = new Map<string, string>();
const session = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => { kept.set(k, String(v)); },
  removeItem: (k: string) => { kept.delete(k); },
  clear: () => kept.clear(),
};
beforeAll(() => { vi.stubGlobal('window', { sessionStorage: session }); });
afterAll(() => { vi.unstubAllGlobals(); });
afterEach(() => session.clear());

describe('the page Characters opens on', () => {
  it('shows the main characters with a portrait where one is recorded, then everyone by house', () => {
    const html = page();
    expect(html).toContain('Main characters');
    expect(html).toContain('src="/media-files/malakor.png"');
    // No picture yet is a quiet blank, never a broken image.
    expect(html.match(/uv-cast__blank/g)).toHaveLength(1);
    expect(listed(html, 'House Vane')).toEqual(['Elias Vane', 'Lord Malakor Vane', 'Solenne Vane']);
    expect(listed(html, 'Of no house')).toEqual(['Mara Sunder', 'Quill']);
    expect(html).toContain('5 people, 238 to 646');
    expect(html).not.toContain('uv-cast__figure--away');
  });

  it('with a year set, lists who was alive then and sets back a main character who was not', () => {
    session.setItem('contesora.view.castYear:u1', '300');
    const html = page();
    expect(html).toContain('2 of 5 alive in 300');
    // Elias had died by 300; Malakor's life does not end; Solenne lived 292 to 304.
    expect(listed(html, 'House Vane')).toEqual(['Lord Malakor Vane', 'Solenne Vane']);
    expect(html).toContain('Nobody recorded alive in 300.');
    expect(html).not.toContain('uv-cast__figure--away');
    session.setItem('contesora.view.castYear:u1', '620');
    const later = page();
    expect(later.match(/uv-cast__figure--away/g)).toHaveLength(1);
    expect(later).toContain('292 to 304, not alive in 620');
    expect(listed(later, 'Of no house')).toEqual(['Mara Sunder']);
  });

  it('never loses the people whose years nobody has recorded: a year names them apart', () => {
    session.setItem('contesora.view.castYear:u1', '300');
    expect(listed(page(), 'With no years recorded')).toEqual(['Quill']);
    session.clear();
    expect(page()).not.toContain('With no years recorded');
  });

  it('keeps the year to its own universe', () => {
    session.setItem('contesora.view.castYear:another', '300');
    expect(page()).toContain('5 people, 238 to 646');
  });
});
