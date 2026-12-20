import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { ViewBelief, ViewItem, ViewPolitics } from '../api';
import BeliefPage from '../components/BeliefPage';
import { FoundAt, FoundHere } from '../components/Found';
import PoliticsPage from '../components/PoliticsPage';
import Shelf from '../components/Shelf';
import { ViewNamesContext, flattened } from '../viewNames';

const nothing = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();

describe('the page Religions opens on', () => {
  const belief: ViewBelief = {
    faiths: [],
    societies: [
      { id: 'guild', name: 'Scrap-Guild', believes: 'Salvage is owed to whoever reaches it first.\n\nNothing is ever only wreckage.' },
      { id: 'quiet', name: 'The Quiet Ones', believes: '' },
    ],
  };
  const page = (b: ViewBelief) => renderToStaticMarkup(<BeliefPage belief={b} chosen={null} onChoose={nothing} onGoIn={nothing} />);

  it('says plainly when no faith is recorded, and shows what each society believes', () => {
    const said = text(page(belief));
    expect(said).toContain('No faith is recorded as a record of its own yet.');
    expect(said).toContain('Scrap-Guild Salvage is owed to whoever reaches it first. Nothing is ever only wreckage.');
    // A society with no creed written is named, not dropped.
    expect(said).toMatch(/Nothing written yet for The Quiet Ones ?\./);
  });

  it('lists a faith recorded as its own with what it teaches and worships', () => {
    const said = text(page({ ...belief, faiths: [{ id: 'f1', name: 'The Lamp-Keepers', teaches: ['Every lamp is a soul'], worships: ['The Unlit'] }] }));
    expect(said).toContain('The Lamp-Keepers Teaches Every lamp is a soul Worships The Unlit');
    expect(said).not.toContain('No faith is recorded');
  });

  it('marks the name that is open beside', () => {
    const html = renderToStaticMarkup(<BeliefPage belief={belief} chosen={{ kind: 'society', id: 'guild', name: 'Scrap-Guild' }} onChoose={nothing} onGoIn={nothing} />);
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  });
});

describe('the page Politics opens on', () => {
  const guild = { kind: 'society', id: 'guild', name: 'Scrap-Guild' };
  const cartel = { kind: 'society', id: 'cartel', name: 'Orbital Cartel' };
  const politics: ViewPolitics = {
    system: null,
    between: [{ id: 't1', a: guild, b: cartel, type: 'cold_war', reads: 'in cold war with', notes: 'Over the salvage lanes' }],
    withOthers: [],
    places: [],
  };
  const page = (p: ViewPolitics) => text(renderToStaticMarkup(<PoliticsPage politics={p} chosen={null} onChoose={nothing} onGoIn={nothing} />));

  it('reads each tie between two powers from its first end, with what is noted of it', () => {
    const said = page(politics);
    expect(said).toContain('Between the powers Scrap-Guild in cold war with Orbital Cartel Over the salvage lanes');
    // Parts with nothing recorded are not shown as empty headings.
    expect(said).not.toContain('Powers and people');
    expect(said).not.toContain('How power works here');
  });

  it('shows how power works in the universe, ties to people and political notes on places when they are recorded', () => {
    const said = page({
      system: { type: 'Corporate feudalism', description: 'Charters are inherited.' },
      between: [],
      withOthers: [{ id: 't2', a: { kind: 'character', id: 'mara', name: 'Mara Sunder' }, b: cartel, type: 'hostile', reads: 'hostile to', notes: '' }],
      places: [{ id: 'p1', name: 'Nexus Prime', notes: 'Held by the Cartel on paper.' }],
    });
    expect(said).toContain('How power works here Corporate feudalism Charters are inherited.');
    expect(said).toContain('No tie between two societies is recorded yet.');
    expect(said).toContain('Powers and people Mara Sunder hostile to Orbital Cartel');
    expect(said).toContain('Places with a political note Nexus Prime Held by the Cartel on paper.');
  });
});

describe('where creatures are found, in a record', () => {
  const names = { places: [{ id: 'hulk', name: 'The Ghost Hulk', depth: 0 }, { id: 'vault', name: 'The Vault', depth: 1 }], creatures: [{ id: 'phantom', name: 'Voidshroud Phantom' }, { id: 'specter', name: 'Voidwoven Specter' }] };
  const within = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter><ViewNamesContext.Provider value={names}>{node}</ViewNamesContext.Provider></MemoryRouter>);
  const creature = (found: ViewItem['found']): ViewItem => ({ kind: 'creature', id: 'phantom', name: 'Voidshroud Phantom', found });
  const place = (creatures: ViewItem['creatures']): ViewItem => ({ kind: 'place', id: 'hulk', name: 'The Ghost Hulk', creatures });

  it('says a creature is found nowhere yet, and offers every place to add', () => {
    const html = within(<FoundAt universeId="u1" creature={creature([])} />);
    expect(text(html)).toContain('Found at Nowhere recorded yet.');
    expect(html).toContain('<option value="hulk">The Ghost Hulk</option>');
    // A place inside another is set in, so the nesting shows in the list of places.
    expect(html).toContain('<option value="vault">\u2003The Vault</option>');
  });

  it('lists where a creature is found, each with a way to take it back, and does not offer a place twice', () => {
    const html = within(<FoundAt universeId="u1" creature={creature([{ rangeId: 'r1', id: 'hulk', name: 'The Ghost Hulk', notes: 'Hunts the gantries' }])} />);
    expect(text(html)).toContain('The Ghost Hulk Hunts the gantries Remove');
    expect(html).toContain('aria-label="No longer found at The Ghost Hulk"');
    expect(html).toContain('<option value="hulk" disabled="">The Ghost Hulk</option>');
  });

  it('shows a place its own creatures with a way to take them back, and those found inside it with where and no button', () => {
    const html = within(<FoundHere universeId="u1" place={place([
      { id: 'phantom', name: 'Voidshroud Phantom', at: [{ rangeId: 'r1', id: 'hulk', name: 'The Ghost Hulk' }] },
      { id: 'specter', name: 'Voidwoven Specter', at: [{ rangeId: 'r2', id: 'vault', name: 'The Vault' }] },
    ])} />);
    expect(text(html)).toContain('Voidshroud Phantom Remove');
    expect(text(html)).toContain('Voidwoven Specter in The Vault');
    expect(html.match(/>Remove<\/button>/g)).toHaveLength(1);
    // The one already recorded at this very place is not offered again; the one inside it can be.
    expect(html).toContain('<option value="phantom" disabled="">Voidshroud Phantom</option>');
    expect(html).toContain('<option value="specter">Voidwoven Specter</option>');
  });

  it('flattens the nested places in the order the list shows them, each with its depth', () => {
    expect(flattened([{ id: 'a', name: 'A', children: [{ id: 'b', name: 'B', children: [{ id: 'c', name: 'C' }] }] }, { id: 'd', name: 'D' }]))
      .toEqual([{ id: 'a', name: 'A', depth: 0 }, { id: 'b', name: 'B', depth: 1 }, { id: 'c', name: 'C', depth: 2 }, { id: 'd', name: 'D', depth: 0 }]);
  });
});

describe('the shelf a technology sits on, in its record', () => {
  it('offers the three shelves and Other, with the one it is on chosen', () => {
    const html = renderToStaticMarkup(<Shelf universeId="u1" technology={{ kind: 'technology', id: 't1', name: 'Drone Frigate Cortex', category: 'vehicle' }} />);
    expect([...html.matchAll(/<option value="([^"]*)"( selected="")?>([^<]+)<\/option>/g)].map((m) => `${m[3]}${m[2] ? '*' : ''}`))
      .toEqual(['Other', 'Vehicles*', 'Medicine', 'Weapons']);
  });
});
