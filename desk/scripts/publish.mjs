/**
 * Uploads a built Contesora Desk to the R2 bucket, under the key the site
 * hands out (server/deskRelease.js). Run where the site's R2 settings are in
 * the environment -- the gateway, with the contesora app's env loaded -- and
 * from a checkout whose server/deskRelease.js names this version:
 *
 *   node desk/scripts/publish.mjs /path/to/Contesora-Desk-0.1.0-arm64.dmg
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { r2Enabled, r2Has, r2Put } from '../../server/r2.js';
import { DESK_RELEASE } from '../../server/deskRelease.js';

const file = process.argv[2];
if (!file) throw new Error('Name the .dmg to publish.');
if (!r2Enabled()) throw new Error('The R2 settings are not in this environment.');
if (!path.basename(file).includes(DESK_RELEASE.version)) {
  throw new Error(`${path.basename(file)} is not version ${DESK_RELEASE.version}, which server/deskRelease.js hands out.`);
}
const bytes = await readFile(file);
await r2Put(DESK_RELEASE.key, bytes, 'application/x-apple-diskimage');
console.log(`published ${(bytes.length / 1e6).toFixed(1)} MB as ${DESK_RELEASE.key}: ${await r2Has(DESK_RELEASE.key) ? 'present' : 'NOT FOUND after upload'}`);
