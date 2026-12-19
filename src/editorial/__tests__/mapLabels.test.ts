import { describe, expect, it } from 'vitest';
import { boxAt, sidesFor, type Marked } from '../mapLabels';

/** The boxes the chosen sides give, as the layout itself measures them. */
const boxes = (marks: Marked[], wide: number, tall: number) => {
  const sides = sidesFor(marks, wide, tall);
  return marks.map((m) => ({ id: m.id, side: sides.get(m.id)!, box: boxAt(sides.get(m.id)!, m.x * wide, m.y * tall, m.name.length * 7.3 + 20) }));
};
const overlap = (a: { left: number; top: number; right: number; bottom: number }, b: typeof a) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe('where the names on a map go', () => {
  it('puts a lone name to the right of its dot', () => {
    expect(sidesFor([{ id: 'a', name: 'Nexus Prime', x: 0.2, y: 0.3 }], 700, 480).get('a')).toBe('right');
  });

  it('turns a name back onto the sheet at its right edge', () => {
    expect(sidesFor([{ id: 'a', name: 'Veil Sentinel', x: 0.95, y: 0.5 }], 700, 480).get('a')).toBe('left');
  });

  it('keeps two neighbors from covering each other', () => {
    // The Ghost Hulk's deck plan: a lab and a vault a few steps apart, whose names crossed when both ran the same way.
    const marks = [
      { id: 'lab', name: 'Bio-Coolant Necro-Lab', x: 0.57, y: 0.21 },
      { id: 'vault', name: 'Pre-Collapse Quantum Vault', x: 0.69, y: 0.27 },
      { id: 'crew', name: 'Cryo-Sepulcher of the Lost Crew', x: 0.28, y: 0.76 },
      { id: 'helm', name: 'Dead Navigation Sanctum', x: 0.75, y: 0.72 },
    ];
    const placed = boxes(marks, 688, 471);
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        expect(overlap(placed[i].box, placed[j].box), `${placed[i].id} over ${placed[j].id}`).toBe(false);
      }
    }
    for (const p of placed) {
      expect(p.box.left).toBeGreaterThanOrEqual(0);
      expect(p.box.right).toBeLessThanOrEqual(688);
    }
  });

  it('says nothing until the sheet has a size', () => {
    expect(sidesFor([{ id: 'a', name: 'Anywhere', x: 0.5, y: 0.5 }], 0, 0).size).toBe(0);
  });
});
