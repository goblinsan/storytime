/**
 * The runner core: what runs on an author's own computer (docs/agent-runner.md).
 *
 * It waits on the site for handles, claims each one, runs the author's agent
 * on the prompt the claim returns, renews its lease while the agent works, and
 * answers -- or reports the failure. It knows nothing about any particular
 * agent: `agent` is a function from a claimed job to the agent's output text.
 * Contesora Desk and the command-line runner both use this; so do the tests.
 *
 * No dependencies: Node's own fetch.
 */

export const PROTOCOL = 1;

export class RunnerError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

/**
 * `accepts(handle)` (may be async) decides whether this runner answers a job at all (Desk's
 * per-universe choice); a job it will not answer is declined at once, with the
 * reason it returns, so the author is told instead of left waiting.
 */
export function createRunner({
  site, token, agent, log = () => {}, fetchImpl = globalThis.fetch, waitMs = 50_000,
  accepts = () => true, onEvent = () => {},
}) {
  const base = site.replace(/\/+$/, '');
  let running = false;
  let stopped = false;
  let waiting = null;
  let current = null;

  async function call(method, path, body, { signal } = {}) {
    const response = await fetchImpl(`${base}/api/runner${path}`, {
      method,
      signal,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new RunnerError(data.error ?? `the site answered ${response.status}`, response.status);
    return data;
  }

  async function hello(agents = []) {
    return call('POST', '/hello', { protocol: PROTOCOL, agents });
  }

  /** Revokes this runner's own token on the site. */
  async function bye() {
    return call('POST', '/bye', {});
  }

  async function work(handle) {
    const verdict = await accepts(handle);
    if (verdict !== true) {
      const reason = typeof verdict === 'string' ? verdict : 'this computer does not answer for that universe';
      await call('POST', `/jobs/${encodeURIComponent(handle.id)}/decline`, { reason }).catch(() => {});
      log(`declined ${handle.label || handle.kind}: ${reason}`);
      onEvent({ type: 'declined', handle, reason });
      return null;
    }
    let claim;
    try {
      claim = await call('POST', `/jobs/${encodeURIComponent(handle.id)}/claim`);
    } catch (error) {
      if ([404, 409, 410, 403].includes(error.status)) { log(`skipped ${handle.label || handle.kind}: ${error.message}`); return null; }
      throw error;
    }
    const fence = { generation: claim.generation, secret: claim.secret };
    let lost = false;
    const beat = setInterval(() => {
      call('POST', `/jobs/${claim.id}/heartbeat`, fence).catch((error) => {
        if (error.status === 409) { lost = true; log(`lost ${claim.label || claim.kind}: ${error.message}`); }
      });
    }, Math.max(5_000, (claim.limits?.leaseSeconds ?? 90) * 1000 / 3));
    current = claim;
    onEvent({ type: 'answering', handle });
    log(`answering ${claim.label || claim.kind}${handle.universeTitle ? ` in ${handle.universeTitle}` : ''}`);
    try {
      const output = await agent(claim);
      if (lost) return null;
      await call('POST', `/jobs/${claim.id}/answer`, { ...fence, output: String(output) });
      log(`answered ${claim.label || claim.kind}`);
      onEvent({ type: 'answered', handle });
      return 'answered';
    } catch (error) {
      if (!lost) await call('POST', `/jobs/${claim.id}/fail`, { ...fence, error: String(error.message ?? error).slice(0, 2000) }).catch(() => {});
      log(`could not answer ${claim.label || claim.kind}: ${error.message ?? error}`);
      onEvent({ type: 'failed', handle, reason: String(error.message ?? error) });
      return 'failed';
    } finally {
      clearInterval(beat);
      current = null;
    }
  }

  /** One wait, and the work it brings. Returns how many jobs were handled. */
  async function once() {
    waiting = new AbortController();
    let jobs;
    try {
      ({ jobs = [] } = await call('GET', `/wait?ms=${waitMs}`, undefined, { signal: waiting.signal }));
    } finally {
      waiting = null;
    }
    let handled = 0;
    for (const handle of jobs) {
      if (stopped) break;
      if (await work(handle)) handled += 1;
    }
    return handled;
  }

  /** Stops taking work: the wait in flight is abandoned and nothing more is claimed. A job already claimed finishes. */
  function stop() {
    stopped = true;
    running = false;
    waiting?.abort();
  }

  async function start() {
    stopped = false;
    running = true;
    let backoff = 1_000;
    while (running) {
      try {
        await once();
        backoff = 1_000;
        onEvent({ type: 'connected' });
      } catch (error) {
        if (!running) break;
        if (error.status === 401) { log(error.message); running = false; throw error; }
        onEvent({ type: 'offline', reason: String(error.message ?? error) });
        log(`the site could not be reached (${error.message}); trying again`);
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
  }

  return { hello, bye, once, start, stop, get current() { return current; } };
}

/** Pairing by device code: returns the code to show, and a promise of the token. */
export async function pair({ site, name, fetchImpl = globalThis.fetch }) {
  const base = site.replace(/\/+$/, '');
  const post = async (path, body) => {
    const r = await fetchImpl(`${base}/api/runner${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new RunnerError(data.error ?? `the site answered ${r.status}`, r.status);
    return data;
  };
  const started = await post('/pair', { name });
  const collected = (async () => {
    const until = Date.now() + started.expiresIn * 1000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, started.interval * 1000));
      const answer = await post('/pair/poll', { deviceCode: started.deviceCode });
      if (answer.status === 'paired') return answer;
    }
    throw new RunnerError('The pairing code expired before it was approved.', 410);
  })();
  return { userCode: started.userCode, verifyUrl: started.verifyUrl, collected };
}
