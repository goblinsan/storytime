import { createHash, randomBytes, randomUUID } from 'node:crypto';
import express, { Router } from 'express';
import db from './db.js';
import { env } from './env.js';
import { membership } from './accounts.js';

/**
 * The agent runner protocol, version 1 (docs/agent-runner.md).
 *
 * A runner is an author's own computer. It pairs with their account, waits here
 * for the agent work they ask for, claims it, runs their own agent, and answers.
 * The site never runs an agent for them and never stores a prompt: a prompt is
 * held in this process's memory from the moment the work is opened until the
 * runner claims it, and is sent only in the claim response.
 */

export const PROTOCOL = 1;
const TOKEN_PREFIX = 'ctr_';
const PAIR_MINUTES = 10;
const WAIT_MS = 50_000;
const LEASE_SECONDS = 90;
const ONLINE_MS = 90_000;
const MAX_OUTPUT = 1_000_000;

// How long an opened job may wait for a runner to claim it, and to finish.
// Configurable for tests.
const timing = { claimWindowMs: 3 * 60_000, jobMaxMs: 20 * 60_000 };
export const configureRunner = (overrides) => Object.assign(timing, overrides);

const token = (bytes = 32) => randomBytes(bytes).toString('base64url');
const hash = (value) => createHash('sha256').update(String(value)).digest('hex');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const userCode = () => {
  const bytes = randomBytes(8);
  const chars = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
};
const siteOrigin = () => (env('SITE_ORIGIN') ?? 'https://contesora.com').replace(/\/+$/, '');

// ── In-memory state: prompts waiting to be claimed, and runners waiting for work ──

/** jobId -> { prompt, resolve, reject, accountId, timers } */
const pending = new Map();
/** accountId -> Set of { res, timer } */
const waiters = new Map();
/** accountId -> last time one of its runners was heard from */
const lastSeen = new Map();
/** Called with an accountId when one of its runners starts waiting. */
const arrivals = new Set();

export const onRunnerArrives = (fn) => { arrivals.add(fn); return () => arrivals.delete(fn); };
export const runnerOnline = (accountId) => Date.now() - (lastSeen.get(accountId) ?? 0) < ONLINE_MS
  || (waiters.get(accountId)?.size ?? 0) > 0;
const heard = (accountId) => lastSeen.set(accountId, Date.now());

async function handlesFor(accountId) {
  return db.all(`
    SELECT j.id, j.kind, j.label, j.universe_id AS "universeId", s.title AS "universeTitle",
           j.trusted, j.created_at AS "createdAt"
    FROM runner_jobs j LEFT JOIN stories s ON s.id = j.universe_id
    WHERE j.account_id = ? AND j.expires_at > now()
      AND (j.status = 'open' OR (j.status = 'claimed' AND j.lease_until < now()))
    ORDER BY j.created_at
  `, accountId);
}

async function wake(accountId) {
  const set = waiters.get(accountId);
  if (!set?.size) return;
  const jobs = await handlesFor(accountId).catch(() => []);
  if (!jobs.length) return;
  for (const waiter of set) {
    clearTimeout(waiter.timer);
    if (!waiter.res.headersSent) waiter.res.json({ jobs });
  }
  set.clear();
}

async function finish(id, status, error = null) {
  await db.run(
    "UPDATE runner_jobs SET status = ?, error = ?, finished_at = now() WHERE id = ? AND status IN ('open', 'claimed')",
    status, error, id,
  );
}

function settle(id, how, value) {
  const job = pending.get(id);
  if (!job) return;
  pending.delete(id);
  for (const t of job.timers) clearTimeout(t);
  job[how](value);
}

/**
 * The remote agent: opens a job for the route's account and resolves with the
 * runner's answer. Rejects, in words the author can act on, when no runner
 * claims it in time or the runner reports a failure.
 */
export async function remoteAgent(prompt, route) {
  const id = randomUUID();
  await db.run(`
    INSERT INTO runner_jobs (id, account_id, universe_id, request_id, kind, label, trusted, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, now() + make_interval(secs => ?))
  `, id, route.accountId, route.universeId ?? null, route.requestId ?? null, route.kind ?? 'request',
  String(route.label ?? '').slice(0, 200), Boolean(route.trusted), Math.ceil(timing.jobMaxMs / 1000));
  return new Promise((resolve, reject) => {
    const unclaimed = setTimeout(async () => {
      const row = await db.get('SELECT status FROM runner_jobs WHERE id = ?', id).catch(() => null);
      if (row?.status !== 'open') return;
      await finish(id, 'expired', 'no runner claimed it');
      settle(id, 'reject', new Error("Your agent isn't running: open Contesora Desk, and ask again."));
    }, route.claimWindowMs ?? timing.claimWindowMs);
    const overall = setTimeout(async () => {
      await finish(id, 'expired', 'took too long');
      settle(id, 'reject', new Error('Your agent took too long to answer.'));
    }, timing.jobMaxMs);
    unclaimed.unref?.();
    overall.unref?.();
    pending.set(id, { prompt, resolve, reject, accountId: route.accountId, timers: [unclaimed, overall] });
    void wake(route.accountId);
  });
}

/** Jobs left open by a process that is gone can never be answered: their prompts died with it. */
export async function expireOrphanedJobs() {
  const { changes } = await db.run(
    "UPDATE runner_jobs SET status = 'expired', error = 'the site restarted', finished_at = now() WHERE status IN ('open', 'claimed')",
  );
  return changes;
}

// ── Leases that lapse make the job claimable again; waiting runners hear of it ──
setInterval(async () => {
  if (!pending.size) return;
  const lapsed = await db.all(`
    SELECT DISTINCT account_id AS id FROM runner_jobs WHERE status = 'claimed' AND lease_until < now()
  `).catch(() => []);
  for (const { id } of lapsed) void wake(id);
}, 20_000).unref();

// ── Authentication ──

async function runnerFor(req) {
  const raw = String(req.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!raw.startsWith(TOKEN_PREFIX)) return null;
  return db.get(`
    SELECT d.id, d.account_id AS "accountId", d.name, a.email, a.is_operator AS "isOperator"
    FROM runner_devices d JOIN accounts a ON a.id = d.account_id
    WHERE d.token_hash = ? AND d.revoked_at IS NULL
  `, hash(raw));
}

const seenWrites = new Map();
async function requireRunner(req, res, next) {
  const runner = await runnerFor(req).catch(() => null);
  if (!runner) return res.status(401).json({ error: 'This runner is not paired, or was disconnected. Pair it again.' });
  req.runner = runner;
  heard(runner.accountId);
  if (Date.now() - (seenWrites.get(runner.id) ?? 0) > 60_000) {
    seenWrites.set(runner.id, Date.now());
    void db.run('UPDATE runner_devices SET last_seen_at = now() WHERE id = ?', runner.id).catch(() => {});
  }
  return next();
}

// A few tries per window per client, for the unauthenticated pairing routes.
const tries = new Map();
const limited = (req, max = 20) => {
  const key = req.get('cf-connecting-ip') || req.ip;
  const now = Date.now();
  const recent = (tries.get(key) ?? []).filter((t) => now - t < 10 * 60_000);
  recent.push(now);
  tries.set(key, recent);
  if (tries.size > 10_000) tries.clear();
  return recent.length > max;
};

// ── The runner's routes: /api/runner ──

export function runnerRouter() {
  const router = Router();
  router.use(express.json({ limit: '2mb' }));

  // Pairing, by device code: the runner shows a short code, the author approves it signed in.
  router.post('/pair', async (req, res) => {
    if (limited(req)) return res.status(429).json({ error: 'Too many pairing attempts. Wait a few minutes.' });
    const deviceCode = token();
    const code = userCode();
    await db.run(`
      INSERT INTO runner_pairings (device_code_hash, user_code, name, expires_at)
      VALUES (?, ?, ?, now() + interval '${PAIR_MINUTES} minutes')
    `, hash(deviceCode), code, String(req.body?.name ?? '').slice(0, 80));
    return res.status(201).json({
      deviceCode,
      userCode: code,
      verifyUrl: `${siteOrigin()}/account?pair=${code}`,
      interval: 3,
      expiresIn: PAIR_MINUTES * 60,
      protocol: PROTOCOL,
    });
  });

  router.post('/pair/poll', async (req, res) => {
    if (limited(req, 400)) return res.status(429).json({ error: 'Polling too fast.' });
    const pairing = await db.get('SELECT * FROM runner_pairings WHERE device_code_hash = ?', hash(req.body?.deviceCode ?? ''));
    if (!pairing || new Date(pairing.expires_at) < new Date() || pairing.collected_at) {
      return res.status(410).json({ error: 'This pairing has expired. Start again.' });
    }
    if (!pairing.approved_at || !pairing.account_id) return res.json({ status: 'pending' });
    const collected = await db.get(
      'UPDATE runner_pairings SET collected_at = now() WHERE device_code_hash = ? AND collected_at IS NULL RETURNING account_id',
      pairing.device_code_hash,
    );
    if (!collected) return res.status(410).json({ error: 'This pairing has already been used.' });
    const secret = `${TOKEN_PREFIX}${token()}`;
    const id = randomUUID();
    await db.run(
      'INSERT INTO runner_devices (id, account_id, name, token_hash) VALUES (?, ?, ?, ?)',
      id, collected.account_id, pairing.name || 'Contesora Desk', hash(secret),
    );
    const account = await db.get('SELECT email FROM accounts WHERE id = ?', collected.account_id);
    return res.json({ status: 'paired', token: secret, deviceId: id, email: account?.email ?? '' });
  });

  router.use(requireRunner);

  router.post('/hello', async (req, res) => {
    const agents = Array.isArray(req.body?.agents) ? req.body.agents.slice(0, 10).map((a) => String(a).slice(0, 40)) : [];
    await db.run('UPDATE runner_devices SET agents = ? WHERE id = ?', JSON.stringify(agents), req.runner.id);
    if (req.body?.protocol !== undefined && req.body.protocol !== PROTOCOL) {
      return res.status(426).json({ error: `This site speaks runner protocol ${PROTOCOL}. Update Contesora Desk.`, protocol: PROTOCOL });
    }
    const universes = await db.all(`
      SELECT s.id, s.title, m.role FROM universe_members m JOIN stories s ON s.id = m.universe_id
      WHERE m.account_id = ? ORDER BY s.title
    `, req.runner.accountId);
    return res.json({ protocol: PROTOCOL, email: req.runner.email, universes });
  });

  // Waiting: handles only, never a prompt; nothing touches the database while waiting.
  router.get('/wait', async (req, res) => {
    const { accountId } = req.runner;
    const jobs = await handlesFor(accountId);
    if (jobs.length) return res.json({ jobs });
    const waiter = { res, timer: null };
    waiter.timer = setTimeout(() => {
      waiters.get(accountId)?.delete(waiter);
      if (!res.headersSent) res.json({ jobs: [] });
    }, Math.min(WAIT_MS, Number(req.query.ms) || WAIT_MS));
    if (!waiters.has(accountId)) waiters.set(accountId, new Set());
    waiters.get(accountId).add(waiter);
    req.on('close', () => { clearTimeout(waiter.timer); waiters.get(accountId)?.delete(waiter); });
    for (const fn of arrivals) void Promise.resolve().then(() => fn(accountId)).catch(() => {});
    return undefined;
  });

  router.post('/jobs/:id/claim', async (req, res) => {
    const { accountId, id: deviceId } = req.runner;
    const job = await db.get('SELECT * FROM runner_jobs WHERE id = ? AND account_id = ?', req.params.id, accountId);
    if (!job) return res.status(404).json({ error: 'No such job for this account.' });
    // Membership can change between asking and answering: check it again.
    if (job.universe_id && !job.trusted) {
      const role = await membership(accountId, job.universe_id);
      if (!role) {
        await finish(job.id, 'failed', 'no longer a member');
        settle(job.id, 'reject', new Error('You are no longer a member of that universe.'));
        return res.status(403).json({ error: 'You are no longer a member of that universe.' });
      }
    }
    const secret = token();
    const claimed = await db.get(`
      UPDATE runner_jobs SET status = 'claimed', generation = generation + 1, secret_hash = ?, device_id = ?,
        lease_until = now() + make_interval(secs => ?)
      WHERE id = ? AND account_id = ? AND expires_at > now()
        AND (status = 'open' OR (status = 'claimed' AND lease_until < now()))
      RETURNING generation, kind, label, trusted, universe_id AS "universeId"
    `, secret && hash(secret), deviceId, LEASE_SECONDS, job.id, accountId);
    if (!claimed) return res.status(409).json({ error: 'Another runner has this job, or it is finished.' });
    const held = pending.get(job.id);
    if (!held) {
      await finish(job.id, 'expired', 'the site restarted');
      return res.status(410).json({ error: 'This job was lost when the site restarted; it will be asked again.' });
    }
    return res.json({
      id: job.id,
      generation: claimed.generation,
      secret,
      kind: claimed.kind,
      label: claimed.label,
      trusted: claimed.trusted,
      universeId: claimed.universeId,
      prompt: held.prompt,
      limits: { leaseSeconds: LEASE_SECONDS, maxOutputBytes: MAX_OUTPUT },
    });
  });

  const fenced = (req) => [req.params.id, req.runner.accountId, Number(req.body?.generation), hash(req.body?.secret ?? '')];

  router.post('/jobs/:id/heartbeat', async (req, res) => {
    const renewed = await db.get(`
      UPDATE runner_jobs SET lease_until = now() + make_interval(secs => ?)
      WHERE id = ? AND account_id = ? AND generation = ? AND secret_hash = ? AND status = 'claimed' AND lease_until > now()
      RETURNING id
    `, LEASE_SECONDS, ...fenced(req));
    if (!renewed) return res.status(409).json({ error: 'This runner no longer holds the job. Stop working on it.' });
    return res.json({ leaseSeconds: LEASE_SECONDS });
  });

  router.post('/jobs/:id/answer', async (req, res) => {
    const output = req.body?.output;
    if (typeof output !== 'string' || !output.length) return res.status(400).json({ error: 'The answer must be the agent’s output, as text.' });
    if (Buffer.byteLength(output) > MAX_OUTPUT) return res.status(413).json({ error: 'The answer is too long.' });
    const answered = await db.get(`
      UPDATE runner_jobs SET status = 'answered', finished_at = now()
      WHERE id = ? AND account_id = ? AND generation = ? AND secret_hash = ? AND status = 'claimed' AND lease_until > now()
      RETURNING id
    `, ...fenced(req));
    if (!answered) return res.status(409).json({ error: 'This runner no longer holds the job, so its answer was not used.' });
    settle(req.params.id, 'resolve', output);
    return res.json({ accepted: true });
  });

  // Disconnecting from the runner's side: the token stops working at once, as a removal on the Account page does.
  router.post('/bye', async (req, res) => {
    await db.run('UPDATE runner_devices SET revoked_at = now() WHERE id = ? AND revoked_at IS NULL', req.runner.id);
    return res.json({ revoked: true });
  });

  // A runner that will not answer for this universe says so now, rather than
  // leaving the author waiting for a job that nobody takes.
  router.post('/jobs/:id/decline', async (req, res) => {
    const reason = String(req.body?.reason ?? 'this runner does not answer for that universe').slice(0, 500);
    const declined = await db.get(`
      UPDATE runner_jobs SET status = 'failed', error = ?, finished_at = now()
      WHERE id = ? AND account_id = ? AND status = 'open'
      RETURNING id
    `, `declined: ${reason}`, req.params.id, req.runner.accountId);
    if (!declined) return res.status(409).json({ error: 'That job is taken or finished.' });
    settle(req.params.id, 'reject', new Error(`Your agent did not answer: ${reason}`));
    return res.json({ declined: true });
  });

  router.post('/jobs/:id/fail', async (req, res) => {
    const reason = String(req.body?.error ?? 'the agent failed').slice(0, 2000);
    const failed = await db.get(`
      UPDATE runner_jobs SET status = 'failed', error = ?, finished_at = now()
      WHERE id = ? AND account_id = ? AND generation = ? AND secret_hash = ? AND status = 'claimed'
      RETURNING id
    `, reason, ...fenced(req));
    if (!failed) return res.status(409).json({ error: 'This runner no longer holds the job.' });
    settle(req.params.id, 'reject', new Error(`Your agent could not answer: ${reason}`));
    return res.json({ recorded: true });
  });

  return router;
}

// ── The author's side, signed in: /api/account/runners ──

export function accountRunnersRouter() {
  const router = Router();
  router.get('/', async (req, res) => {
    res.json(await db.all(`
      SELECT id, name, agents, created_at AS "createdAt", last_seen_at AS "lastSeenAt"
      FROM runner_devices WHERE account_id = ? AND revoked_at IS NULL ORDER BY created_at
    `, req.account.id));
  });
  // Whether this account's requests have an agent to answer them: the page says so when they do not.
  router.get('/status', async (req, res) => {
    const { waitingForRunner } = await import('./routes/generatedDrafts.js');
    const { connected } = await db.get(
      'SELECT count(*)::int AS connected FROM runner_devices WHERE account_id = ? AND revoked_at IS NULL', req.account.id,
    );
    res.json({ connected, online: runnerOnline(req.account.id), waiting: await waitingForRunner(req.account.id) });
  });
  router.post('/approve', async (req, res) => {
    const code = String(req.body?.userCode ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(.{4})(.{4})$/, '$1-$2');
    const approved = await db.get(`
      UPDATE runner_pairings SET account_id = ?, approved_at = now()
      WHERE user_code = ? AND approved_at IS NULL AND expires_at > now()
      RETURNING name
    `, req.account.id, code);
    if (!approved) return res.status(404).json({ error: 'That code is not waiting to be approved. Check it, or start pairing again in Contesora Desk.' });
    return res.json({ approved: true, name: approved.name });
  });
  router.delete('/:id', async (req, res) => {
    const { changes } = await db.run(
      'UPDATE runner_devices SET revoked_at = now() WHERE id = ? AND account_id = ? AND revoked_at IS NULL',
      req.params.id, req.account.id,
    );
    return res.json({ revoked: changes });
  });
  return router;
}
