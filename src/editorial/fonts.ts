import { SYSTEM_FONTS } from './pageDesign';

/**
 * A face asked for by name, fetched from Google Fonts once and only once.
 *
 * A storybook's words can be set in any Google Font by name, so the page
 * that shows them has to ask for the face: a link in the document head,
 * one per family, with both weights the boxes might use. A family the
 * system has is never asked for. Nothing here can fail loudly: a family
 * Google does not have falls back to the reading face.
 */
const asked = new Set<string>();

export function ensureFont(family?: string | null): void {
  const name = (family ?? '').trim();
  if (!name || SYSTEM_FONTS.has(name) || asked.has(name) || typeof document === 'undefined') return;
  asked.add(name);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(name).replace(/%20/g, '+')}:ital,wght@0,400;0,700;1,400&display=swap`;
  link.dataset.font = name;
  document.head.appendChild(link);
}

export const ensureFonts = (families: string[]): void => families.forEach(ensureFont);
