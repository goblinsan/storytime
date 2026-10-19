/**
 * The picture the author chose, in the Inspiration gallery, to drift behind the
 * universe page ("Use as background"), one for each universe. Kept on this
 * computer, like the rest of how the author has the view.
 */
const KEY = 'contesora.view.background';

export function backgroundOf(universeId: string): string | null {
  try {
    const chosen = JSON.parse(window.localStorage.getItem(KEY) ?? '{}')?.[universeId];
    return typeof chosen === 'string' ? chosen : null;
  } catch { return null; }
}

export function chooseBackground(universeId: string, pictureId: string | null) {
  try {
    const all = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') ?? {};
    window.localStorage.setItem(KEY, JSON.stringify({ ...all, [universeId]: pictureId }));
  } catch { /* not kept */ }
}
