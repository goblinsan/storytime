import db from './db.js';
import { heldAtHome, homeConfigured, keepAtHome, MEDIA_ROUTE, readKept } from './mediaStore.js';
import { r2Enabled, r2Get, r2Has, r2Put } from './r2.js';

/**
 * Makes both copies of every kept picture whole.
 *
 * Every picture the catalogue (media_assets) points at should be on the
 * storage node and in R2. A keep writes both, but either can be missing: the
 * pictures kept before R2, a keep made while one side was down, a keep on an
 * instance with no R2 settings (the operator's workstation). This copies each
 * missing one from the side that has it. Pictures are named by their content,
 * so a copy is never a conflict.
 */

const KEPT = new RegExp(`^${MEDIA_ROUTE}/([0-9a-f]{16}\\.(?:png|jpg|webp|gif))$`);

export async function syncPictures({ log = () => {} } = {}) {
  if (!r2Enabled()) return { skipped: 'R2 is not configured' };
  if (!homeConfigured()) return { skipped: 'R2 is the only place pictures live; there is nothing to sync' };
  const rows = await db.all(`SELECT DISTINCT url FROM media_assets WHERE url LIKE '${MEDIA_ROUTE}/%'`);
  const names = rows.map((row) => KEPT.exec(row.url)?.[1]).filter(Boolean);
  const result = { pictures: names.length, toR2: 0, toHome: 0, missing: [], failed: [] };
  for (const name of names) {
    try {
      const [inR2, atHome] = await Promise.all([r2Has(name), heldAtHome(name)]);
      if (inR2 && atHome) continue;
      if (!inR2 && !atHome) { result.missing.push(name); continue; }
      if (!inR2) {
        const copy = await readKept(name);
        if (!copy) throw new Error('the storage node would not give it up');
        await r2Put(name, copy.bytes, copy.contentType);
        result.toR2 += 1;
        log(`pictures: copied ${name} to R2`);
      } else {
        const copy = await r2Get(name);
        const kept = await keepAtHome(copy.bytes, copy.contentType);
        if (!kept.stored) throw new Error(kept.detail);
        if (kept.url !== `${MEDIA_ROUTE}/${name}`) throw new Error(`the storage node named it ${kept.url}`);
        result.toHome += 1;
        log(`pictures: copied ${name} to the storage node`);
      }
    } catch (error) {
      result.failed.push(`${name}: ${error.message}`);
    }
  }
  return result;
}

export const SYNC_EVERY_MS = 60 * 60 * 1000;

/** On start, then hourly, on the operator's instance when R2 is configured. */
export function startPictureSync() {
  if (!r2Enabled() || !homeConfigured()) return null;
  const run = () => syncPictures({ log: console.log }).then((r) => {
    if (r.missing?.length || r.failed?.length) {
      console.warn(`pictures: sync found ${r.missing.length} with no copy anywhere and ${r.failed.length} it could not copy: ${[...r.missing, ...r.failed].slice(0, 5).join('; ')}`);
    }
  }).catch((error) => console.warn(`pictures: sync failed: ${error.message}`));
  setTimeout(run, 30_000).unref();
  const timer = setInterval(run, SYNC_EVERY_MS);
  timer.unref();
  return timer;
}
