/**
 * A runner's pairing code, carried across signing in.
 *
 * A runner opens /account?pair=CODE. Somebody not signed in sees the sign-in
 * page there instead, and every way of signing in comes back to the front
 * page, so the code is kept here until they are in, then they are brought
 * back to approve it. Kept for as long as the site holds the code open.
 */
const KEY = 'contesora.pairing';
const FRESH_MS = 10 * 60_000;

export function rememberPairing(code: string) {
  try { localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() })); } catch { /* storage refused: the author pastes the code instead */ }
}

export function takePairing(): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    localStorage.removeItem(KEY);
    const { code, at } = JSON.parse(raw) as { code?: unknown; at?: unknown };
    return typeof code === 'string' && typeof at === 'number' && Date.now() - at < FRESH_MS ? code : null;
  } catch {
    return null;
  }
}
