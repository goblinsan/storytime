import { Router } from 'express';
import { r2Enabled, r2Has, r2SignedUrl } from './r2.js';

/**
 * Where Contesora Desk is downloaded from: the current release in the R2
 * bucket, handed out as a short-lived signed link to a signed-in author
 * (docs/agent-runner.md). Uploaded by desk/scripts/publish.mjs. A published
 * version is never replaced (the bucket's writes do not overwrite): a new build
 * is a new version, here and in desk/package.json.
 */
export const DESK_RELEASE = {
  version: '0.2.17',
  key: 'downloads/contesora-desk/Contesora-Desk-0.2.17-arm64.dmg',
  platform: 'macOS 13 or later, Apple silicon',
};

export function deskDownloadRouter() {
  const router = Router();
  router.get('/desk', async (req, res) => {
    if (!r2Enabled() || !(await r2Has(DESK_RELEASE.key).catch(() => false))) {
      return res.status(404).json({ error: 'Contesora Desk is not available to download yet.' });
    }
    return res.redirect(302, await r2SignedUrl(DESK_RELEASE.key, { seconds: 600 }));
  });
  router.get('/desk.json', (req, res) => res.json({ version: DESK_RELEASE.version, platform: DESK_RELEASE.platform }));
  return router;
}
