import { describe, expect, it } from 'vitest';
import { spansOf, unmarked } from '../inlineMarks';

describe('inline marks', () => {
  it('reads **bold**, *italic* and _italic_, and leaves the rest as it is', () => {
    expect(spansOf('She said **no**, and *meant* it, _quietly_.')).toEqual([
      { text: 'She said ' }, { text: 'no', bold: true }, { text: ', and ' }, { text: 'meant', italic: true },
      { text: ' it, ' }, { text: 'quietly', italic: true }, { text: '.' },
    ]);
  });

  it('is not fooled by stars that are only stars', () => {
    expect(spansOf('2 * 3 = 6, and a lone ** stays')).toEqual([{ text: '2 * 3 = 6, and a lone ** stays' }]);
    expect(spansOf('** not bold **')).toEqual([{ text: '** not bold **' }]);
    expect(spansOf('plain')).toEqual([{ text: 'plain' }]);
  });

  it('counts the words without their marks', () => {
    expect(unmarked('**Cherry** and the *Sea-Silk* Bag')).toBe('Cherry and the Sea-Silk Bag');
  });
});
