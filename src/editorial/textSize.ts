/**
 * How large the words are, everywhere, for whoever is reading. A preference of
 * the reader rather than of a universe, so it lives in this browser and holds
 * across every universe. index.html applies it before the first paint, from
 * the same key, so a larger setting never flashes small on load.
 */
export const TEXT_SIZE_KEY = 'editorial.textSize';

export const TEXT_SIZES = [
  { id: 'condensed', label: 'Condensed', px: 15 },
  { id: 'normal', label: 'Normal', px: 17 },
  { id: 'larger', label: 'Larger', px: 19 },
  { id: 'largest', label: 'Largest', px: 21 },
] as const;

export type TextSize = typeof TEXT_SIZES[number]['id'];

const isTextSize = (value: unknown): value is TextSize => TEXT_SIZES.some((s) => s.id === value);

export function readTextSize(): TextSize {
  try {
    const stored = window.localStorage.getItem(TEXT_SIZE_KEY);
    return isTextSize(stored) ? stored : 'normal';
  } catch {
    return 'normal';
  }
}

export function applyTextSize(size: TextSize) {
  document.documentElement.dataset.editorialText = size;
  try {
    window.localStorage.setItem(TEXT_SIZE_KEY, size);
  } catch {
    // A private window keeps the size for this visit only.
  }
}
