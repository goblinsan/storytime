import { describe, expect, it } from 'vitest';
import { SHELVES, onShelf, shelfOf } from '../technologyShelf.js';

describe('the shelf a technology sits on, read from how its Kind begins', () => {
  it('knows three shelves', () => {
    expect(SHELVES).toEqual(['vehicle', 'medicine', 'weapon']);
  });

  it('reads the shelf and keeps the rest of the Kind', () => {
    expect(shelfOf('Vehicle: cybernetics')).toEqual({ shelf: 'vehicle', rest: 'cybernetics' });
    expect(shelfOf('weapons - orbital lance')).toEqual({ shelf: 'weapon', rest: 'orbital lance' });
    expect(shelfOf('Medicine')).toEqual({ shelf: 'medicine', rest: '' });
    expect(shelfOf('  VEHICLES, drone frigate')).toEqual({ shelf: 'vehicle', rest: 'drone frigate' });
  });

  it('leaves a Kind that is not on a shelf alone, even one that starts like a shelf\'s word', () => {
    expect(shelfOf('cybernetics')).toEqual({ shelf: '', rest: 'cybernetics' });
    expect(shelfOf('weaponized grief')).toEqual({ shelf: '', rest: 'weaponized grief' });
    expect(shelfOf('quantum_necromancy')).toEqual({ shelf: '', rest: 'quantum_necromancy' });
    expect(shelfOf(null)).toEqual({ shelf: '', rest: '' });
  });

  it('puts a Kind on a shelf, moves it, and takes it off without losing its own words', () => {
    expect(onShelf('cybernetics', 'vehicle')).toBe('Vehicle: cybernetics');
    expect(onShelf('Vehicle: cybernetics', 'weapon')).toBe('Weapon: cybernetics');
    expect(onShelf('Weapon: cybernetics', '')).toBe('cybernetics');
    expect(onShelf('', 'medicine')).toBe('Medicine');
    expect(onShelf('Medicine', '')).toBe('');
    // There and back is where it started.
    expect(onShelf(onShelf('quantum_necromancy', 'weapon'), '')).toBe('quantum_necromancy');
  });
});
