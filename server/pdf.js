import { existsSync } from 'node:fs';
import { env } from './env.js';
import { isPublic } from './profile.js';

/**
 * The print view rendered to a PDF here, by a Chromium of our own, so the
 * result is the sheets exactly as the preview shows them.
 *
 * Saving a PDF from the browser's print dialog depends on that dialog:
 * Safari ignores the page size and margins the page asks for, and a sheet
 * cut by a printer margin spills its last sliver onto a page of its own.
 * Rendering here removes the dialog: the page size is the sheet's, the
 * margins are none, and every sheet is one page.
 *
 * Needs playwright-core and a Chromium it can find: the one named by
 * CONTESORA_CHROMIUM, the system's (the container installs Alpine's), or
 * the one playwright downloaded on a workstation. Where none is found, the
 * route says so, the print view does not offer the button, and the print
 * dialog remains.
 */
/** The built client's base, as vite.config.ts and app.js have it. The public site is served at the root. */
const CLIENT_BASE = isPublic() ? '' : '/storytime';
/**
 * Where the print view is rendered from: in production the server itself,
 * which serves the built client; in development the Vite server.
 */
export const printOrigin = () => (env('PRINT_ORIGIN')
  ?? (process.env.NODE_ENV === 'production' ? `http://127.0.0.1:${process.env.PORT || 3001}${CLIENT_BASE}` : 'http://localhost:5173')).replace(/\/+$/, '');

/** Where a system Chromium is usually installed, tried in order. */
export const SYSTEM_CHROMIUM = ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/lib/chromium/chromium', '/usr/bin/google-chrome'];

/**
 * The browser to render with: the one named, else the first system one
 * present, else playwright's own download, if present. Null when none is.
 * A system browser runs as root in the container, which Chromium's sandbox
 * refuses, so it is launched without one.
 */
export function chromiumPath({ named = env('CHROMIUM'), own = null, exists = existsSync } = {}) {
  if (named) return exists(named) ? { path: named, system: true } : null;
  const system = SYSTEM_CHROMIUM.find((p) => exists(p));
  if (system) return { path: system, system: true };
  return own && exists(own) ? { path: own, system: false } : null;
}

/** Where the print view of a work is, with its choices. */
export const printUrlFor = (universeId, workId, query = '') => (
  `${printOrigin()}/universes/${encodeURIComponent(universeId)}/read/${encodeURIComponent(workId)}/print${query ? `?${query}` : ''}`
);

let chromium = null;
async function browserKit() {
  if (env('PDF') === 'off') return null;
  if (chromium) return chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    return null;
  }
  return chromium;
}

const ownPath = (kit) => { try { return kit.executablePath(); } catch { return null; } };
/** Whether a PDF can be rendered here at all. */
export async function pdfAvailable() {
  const kit = await browserKit();
  return Boolean(kit && chromiumPath({ own: ownPath(kit) }));
}

/**
 * The print view at `url`, as PDF bytes. Waits for the sheets to be set,
 * the type to arrive and every picture to load before printing.
 */
/**
 * One render per print view at a time: a second request for the same sheets
 * while the first is still rendering shares its result rather than starting
 * another browser, since a browser is the heaviest thing this server runs.
 */
const inFlight = new Map();
export function renderPdf(url, { render = renderPdfNow, ...options } = {}) {
  const running = inFlight.get(url);
  if (running) return running;
  const job = render(url, options).finally(() => inFlight.delete(url));
  inFlight.set(url, job);
  return job;
}
export const rendersInFlight = () => inFlight.size;

async function renderPdfNow(url, { timeoutMs = 120_000, headers } = {}) {
  const kit = await browserKit();
  const found = kit && chromiumPath({ own: ownPath(kit) });
  if (!found) throw new Error('PDF rendering is not available here.');
  const browser = await kit.launch({ executablePath: found.path, args: found.system ? ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] : [] });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    if (headers) {
      // Only on requests back to this server: never to a font host or any
      // other origin the print view loads from.
      const origin = new URL(url).origin;
      await page.route((target) => target.origin === origin, (route) =>
        route.continue({ headers: { ...route.request().headers(), ...headers } }));
    }
    await page.goto(url, { waitUntil: 'networkidle', timeout: timeoutMs });
    await page.waitForSelector('.editorial-print__sheets .editorial-print__sheet', { timeout: timeoutMs });
    await page.waitForFunction(
      () => document.fonts.status === 'loaded' && [...document.images].every((i) => i.complete),
      null, { timeout: timeoutMs },
    );
    await page.emulateMedia({ media: 'print' });
    return await page.pdf({ preferCSSPageSize: true, printBackground: true });
  } finally {
    await browser.close();
  }
}
