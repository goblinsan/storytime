/**
 * The agent runner protocol (docs/agent-runner.md), over real HTTP: the runner
 * core in runner/core.js talking to a running public site, as it will on an
 * author's computer.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 20_000 });

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;
// The public site, whose only agent is the author's runner: nothing here may
// reach the local agent on this machine.
process.env.CONTESORA_PROFILE = 'public';
process.env.CONTESORA_CANON_AGENT = 'off';

let db; let accounts; let runnerModule; let routeModule; let core;
let server; let site; let sweep;
let friend; let stranger; let universe; let character;

const as = (email) => ({ 'cf-access-jwt-assertion': email, 'content-type': 'application/json' });
const api = async (path, { method = 'GET', headers = {}, body } = {}) => {
  const r = await fetch(`${site}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

let pairings = 0;
async function pairAs(email, name = 'Test runner') {
  // Each pairing from its own client, as the pairing routes are rate limited per client.
  const client = { 'content-type': 'application/json', 'cf-connecting-ip': `203.0.113.${(pairings += 1)}` };
  const started = await api('/api/runner/pair', { method: 'POST', headers: client, body: { name } });
  await api('/api/account/runners/approve', { method: 'POST', headers: as(email), body: { userCode: started.body.userCode } });
  const paired = await api('/api/runner/pair/poll', { method: 'POST', headers: client, body: { deviceCode: started.body.deviceCode } });
  if (!paired.body.token) throw new Error(`pairing failed: ${paired.status} ${JSON.stringify(paired.body)}`);
  return paired.body.token;
}

const until = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value || Date.now() > end) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
};

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  accounts = await import('../accounts.js');
  runnerModule = await import('../runner.js');
  routeModule = await import('../agentRoute.js');
  core = await import('../../runner/core.js');
  runnerModule.configureRunner({ claimWindowMs: 1500, jobMaxMs: 15_000 });
  const { NOTICE } = await import('../privacy.js');
  for (const email of ['friend@example.com', 'stranger@example.com', 'later@example.com', 'quiet@example.com']) {
    const a = await accounts.ensureAccount(email);
    await db.run('INSERT INTO consents (account_id, notice_version) VALUES (?, ?) ON CONFLICT DO NOTHING', a.id, NOTICE.version);
  }
  friend = await accounts.accountByEmail('friend@example.com');
  stranger = await accounts.accountByEmail('stranger@example.com');
  const { createApp } = await import('../app.js');
  const app = createApp({ profile: 'public', access: { verify: async (t) => ({ email: t }) } });
  server = app.listen(0);
  site = `http://127.0.0.1:${server.address().port}`;
  const { startRelaySweep } = await import('../routes/generatedDrafts.js');
  sweep = startRelaySweep();
  universe = (await api('/api/stories', { method: 'POST', headers: as('friend@example.com'), body: { title: 'Salt Road', type: 'universe' } })).body.id;
  character = (await api('/api/characters', { method: 'POST', headers: as('friend@example.com'), body: { projectId: universe, name: 'Wren Saltmarsh', role: 'Cartographer' } })).body.id;
});

afterAll(async () => {
  // Background work first: a sweep still querying deadlocks against the truncate below.
  clearInterval(sweep);
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  await new Promise((r) => setTimeout(r, 300));
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  await db.close();
});

describe('pairing', () => {
  it('gives a token once, to the device the signed-in author approved', async () => {
    const started = await api('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: { name: 'Laptop' } });
    expect(started.status).toBe(201);
    expect(started.body.userCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(started.body.verifyUrl).toContain(`pair=${started.body.userCode}`);
    const poll = () => api('/api/runner/pair/poll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: { deviceCode: started.body.deviceCode } });
    expect((await poll()).body.status).toBe('pending');
    expect((await api('/api/account/runners/approve', { method: 'POST', headers: as('friend@example.com'), body: { userCode: 'ZZZZ-ZZZZ' } })).status).toBe(404);
    expect((await api('/api/account/runners/approve', { method: 'POST', headers: as('friend@example.com'), body: { userCode: started.body.userCode.toLowerCase() } })).status).toBe(200);
    const paired = await poll();
    expect(paired.body).toMatchObject({ status: 'paired', email: 'friend@example.com' });
    expect(paired.body.token).toMatch(/^ctr_/);
    expect((await poll()).status).toBe(410);
    const stored = await db.get('SELECT token_hash FROM runner_devices WHERE id = ?', paired.body.deviceId);
    expect(stored.token_hash).not.toContain(paired.body.token);
    const listed = await api('/api/account/runners', { headers: as('friend@example.com') });
    expect(listed.body.map((d) => d.name)).toContain('Laptop');
  });

  it('keeps the token to the runner routes, and a session out of them', async () => {
    const tokenValue = await pairAs('friend@example.com');
    expect((await api('/api/stories', { headers: { authorization: `Bearer ${tokenValue}` } })).status).toBe(401);
    expect((await api('/api/runner/wait?ms=100', { headers: as('friend@example.com') })).status).toBe(401);
    expect((await api('/api/runner/wait?ms=100', { headers: { authorization: `Bearer ${tokenValue}` } })).status).toBe(200);
  });

  it('lets a runner disconnect itself', async () => {
    const tokenValue = await pairAs('friend@example.com', 'Leaving');
    const runner = core.createRunner({ site, token: tokenValue, agent: async () => '' });
    await expect(runner.bye()).resolves.toEqual({ revoked: true });
    expect((await api('/api/runner/wait?ms=100', { headers: { authorization: `Bearer ${tokenValue}` } })).status).toBe(401);
    expect((await api('/api/account/runners', { headers: as('friend@example.com') })).body.map((d) => d.name)).not.toContain('Leaving');
  });

  it('takes the name of whichever agent a runner says it answers with', async () => {
    const tokenValue = await pairAs('friend@example.com', 'Answering service');
    const runner = core.createRunner({ site, token: tokenValue, agent: async () => '' });
    await expect(runner.hello(['anthropic'])).resolves.toMatchObject({ protocol: core.PROTOCOL, email: 'friend@example.com' });
    const listed = (await api('/api/account/runners', { headers: as('friend@example.com') })).body.find((d) => d.name === 'Answering service');
    expect(listed.agents).toEqual(['anthropic']);
  });

  it('stops a revoked runner at once', async () => {
    const tokenValue = await pairAs('friend@example.com', 'Old laptop');
    const device = (await api('/api/account/runners', { headers: as('friend@example.com') })).body.find((d) => d.name === 'Old laptop');
    expect((await api(`/api/account/runners/${device.id}`, { method: 'DELETE', headers: as('friend@example.com') })).body.revoked).toBe(1);
    expect((await api('/api/runner/wait?ms=100', { headers: { authorization: `Bearer ${tokenValue}` } })).status).toBe(401);
  });
});

describe('answering', () => {
  it('answers a request filed on the site with the filer’s own runner, the prompt sent only in the claim', async () => {
    const tokenValue = await pairAs('friend@example.com');
    const prompts = [];
    const runner = core.createRunner({
      site, token: tokenValue, waitMs: 1000,
      agent: async (job) => { prompts.push(job.prompt); return JSON.stringify({ motivation: 'to finish the map', tendencies: 'counts her steps' }); },
    });
    void runner.start().catch(() => {});
    try {
      await until(() => runnerModule.runnerOnline(friend.id));
      const filed = await api('/api/generated-drafts', {
        method: 'POST', headers: as('friend@example.com'),
        body: { projectId: universe, artifactType: 'character_canon_request', payload: { characterId: character, fields: ['motivation', 'tendencies'] } },
      });
      expect(filed.status).toBe(201);
      expect((await db.get('SELECT filed_by FROM generated_drafts WHERE id = ?', filed.body.id)).filed_by).toBe(friend.id);
      const read = await until(async () => {
        const r = await api(`/api/generated-drafts/${filed.body.id}`, { headers: as('friend@example.com') });
        return r.body.payload?.proposed ? r.body : null;
      });
      expect(read.payload.proposed).toEqual({ motivation: 'to finish the map', tendencies: 'counts her steps' });
      expect(prompts[0]).toContain('Wren Saltmarsh');
      const job = await db.get('SELECT * FROM runner_jobs WHERE request_id = ?', filed.body.id);
      expect(job).toMatchObject({ status: 'answered', account_id: friend.id, trusted: false });
      expect(JSON.stringify(job)).not.toContain('Wren Saltmarsh');
    } finally {
      runner.stop();
    }
  });

  it('shows a runner nothing of another account’s work, and refuses it the claim', async () => {
    const strangerToken = await pairAs('stranger@example.com');
    const answer = routeModule.withRunner({ accountId: friend.id, universeId: universe, kind: 'test', label: 'private' }, () => runnerModule.remoteAgent('secret prompt', routeModule.currentRoute()));
    answer.catch(() => {});
    const job = await until(() => db.get("SELECT id FROM runner_jobs WHERE label = 'private' AND status = 'open'"));
    const waited = await api('/api/runner/wait?ms=200', { headers: { authorization: `Bearer ${strangerToken}` } });
    expect(waited.body.jobs.map((j) => j.id)).not.toContain(job.id);
    expect((await api(`/api/runner/jobs/${job.id}/claim`, { method: 'POST', headers: { authorization: `Bearer ${strangerToken}` } })).status).toBe(404);
    await expect(answer).rejects.toThrow(/isn't running/);
  });

  it('lets one of two racing runners claim a job, and refuses a lapsed runner’s answer', async () => {
    const a = await pairAs('friend@example.com', 'A');
    const b = await pairAs('friend@example.com', 'B');
    const answer = routeModule.withRunner({ accountId: friend.id, universeId: universe, kind: 'test', label: 'race' }, () => runnerModule.remoteAgent('race prompt', routeModule.currentRoute()));
    const job = await until(() => db.get("SELECT id FROM runner_jobs WHERE label = 'race' AND status = 'open'"));
    const claim = (t) => api(`/api/runner/jobs/${job.id}/claim`, { method: 'POST', headers: { authorization: `Bearer ${t}` } });
    const [first, second] = await Promise.all([claim(a), claim(b)]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const winner = first.status === 200 ? first : second;
    const loserToken = first.status === 200 ? b : a;
    const winnerToken = first.status === 200 ? a : b;
    expect(winner.body.prompt).toBe('race prompt');

    // The winner's lease lapses; the other runner takes the job over.
    await db.run("UPDATE runner_jobs SET lease_until = now() - interval '1 second' WHERE id = ?", job.id);
    const takeover = await claim(loserToken);
    expect(takeover.status).toBe(200);
    expect(takeover.body.generation).toBe(winner.body.generation + 1);
    const stale = await api(`/api/runner/jobs/${job.id}/answer`, {
      method: 'POST', headers: { authorization: `Bearer ${winnerToken}`, 'content-type': 'application/json' },
      body: { generation: winner.body.generation, secret: winner.body.secret, output: 'stale answer' },
    });
    expect(stale.status).toBe(409);
    const heartbeat = await api(`/api/runner/jobs/${job.id}/heartbeat`, {
      method: 'POST', headers: { authorization: `Bearer ${winnerToken}`, 'content-type': 'application/json' },
      body: { generation: winner.body.generation, secret: winner.body.secret },
    });
    expect(heartbeat.status).toBe(409);
    const fresh = await api(`/api/runner/jobs/${job.id}/answer`, {
      method: 'POST', headers: { authorization: `Bearer ${loserToken}`, 'content-type': 'application/json' },
      body: { generation: takeover.body.generation, secret: takeover.body.secret, output: 'fresh answer' },
    });
    expect(fresh.status).toBe(200);
    await expect(answer).resolves.toBe('fresh answer');
  });

  it('holds a request filed while its author’s runner is away, and delivers it when the runner connects', async () => {
    const later = await accounts.accountByEmail('later@example.com');
    const own = (await api('/api/stories', { method: 'POST', headers: as('later@example.com'), body: { title: 'Later', type: 'universe' } })).body.id;
    const who = (await api('/api/characters', { method: 'POST', headers: as('later@example.com'), body: { projectId: own, name: 'Ossian Late' } })).body.id;
    const filed = await api('/api/generated-drafts', {
      method: 'POST', headers: as('later@example.com'),
      body: { projectId: own, artifactType: 'character_canon_request', payload: { characterId: who, fields: ['motivation'] } },
    });
    await new Promise((r) => setTimeout(r, 600));
    expect(await db.get('SELECT 1 AS open FROM runner_jobs WHERE request_id = ?', filed.body.id)).toBeNull();
    expect(runnerModule.runnerOnline(later.id)).toBe(false);
    // The page is told why nothing is happening.
    expect((await api('/api/account/runners/status', { headers: as('later@example.com') })).body).toEqual({ connected: 0, online: false, waiting: 1 });
    expect((await api('/api/account/runners/status', { headers: as('stranger@example.com') })).body.waiting).toBe(0);

    const tokenValue = await pairAs('later@example.com');
    const runner = core.createRunner({ site, token: tokenValue, waitMs: 1000, agent: async () => JSON.stringify({ motivation: 'to be on time' }) });
    void runner.start().catch(() => {});
    try {
      const read = await until(async () => {
        const r = await api(`/api/generated-drafts/${filed.body.id}`, { headers: as('later@example.com') });
        return r.body.payload?.proposed ? r.body : null;
      });
      expect(read.payload.proposed).toEqual({ motivation: 'to be on time' });
      expect((await api('/api/account/runners/status', { headers: as('later@example.com') })).body).toMatchObject({ connected: 1, online: true, waiting: 0 });
    } finally {
      runner.stop();
    }
  });
});

describe('Collaborate, relayed', () => {
  let runner; let reply; const jobs = [];
  const collect = async (first, email) => {
    let answer = first;
    while (answer.status === 202) answer = await api(`/api/collaborate/pending/${answer.body.pending}`, { headers: as(email) });
    return answer;
  };

  beforeAll(async () => {
    const relay = await import('../conversationRelay.js');
    relay.configureConversationRelay({ holdMs: 300 });
    runner = core.createRunner({
      site, token: await pairAs('friend@example.com', 'Collaborate'), waitMs: 1000,
      agent: async (job) => { jobs.push(job); return reply(job); },
    });
    reply = () => '{}';
    void runner.start().catch(() => {});
    await until(() => runnerModule.runnerOnline(friend.id));
  });
  afterAll(() => runner?.stop());

  it('answers a question with the asker\u2019s own agent, collected by the page', async () => {
    reply = () => 'She counts coastlines, and trusts nothing she has not paced.';
    const asked = await api('/api/collaborate/ask', {
      method: 'POST', headers: as('friend@example.com'),
      body: { kind: 'character', id: character, thread: [], question: 'What drives her?' },
    });
    expect(asked.status).toBe(202);
    expect(asked.body.pending).toEqual(expect.any(String));
    const answer = await collect(asked, 'friend@example.com');
    expect(answer).toEqual({ status: 200, body: { answer: 'She counts coastlines, and trusts nothing she has not paced.' } });
    const job = jobs.at(-1);
    expect(job.kind).toBe('collaborate_ask');
    expect(job.prompt).toContain('Wren Saltmarsh');
    expect(job.prompt).toContain('What drives her?');
  });

  it('offers new records from the conversation', async () => {
    reply = () => JSON.stringify({ records: [{ kind: 'character', name: 'Ada Saltmarsh', brief: 'Her older sister, a pilot.' }] });
    const answer = await collect(await api('/api/collaborate/propose-records', {
      method: 'POST', headers: as('friend@example.com'),
      body: { kind: 'character', id: character, thread: [{ role: 'author', text: 'She has a sister.' }] },
    }), 'friend@example.com');
    expect(answer.status).toBe(200);
    expect(answer.body.records.map((r) => r.name)).toEqual(['Ada Saltmarsh']);
  });

  it('plans changes, and files each as a request by the person who asked', async () => {
    const arc = (await api('/api/arcs', { method: 'POST', headers: as('friend@example.com'), body: { projectId: universe, title: 'The Coast Survey' } })).body;
    reply = (job) => (job.kind === 'collaborate_propose-changes'
      ? JSON.stringify({ changes: [{ act: 0, fields: ['throughline'], instruction: 'Make the survey the spine of it.' }] })
      : '{}');
    const answer = await collect(await api('/api/collaborate/propose-changes', {
      method: 'POST', headers: as('friend@example.com'),
      body: { kind: 'arc', id: arc.id, thread: [{ role: 'author', text: 'It is really about the survey.' }] },
    }), 'friend@example.com');
    expect(answer.status).toBe(200);
    expect(answer.body.asked).toHaveLength(1);
    const [requestId] = answer.body.asked[0].requests;
    expect((await db.get('SELECT filed_by FROM generated_drafts WHERE id = ?', requestId)).filed_by).toBe(friend.id);
  });

  it('keeps a conversation, its answer and its ties to the account that asked', async () => {
    const own = (await api('/api/stories', { method: 'POST', headers: as('stranger@example.com'), body: { title: 'Elsewhere', type: 'universe' } })).body.id;
    const theirs = (await api('/api/characters', { method: 'POST', headers: as('stranger@example.com'), body: { projectId: own, name: 'Private Person' } })).body.id;
    expect((await api('/api/collaborate/ask', {
      method: 'POST', headers: as('stranger@example.com'), body: { kind: 'character', id: character, question: 'Tell me everything.' },
    })).status).toBe(404);

    reply = () => 'An answer for the friend only.';
    const asked = await api('/api/collaborate/ask', {
      method: 'POST', headers: as('friend@example.com'), body: { kind: 'character', id: character, question: 'And her fears?' },
    });
    expect((await api(`/api/collaborate/pending/${asked.body.pending}`, { headers: as('stranger@example.com') })).status).toBe(404);
    expect((await collect(asked, 'friend@example.com')).status).toBe(200);

    // A tie to a person in another universe is dropped, not made.
    const made = (await api('/api/characters', { method: 'POST', headers: as('friend@example.com'), body: { projectId: universe, name: 'Ada Saltmarsh' } })).body.id;
    const wrote = await api('/api/collaborate/write', {
      method: 'POST', headers: as('friend@example.com'),
      body: { records: [{ kind: 'character', id: made, name: 'Ada Saltmarsh', ties: [{ kind: 'sibling', toId: theirs, toType: 'character' }] }] },
    });
    expect(wrote.status).toBe(200);
    expect(wrote.body.tied).toBe(0);
    expect(await db.get('SELECT 1 AS tie FROM canon_relationships WHERE target_entity_id = ?', theirs)).toBeNull();
    expect((await db.get('SELECT count(*)::int AS n FROM generated_drafts WHERE filed_by = ? AND payload->>\'characterId\' = ?', friend.id, made)).n).toBeGreaterThan(0);
    // And a record from another universe cannot be written into at all.
    expect((await api('/api/collaborate/write', {
      method: 'POST', headers: as('friend@example.com'), body: { records: [{ kind: 'character', id: theirs, name: 'Private Person' }] },
    })).status).toBe(404);
  });

  it('says at once when the asker\u2019s agent is not running', async () => {
    const own = (await api('/api/stories', { method: 'POST', headers: as('quiet@example.com'), body: { title: 'Quiet', type: 'universe' } })).body.id;
    const who = (await api('/api/characters', { method: 'POST', headers: as('quiet@example.com'), body: { projectId: own, name: 'Nobody Asked' } })).body.id;
    const asked = await api('/api/collaborate/ask', {
      method: 'POST', headers: as('quiet@example.com'), body: { kind: 'character', id: who, question: 'Anyone there?' },
    });
    expect(asked.status).toBe(503);
    expect(asked.body).toMatchObject({ agent: 'not-running', error: expect.stringMatching(/isn't running/) });
  });
});

describe('declining', () => {
  it('tells the author at once when their computer does not answer for that universe', async () => {
    const tokenValue = await pairAs('friend@example.com', 'Choosy');
    const agentRan = [];
    const runner = core.createRunner({
      site, token: tokenValue, waitMs: 1000,
      accepts: (handle) => (handle.universeId === universe ? 'Contesora Desk is not answering for Salt Road' : true),
      agent: async (job) => { agentRan.push(job); return 'never'; },
    });
    void runner.start().catch(() => {});
    try {
      await until(() => runnerModule.runnerOnline(friend.id));
      const started = Date.now();
      const answer = routeModule.withRunner({ accountId: friend.id, universeId: universe, kind: 'test', label: 'declined' },
        () => runnerModule.remoteAgent('a prompt nobody should see', routeModule.currentRoute()));
      await expect(answer).rejects.toThrow(/did not answer: Contesora Desk is not answering for Salt Road/);
      expect(Date.now() - started).toBeLessThan(1400);
      expect(agentRan).toEqual([]);
      expect((await db.get("SELECT status, error FROM runner_jobs WHERE label = 'declined'"))).toEqual({ status: 'failed', error: 'declined: Contesora Desk is not answering for Salt Road' });
    } finally {
      runner.stop();
    }
  });
});
