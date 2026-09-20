import { existsSync } from 'node:fs';
import { env } from './env.js';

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
 * Needs playwright-core and a Chromium it can find, which the workstation
 * has and the deployed container does not; where it is missing, the route
 * says so and the print dialog remains.
 */
export const printOrigin = () => (env('PRINT_ORIGIN') ?? 'http://localhost:5173').replace(/\/+$/, '');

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

/** Whether a PDF can be rendered here at all. */
export async function pdfAvailable() {
  const kit = await browserKit();
  if (!kit) return false;
  try { return existsSync(kit.executablePath()); } catch { return false; }
}

/**
 * The print view at `url`, as PDF bytes. Waits for the sheets to be set,
 * the type to arrive and every picture to load before printing.
 */
export async function renderPdf(url, { timeoutMs = 120_000 } = {}) {
  const kit = await browserKit();
  if (!kit) throw new Error('PDF rendering is not available here.');
  const browser = await kit.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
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
