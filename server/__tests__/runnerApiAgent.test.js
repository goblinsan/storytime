/**
 * The runner's second agent (runner/agents.js): the Claude API, for an answering
 * service the operator runs. Nothing here reaches the network: the API is a
 * stand-in client, or the real SDK handed a fetch of our own.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENTS, anthropicAgent } from '../../runner/agents.js';

const PROMPT = 'Describe Wren Saltmarsh, the cartographer of the Salt Road.';
const ANSWER = 'She counts coastlines, and trusts nothing she has not paced.';
const DECEMBER = () => new Date('2026-12-19T10:00:00Z');
const JANUARY = () => new Date('2027-01-02T10:00:00Z');

/** What the API answers with: its thinking first, as a block of its own, then the words. */
const reply = ({ text = ANSWER, stop = 'end_turn', tokensIn = 1200, tokensOut = 300, content } = {}) => ({
  id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
  content: content ?? [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text }],
  stop_reason: stop, stop_sequence: null, stop_details: null,
  usage: { input_tokens: tokensIn, output_tokens: tokensOut },
});

/** A stand-in for the SDK's client: it keeps what it was asked, and answers with `answer`. */
function standIn(answer = reply()) {
  const asked = [];
  return { asked, messages: { stream(body) { asked.push(body); return { finalMessage: async () => answer }; } } };
}

let home;
const usage = async () => JSON.parse(await readFile(path.join(home, 'usage.json'), 'utf8'));

beforeAll(() => {
  vi.stubGlobal('fetch', () => { throw new Error('a test reached for the network'); });
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'contesora-usage-'));
  // The operator's own settings must not decide what these tests see.
  for (const name of ['CONTESORA_ANSWER_MONTHLY_USD', 'CONTESORA_ANSWER_PRICE_IN', 'CONTESORA_ANSWER_PRICE_OUT']) vi.stubEnv(name, undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

describe('answering through the Claude API', () => {
  it('is an agent the runner knows by name', () => {
    expect(AGENTS.anthropic).toEqual({ label: 'Claude, through the API', make: anthropicAgent });
  });

  it('asks with the prompt as one message and nothing else, and returns the words of the answer', async () => {
    const client = standIn(reply({ content: [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'text', text: 'She counts coastlines, ' },
      { type: 'text', text: 'and trusts nothing she has not paced.' },
    ] }));
    await expect(anthropicAgent({ client, home })({ prompt: PROMPT })).resolves.toBe(ANSWER);
    // No system prompt, no tools, no sampling settings, no thinking setting: exactly this.
    expect(client.asked).toEqual([{ model: 'claude-haiku-5-5', max_tokens: 16000, messages: [{ role: 'user', content: PROMPT }] }]);
  });

  it('asks the model the operator named, for an answer as long as they allow', async () => {
    const client = standIn();
    await anthropicAgent({ client, home, model: 'claude-sonnet-5-5', maxTokens: 4000 })({ prompt: PROMPT });
    expect(client.asked[0]).toMatchObject({ model: 'claude-sonnet-5-5', max_tokens: 4000 });
  });

  it('fails a request the model declines, and an answer that is not whole', async () => {
    const answerWith = (answer) => anthropicAgent({ client: standIn(answer), home, now: DECEMBER })({ prompt: PROMPT });
    await expect(answerWith(reply({ stop: 'refusal', content: [] }))).rejects.toThrow('The model declined to answer this request.');
    await expect(answerWith(reply({ stop: 'max_tokens' }))).rejects.toThrow('The answer was cut off at the limit of 16000 tokens.');
    await expect(answerWith(reply({ stop: 'model_context_window_exceeded' }))).rejects.toThrow(/stopped before its answer was whole/);
    await expect(answerWith(reply({ content: [{ type: 'thinking', thinking: '', signature: 'sig' }] }))).rejects.toThrow('The model answered with nothing.');
    // Each of them may be charged for, so each is counted.
    expect((await usage())['2026-12']).toMatchObject({ requests: 4, tokensIn: 4800, tokensOut: 1200 });
  });
});

describe('what answering costs', () => {
  it('adds each answer to the month it was given in, in a record only its owner can read', async () => {
    const client = standIn();
    await anthropicAgent({ client, home, now: DECEMBER })({ prompt: PROMPT });
    await anthropicAgent({ client, home, now: DECEMBER })({ prompt: PROMPT });
    // 1,200 tokens in at $0.10 a million and 300 out at $0.50 a million, twice.
    expect(await usage()).toEqual({ '2026-12': { requests: 2, tokensIn: 2400, tokensOut: 600, estimatedUsd: 0.00054 } });
    await anthropicAgent({ client, home, now: JANUARY })({ prompt: PROMPT });
    expect(await usage()).toEqual({
      '2026-12': { requests: 2, tokensIn: 2400, tokensOut: 600, estimatedUsd: 0.00054 },
      '2027-01': { requests: 1, tokensIn: 1200, tokensOut: 300, estimatedUsd: 0.00027 },
    });
    expect((await stat(path.join(home, 'usage.json'))).mode & 0o777).toBe(0o600);
  });

  it('counts a prompt of over 100,000 tokens at five times the price', async () => {
    await anthropicAgent({ client: standIn(reply({ tokensIn: 100_000, tokensOut: 1000 })), home, now: DECEMBER })({ prompt: PROMPT });
    expect((await usage())['2026-12'].estimatedUsd).toBe(0.0105);
    await anthropicAgent({ client: standIn(reply({ tokensIn: 150_000, tokensOut: 1000 })), home, now: JANUARY })({ prompt: PROMPT });
    expect((await usage())['2027-01'].estimatedUsd).toBe(0.0775);
  });

  it('takes its prices from the options, or else the environment', async () => {
    vi.stubEnv('CONTESORA_ANSWER_PRICE_IN', '1');
    vi.stubEnv('CONTESORA_ANSWER_PRICE_OUT', '5');
    await anthropicAgent({ client: standIn(), home, now: DECEMBER })({ prompt: PROMPT });
    expect((await usage())['2026-12'].estimatedUsd).toBe(0.0027);
    await anthropicAgent({ client: standIn(), home, now: JANUARY, priceIn: 3, priceOut: 15 })({ prompt: PROMPT });
    expect((await usage())['2027-01'].estimatedUsd).toBe(0.0081);
  });

  it('says what it spent in one line, with the request and the answer in neither the line nor the record', async () => {
    const lines = [];
    const agent = anthropicAgent({ client: standIn(), home, now: DECEMBER, log: (line) => lines.push(line) });
    await agent({ prompt: PROMPT, kind: 'request', label: 'character canon' });
    await agent({ prompt: PROMPT, kind: 'collaborate_ask' });
    expect(lines).toEqual([
      'character canon: 1200 tokens in, 300 out; about $0.0003 of $5.00 so far this month',
      'collaborate_ask: 1200 tokens in, 300 out; about $0.0005 of $5.00 so far this month',
    ]);
    const kept = `${lines.join('\n')}\n${await readFile(path.join(home, 'usage.json'), 'utf8')}`;
    for (const words of [PROMPT, ANSWER, 'Wren', 'Saltmarsh', 'cartographer', 'coastlines', 'paced']) expect(kept).not.toContain(words);
  });
});

describe('the monthly ceiling', () => {
  it('fails a request before asking, once the month has reached it', async () => {
    const client = standIn();
    const agent = (now) => anthropicAgent({ client, home, now, monthlyLimit: 0.0005 });
    await agent(DECEMBER)({ prompt: PROMPT });
    await agent(DECEMBER)({ prompt: PROMPT });
    expect(client.asked).toHaveLength(2);
    // Two answers have cost $0.00054: the third is refused, and the API is not asked.
    await expect(agent(DECEMBER)({ prompt: PROMPT })).rejects.toThrow("This month's allowance for answers is used up.");
    expect(client.asked).toHaveLength(2);
    expect((await usage())['2026-12'].requests).toBe(2);
    // A new month has an allowance of its own.
    await expect(agent(JANUARY)({ prompt: PROMPT })).resolves.toBe(ANSWER);
  });

  it('never asks when the month began at the ceiling, which is 5 dollars unless told otherwise', async () => {
    await writeFile(path.join(home, 'usage.json'), JSON.stringify({ '2026-12': { requests: 9000, tokensIn: 40_000_000, tokensOut: 2_000_000, estimatedUsd: 5 } }));
    const client = standIn();
    await expect(anthropicAgent({ client, home, now: DECEMBER })({ prompt: PROMPT })).rejects.toThrow("This month's allowance for answers is used up.");
    expect(client.asked).toEqual([]);
    // A higher ceiling, from the option or else the environment, lets the month go on.
    await expect(anthropicAgent({ client, home, now: DECEMBER, monthlyLimit: 6 })({ prompt: PROMPT })).resolves.toBe(ANSWER);
    vi.stubEnv('CONTESORA_ANSWER_MONTHLY_USD', '5.5');
    await expect(anthropicAgent({ client, home, now: DECEMBER })({ prompt: PROMPT })).resolves.toBe(ANSWER);
    vi.stubEnv('CONTESORA_ANSWER_MONTHLY_USD', '4');
    await expect(anthropicAgent({ client, home, now: DECEMBER })({ prompt: PROMPT })).rejects.toThrow(/allowance/);
    expect(client.asked).toHaveLength(2);
  });

  it('refuses a ceiling or a price that is not a number, rather than run with none', () => {
    expect(() => anthropicAgent({ home, monthlyLimit: 'lots' })).toThrow('The monthly limit must be a number of dollars, zero or more.');
    expect(() => anthropicAgent({ home, monthlyLimit: -1 })).toThrow(/monthly limit/);
    expect(() => anthropicAgent({ home, priceOut: 'cheap' })).toThrow(/price of output/);
    vi.stubEnv('CONTESORA_ANSWER_MONTHLY_USD', 'five');
    expect(() => anthropicAgent({ home })).toThrow(/monthly limit/);
  });

  it('never asks when its record cannot be read, or cannot be kept', async () => {
    const client = standIn();
    await writeFile(path.join(home, 'usage.json'), '{ "2026-12": { "requests": 1, ');
    await expect(anthropicAgent({ client, home, now: DECEMBER })({ prompt: PROMPT })).rejects.toThrow(/cannot be read/);
    await writeFile(path.join(home, 'usage.json'), JSON.stringify({ '2026-12': { requests: 1, tokensIn: 10, tokensOut: 10, estimatedUsd: 'none' } }));
    await expect(anthropicAgent({ client, home, now: DECEMBER })({ prompt: PROMPT })).rejects.toThrow(/cannot be read/);
    // Nothing to read yet, and nowhere to write: the record's place is a link into a folder that is not there.
    await rm(path.join(home, 'usage.json'));
    await symlink(path.join(home, 'nowhere', 'usage.json'), path.join(home, 'usage.json'));
    await expect(anthropicAgent({ client, home, now: DECEMBER })({ prompt: PROMPT })).rejects.toThrow(/cannot be written/);
    expect(client.asked).toEqual([]);
  });
});

describe('the SDK itself, over a fetch of our own', () => {
  const sse = (events) => events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
  const started = { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', content: [], model: 'claude-haiku-5-5', stop_reason: null, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 1 } } };
  const stream = (events) => () => new Response(sse(events), { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_stream' } });
  const turnedDown = (status, type, message, details) => () => new Response(
    JSON.stringify({ type: 'error', error: { type, message, ...(details ? { details } : {}) }, request_id: 'req_refused' }),
    { status, headers: { 'content-type': 'application/json', 'request-id': 'req_refused' } },
  );

  /** The real client, with a key that is no key, an address that leads nowhere, and our fetch in place of the network. */
  function realClient(respond) {
    const sent = [];
    const client = new Anthropic({
      apiKey: 'no-key-at-all',
      baseURL: 'https://claude-api.test',
      maxRetries: 0,
      fetch: async (url, init) => { sent.push({ url: String(url), body: JSON.parse(init.body) }); return respond(); },
    });
    return { client, sent };
  }

  it('sends what the API documents and reads the answer, its thinking set aside, from the stream', async () => {
    const { client, sent } = realClient(stream([
      started,
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'EqQB' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'ping' },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'She counts coastlines, ' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'and trusts nothing she has not paced.' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 15 } },
      { type: 'message_stop' },
    ]));
    await expect(anthropicAgent({ client, home, now: DECEMBER })({ prompt: PROMPT })).resolves.toBe(ANSWER);
    expect(sent).toEqual([{
      url: 'https://claude-api.test/v1/messages',
      body: { model: 'claude-haiku-5-5', max_tokens: 16000, messages: [{ role: 'user', content: PROMPT }], stream: true },
    }]);
    expect((await usage())['2026-12']).toMatchObject({ requests: 1, tokensIn: 25, tokensOut: 15 });
  });

  it('says in words of its own what went wrong, and gives the operator the request to look up', async () => {
    const lines = [];
    const failing = async (respond) => {
      const { client } = realClient(respond);
      return anthropicAgent({ client, home, now: DECEMBER, log: (line) => lines.push(line) })({ prompt: PROMPT, label: 'character canon' })
        .then(() => 'answered', (error) => error.message);
    };
    expect(await failing(turnedDown(401, 'authentication_error', 'invalid x-api-key'))).toBe('The Claude API did not accept the key in ANTHROPIC_API_KEY.');
    expect(await failing(turnedDown(400, 'invalid_request_error', 'You have reached your specified workspace API usage limits.'))).toMatch(/turned the request down.*a spend limit or has no credit left/);
    expect(await failing(turnedDown(404, 'not_found_error', 'model: claude-haiku-5-5'))).toBe('The Claude API has no model called "claude-haiku-5-5" for this account.');
    expect(await failing(turnedDown(429, 'rate_limit_error', 'Slow down.'))).toMatch(/turning requests away for now/);
    expect(await failing(turnedDown(429, 'rate_limit_error', 'Cap reached.', { error_code: 'enforced_spend_limit_reached' }))).toMatch(/spending cap for the month/);
    expect(await failing(turnedDown(529, 'overloaded_error', 'Overloaded'))).toMatch(/overloaded/);
    expect(await failing(() => new Response('<html>Bad gateway</html>', { status: 502 }))).toMatch(/a problem of its own/);
    expect(await failing(() => { throw new TypeError('fetch failed'); })).toMatch(/could not be reached/);
    // Once an answer has begun, an error arrives inside the stream, or the stream just ends.
    expect(await failing(() => new Response(`${sse([started])}event: error\ndata: {"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } }))).toMatch(/overloaded/);
    expect(await failing(stream([started]))).toMatch(/lost before the answer was whole/);

    expect(lines).toContain('the Claude API answered 401 authentication_error (request req_refused)');
    expect(lines).toContain('the Claude API answered 429 rate_limit_error enforced_spend_limit_reached (request req_refused)');
    // Neither the API's own words, nor the key, nor the request reach the log; and nothing was spent.
    for (const words of ['invalid x-api-key', 'usage limits', 'Slow down', 'no-key-at-all', 'Wren']) expect(lines.join('\n')).not.toContain(words);
    expect(await usage()).toEqual({});
  });
});

describe('loading the SDK', () => {
  afterEach(() => vi.doUnmock('@anthropic-ai/sdk'));

  it('happens only to make a client of its own, which is given no key and told to log nothing', async () => {
    const made = [];
    let loads = 0;
    vi.doMock('@anthropic-ai/sdk', () => {
      loads += 1;
      return { default: class { constructor(...given) { made.push(given); this.messages = standIn().messages; } } };
    });
    await expect(anthropicAgent({ client: standIn(), home })({ prompt: PROMPT })).resolves.toBe(ANSWER);
    expect(loads).toBe(0);
    const own = anthropicAgent({ home });
    await expect(own({ prompt: PROMPT })).resolves.toBe(ANSWER);
    await expect(own({ prompt: PROMPT })).resolves.toBe(ANSWER);
    expect(loads).toBe(1);
    expect(made).toEqual([[{ logLevel: 'off' }]]);
  });
});

describe('the command-line runner', () => {
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'runner', 'cli.js');
  // Paired with a site that is not there: each of these must stop before it would be reached.
  const run = async (args, env) => {
    await writeFile(path.join(home, 'runner.json'), JSON.stringify({ site: 'http://127.0.0.1:9', token: 'ctr_none', email: 'reader@example.com', name: 'Answering service' }));
    return spawnSync(process.execPath, [cli, 'run', ...args], { env: { ...process.env, CONTESORA_RUNNER_HOME: home, ...env }, encoding: 'utf8', timeout: 15_000 });
  };

  it('will not start without the key, and names the variable to set', async () => {
    const stopped = await run(['--agent', 'anthropic'], { ANTHROPIC_API_KEY: '' });
    expect(stopped.status).toBe(1);
    expect(stopped.stderr).toContain('Set ANTHROPIC_API_KEY to the key of the Console workspace kept for answering, then run this again.');
  });

  it('will not start with a monthly limit that is not a number', async () => {
    const stopped = await run(['--agent', 'anthropic', '--monthly-limit', 'lots'], { ANTHROPIC_API_KEY: 'no-key-at-all' });
    expect(stopped.status).toBe(1);
    expect(stopped.stderr).toContain('The monthly limit must be a number of dollars, zero or more.');
  });
});
