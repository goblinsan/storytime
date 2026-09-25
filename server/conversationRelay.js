import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { withRunner } from './agentRoute.js';
import { isPublic } from './profile.js';
import { runnerOnline } from './runner.js';

/**
 * Collaborate on the public site, answered by the asker's own agent
 * (docs/agent-runner.md, phase 2).
 *
 * A conversation is answered in the request that asked it, but a runner can
 * take longer than nginx (60 s) or Cloudflare (100 s) will hold a request
 * open. So on the public site the route answers `202 { pending }` at once, runs
 * exactly as it would have, inside the asker's runner route, and keeps what it
 * would have sent in memory; the page collects it from
 * `GET /api/collaborate/pending/:id`, a long poll. Nothing is stored: an answer
 * not collected is gone when the process is, and after ten minutes anyway.
 *
 * On the operator's own instance nothing changes: the route runs as it always
 * has, with the local agent.
 */

const KEEP_MS = 10 * 60_000;
const LONGEST_MS = 25 * 60_000;
const HOLD_MS = 45_000;
/** A conversation waits a minute for a runner to take it, not the three minutes a request does. */
const CLAIM_WINDOW_MS = 60_000;

const pending = new Map();

export const NOT_RUNNING = "Your agent isn't running. Start it on your computer (your Account page says how), then ask again.";

let timing = { holdMs: HOLD_MS };
/** For tests. */
export function configureConversationRelay(overrides = {}) { timing = { ...timing, ...overrides }; }

function settle(id, result) {
  const entry = pending.get(id);
  if (!entry || entry.result) return;
  entry.result = result;
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => pending.delete(id), KEEP_MS);
  entry.timer.unref?.();
  for (const wake of entry.waiters) wake();
  entry.waiters.clear();
}

/** A stand-in response: whatever the route sends is kept for the page to collect. */
function keeper(id) {
  let code = 200;
  const kept = {
    status(next) { code = next; return kept; },
    json(body) { settle(id, { status: code, body }); return kept; },
    get headersSent() { return Boolean(pending.get(id)?.result); },
  };
  return kept;
}

/**
 * Wraps a Collaborate route: on the public site it is relayed to the asker's
 * runner; elsewhere it runs as written.
 */
export function relayed(kind, handler) {
  return async (req, res) => {
    if (!isPublic()) return handler(req, res);
    const accountId = req.account?.id;
    if (!accountId) return res.status(401).json({ error: 'Sign in to Contesora first.' });
    if (!runnerOnline(accountId)) return res.status(503).json({ error: NOT_RUNNING, agent: 'not-running' });
    const id = randomUUID();
    const entry = { accountId, result: null, waiters: new Set(), timer: null };
    entry.timer = setTimeout(() => settle(id, { status: 504, body: { error: 'Your agent took too long to answer.' } }), LONGEST_MS);
    entry.timer.unref?.();
    pending.set(id, entry);
    const route = {
      accountId, universeId: req.universes?.[0] ?? null, kind: `collaborate_${kind}`,
      label: `Collaborate: ${kind.replace(/-/g, ' ')}`, claimWindowMs: CLAIM_WINDOW_MS,
    };
    const out = keeper(id);
    void withRunner(route, () => handler(req, out)).catch((error) => {
      console.warn(`collaborate ${kind}: ${error.message}`);
      settle(id, { status: 502, body: { error: error.message } });
    });
    return res.status(202).json({ pending: id });
  };
}

/** GET /api/collaborate/pending/:id: the answer, or `202` again after a while. Only to whoever asked. */
export function conversationPendingRouter() {
  const router = Router();
  router.get('/:id', (req, res) => {
    const entry = pending.get(req.params.id);
    if (!entry || entry.accountId !== req.account?.id) {
      return res.status(404).json({ error: 'That conversation has ended. Ask again.' });
    }
    const send = () => {
      if (res.headersSent) return;
      if (entry.result) return res.status(entry.result.status).json(entry.result.body);
      return res.status(202).json({ pending: req.params.id });
    };
    if (entry.result) return send();
    const wake = () => { clearTimeout(hold); send(); };
    const hold = setTimeout(() => { entry.waiters.delete(wake); send(); }, timing.holdMs);
    entry.waiters.add(wake);
    req.on('close', () => { clearTimeout(hold); entry.waiters.delete(wake); });
    return undefined;
  });
  return router;
}
