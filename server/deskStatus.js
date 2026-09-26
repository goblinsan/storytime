import { Router } from 'express';
import db from './db.js';
import { deskAgent, deskAgentLabel } from './deskAgent.js';

/**
 * GET /api/desk/status, in the desk profile only: whether an agent is chosen,
 * and how many requests are waiting for one, so the app can say why nothing
 * is being drafted instead of saying "drafting" forever. Pictures and maps are
 * made by image generators, not the agent, and are not counted.
 */
export function deskStatusRouter() {
  const router = Router();
  router.get('/status', async (_req, res) => {
    const { waiting } = await db.get(`
      SELECT count(*)::int AS waiting FROM generated_drafts
      WHERE status = 'generated' AND artifact_type LIKE '%\\_request'
        AND artifact_type NOT LIKE '%image\\_request' AND artifact_type NOT LIKE '%map\\_request'
        AND payload->'proposed' IS NULL AND payload->'failed' IS NULL
    `);
    const agent = deskAgent();
    res.json({ agent: agent ? { name: agent.name, reach: agent.reach, label: deskAgentLabel() } : null, waiting });
  });
  return router;
}
