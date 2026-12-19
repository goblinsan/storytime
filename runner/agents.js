/**
 * The agents a runner can answer with (docs/agent-runner.md).
 *
 * An agent here is a function from a claimed job to its output text. The
 * prompt comes from the site, and on a shared universe it carries other
 * people's writing, so it is treated as untrusted: the agent is started with
 * no tools, no MCP servers, none of the author's customizations (CLAUDE.md,
 * memory, skills, hooks), no saved session, in an empty scratch directory
 * that is removed afterwards. It can only read the prompt and write an answer.
 *
 * This is the command-line runner's quick path: Claude Code, unpinned. Contesora
 * Desk runs every tool through runner/boundary.js, which pins the program by hash
 * and scrubs its environment too.
 *
 * The second agent asks the Claude API itself, for an answering service the
 * operator runs for someone who has no agent of their own. It has nothing to
 * lock down: one message goes in, with no tools, and the answer comes out. It
 * spends the operator's money, so it counts what it spends and stops at a ceiling.
 */
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { CLAUDE_LOCKED, failureWords } from './boundary.js';

export { CLAUDE_LOCKED };

const FIFTEEN_MINUTES = 15 * 60_000;

/** Runs `bin args`, the prompt on stdin, in a fresh empty directory; resolves with stdout. */
export async function runLocked(bin, args, prompt, { timeoutMs = FIFTEEN_MINUTES, spawnImpl = spawn } = {}) {
  const scratch = await mkdtemp(path.join(tmpdir(), 'contesora-runner-'));
  try {
    return await new Promise((resolve, reject) => {
      const child = spawnImpl(bin, args, { cwd: scratch, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error(`the agent took longer than ${Math.round(timeoutMs / 60_000)} minutes`));
      }, timeoutMs);
      child.stdout.on('data', (chunk) => { out += chunk; });
      child.stderr.on('data', (chunk) => { err += chunk; });
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(error.code === 'ENOENT' ? new Error(`${bin} is not installed, or not on this computer's PATH`) : error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(out);
        else reject(new Error(`${bin} exited with ${code}: ${failureWords(out, err) || 'no message'}`));
      });
      child.stdin.end(prompt);
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export function claudeAgent({ bin = 'claude', model, timeoutMs, spawnImpl } = {}) {
  const args = [...CLAUDE_LOCKED, ...(model ? ['--model', model] : [])];
  return (job) => runLocked(bin, args, job.prompt, { timeoutMs, spawnImpl });
}

/**
 * What Claude Haiku 5.5 cost on 2026-12-18, in dollars for a million tokens. A
 * request whose prompt is over 100,000 tokens is charged five times as much,
 * for its answer too. These make an estimate: the Console is the bill.
 */
const PRICE_IN = 0.10;
const PRICE_OUT = 0.50;
const LONG_PROMPT_TOKENS = 100_000;
const LONG_PROMPT_TIMES = 5;

/**
 * A number of dollars, from the first place that gives one: an option, the
 * environment, the default. Anything that is not a number is refused, because
 * a ceiling that is not a number would stop nothing.
 */
function dollars(what, ...places) {
  const given = places.find((value) => value !== undefined && value !== null && String(value).trim() !== '');
  const amount = Number(given);
  if (!Number.isFinite(amount) || amount < 0) throw new Error(`${what} must be a number of dollars, zero or more.`);
  return amount;
}

/** The calendar month, in UTC so that it does not depend on where the service runs. */
const monthOf = (date) => date.toISOString().slice(0, 7);

const usageFile = (home) => path.join(home, 'usage.json');
const counted = (month) => Boolean(month)
  && [month.requests, month.tokensIn, month.tokensOut, month.estimatedUsd].every((n) => Number.isFinite(n) && n >= 0);

/**
 * The usage record beside runner.json: for each month, how many requests the
 * API answered, their tokens, and what they are estimated to have cost.
 * Numbers only, never a word of a request or of an answer.
 */
async function readUsage(home) {
  let record = null;
  try {
    record = JSON.parse(await readFile(usageFile(home), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
  }
  // Refused, not begun again: a record that read as nothing spent would lift the ceiling.
  if (!record || typeof record !== 'object' || Array.isArray(record) || !Object.values(record).every(counted)) {
    throw new Error('The record of what has been spent cannot be read, so nothing is answered until it is put right.');
  }
  return record;
}

async function writeUsage(home, record) {
  try {
    await mkdir(home, { recursive: true, mode: 0o700 });
    await writeFile(usageFile(home), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
    await chmod(usageFile(home), 0o600);
  } catch {
    throw new Error('The record of what has been spent cannot be written, so nothing is answered until it can be.');
  }
}

/** What each kind of error from the API means, in words for whoever asked. */
const API_FAILURES = {
  authentication_error: 'The Claude API did not accept the key in ANTHROPIC_API_KEY.',
  billing_error: 'The Claude API reports a billing problem on the account that pays for answers.',
  permission_error: 'The Claude API does not let this key do that.',
  request_too_large: 'This request is too large for the Claude API.',
  rate_limit_error: 'The Claude API is turning requests away for now. Ask again in a few minutes.',
  overloaded_error: 'The Claude API is overloaded. Ask again in a few minutes.',
  api_error: 'The Claude API had a problem of its own. Ask again in a few minutes.',
  timeout_error: 'The Claude API had a problem of its own. Ask again in a few minutes.',
  // A spend limit set in the Console is reported this way, with only the API's wording to tell it from a request it cannot take.
  invalid_request_error: 'The Claude API turned the request down. The Console shows whether the account has reached a spend limit or has no credit left.',
};
const KIND_BY_STATUS = { 400: 'invalid_request_error', 401: 'authentication_error', 402: 'billing_error', 403: 'permission_error', 413: 'request_too_large', 429: 'rate_limit_error', 529: 'overloaded_error' };

/**
 * What to say when the API, or the way to it, fails; null for an error that is
 * not the SDK's. The words are fixed and ours: the site shows them to whoever
 * asked and keeps them with the job, and neither the API's own message nor
 * the SDK's is ours to vouch for there.
 */
function apiFailure(error, Anthropic, model) {
  if (error instanceof Anthropic.CredentialsError) return 'No key for the Claude API was found. Set ANTHROPIC_API_KEY.';
  if (error instanceof Anthropic.APIConnectionError) return 'The Claude API could not be reached, or went quiet part way through an answer.';
  if (error instanceof Anthropic.APIError) {
    // An error sent once the answer has begun carries the stream's status, not its own, so its type is read first.
    const kind = error.type ?? KIND_BY_STATUS[error.status] ?? (error.status >= 500 ? 'api_error' : null);
    if (error.errorCode === 'enforced_spend_limit_reached') return 'The account that pays for answers has reached its spending cap for the month.';
    if (kind === 'not_found_error' || error.status === 404) return `The Claude API has no model called "${model}" for this account.`;
    return API_FAILURES[kind] ?? `The Claude API answered with an error${error.status ? ` (${error.status})` : ''}.`;
  }
  // The SDK's own failure: a connection that dropped part way through an answer.
  if (error instanceof Anthropic.AnthropicError) return 'The connection to the Claude API was lost before the answer was whole.';
  return null;
}

/**
 * Answers with the Claude API (docs/agent-runner.md, "An answering service the
 * operator runs"). `client` is for the tests; without it the SDK's own client
 * is made, which takes its key from ANTHROPIC_API_KEY and is given none here.
 */
export function anthropicAgent({
  model = 'claude-haiku-5-5', client, maxTokens = 16000, home, monthlyLimit, priceIn, priceOut,
  now = () => new Date(), log = () => {},
} = {}) {
  const folder = home ?? process.env.CONTESORA_RUNNER_HOME ?? path.join(homedir(), '.contesora');
  const limit = dollars('The monthly limit', monthlyLimit, process.env.CONTESORA_ANSWER_MONTHLY_USD, 5);
  const perMillionIn = dollars('The price of input', priceIn, process.env.CONTESORA_ANSWER_PRICE_IN, PRICE_IN);
  const perMillionOut = dollars('The price of output', priceOut, process.env.CONTESORA_ANSWER_PRICE_OUT, PRICE_OUT);
  const estimate = (tokensIn, tokensOut) => (tokensIn > LONG_PROMPT_TOKENS ? LONG_PROMPT_TIMES : 1)
    * (tokensIn * perMillionIn + tokensOut * perMillionOut) / 1_000_000;

  // The SDK is loaded here and nowhere else, and only once it is needed:
  // Contesora Desk carries this folder too, and must run without the package.
  let sdk;
  const load = () => (sdk ??= import('@anthropic-ai/sdk').then((loaded) => loaded.default, () => {
    throw new Error('The Anthropic SDK is not installed here. Run `npm install` where the runner lives.');
  }));
  // The SDK's own log is turned off: left on, it prints a piece of an answer when
  // it cannot read one, and ANTHROPIC_LOG can make it print whole requests.
  let made = client;
  const connect = async () => (made ??= new (await load())({ logLevel: 'off' }));

  return async (job) => {
    const month = monthOf(now());
    const record = await readUsage(folder);
    if ((record[month]?.estimatedUsd ?? 0) >= limit) throw new Error("This month's allowance for answers is used up.");
    // Written before asking as well as after: a record that cannot be kept
    // stops the job here, where it has cost nothing.
    await writeUsage(folder, record);

    let stream;
    let message;
    try {
      stream = (await connect()).messages.stream({
        model,
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: job.prompt }],
      });
      message = await stream.finalMessage();
    } catch (error) {
      const Anthropic = await load().catch(() => null);
      const words = Anthropic && apiFailure(error, Anthropic, model);
      if (!words) throw error;
      // For the operator, who can look the request up in the Console. None of it is the request, or the API's own words.
      if (error.status || error.type) {
        log(`the Claude API answered ${[error.status, error.type, error.errorCode].filter(Boolean).join(' ')} (request ${error.requestID ?? stream?.request_id ?? 'unknown'})`);
      }
      throw new Error(words);
    }

    // Counted whatever comes next: a refusal and an answer cut short can be charged for too.
    const { input_tokens: tokensIn, output_tokens: tokensOut } = message.usage;
    const spent = (record[month] ??= { requests: 0, tokensIn: 0, tokensOut: 0, estimatedUsd: 0 });
    spent.requests += 1;
    spent.tokensIn += tokensIn;
    spent.tokensOut += tokensOut;
    spent.estimatedUsd = Math.round((spent.estimatedUsd + estimate(tokensIn, tokensOut)) * 1e6) / 1e6;
    await writeUsage(folder, record);
    log(`${job.label || job.kind || 'a request'}: ${tokensIn} tokens in, ${tokensOut} out; about $${spent.estimatedUsd.toFixed(4)} of $${limit.toFixed(2)} so far this month`);

    if (message.stop_reason === 'refusal') throw new Error('The model declined to answer this request.');
    // A structured answer cut short is worse than none: the site would take the part for the whole.
    if (message.stop_reason === 'max_tokens') throw new Error(`The answer was cut off at the limit of ${maxTokens} tokens.`);
    if (message.stop_reason !== 'end_turn') throw new Error(`The model stopped before its answer was whole (${message.stop_reason}).`);
    // The model may think first, and its thinking comes as blocks of its own: only the text is the answer.
    const answer = message.content.filter((block) => block.type === 'text').map((block) => block.text).join('');
    if (!answer.trim()) throw new Error('The model answered with nothing.');
    return answer;
  };
}

export const AGENTS = {
  claude: { label: 'Claude Code', make: claudeAgent },
  anthropic: { label: 'Claude, through the API', make: anthropicAgent },
};
