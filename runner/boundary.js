/**
 * How a runner starts the author's own agent (docs/contesora-desk-intent.md):
 * at the reach the author chose for it.
 *
 * - *answer only*: it sees the request and writes an answer; no tools, no
 *   plugins, none of the author's customizations, no saved session.
 * - *look things up*: it can also read and search, the web included, but not
 *   change anything on the computer.
 * - *full tools*: it runs as it does when the author drives it themselves.
 *   Its arguments are the author's to add (docs/desk-first-version-plan.md,
 *   decision 7); until then no tool offers it.
 *
 * A tool offers only the levels it can actually be held to. Antigravity and
 * Grok have no way to switch their tools off or narrow them when run headless,
 * so they offer only full tools.
 *
 * Every run: the program found by name and started directly, never through a
 * shell; the request on standard input (or as the argument, for a tool that
 * takes it no other way); a fresh working folder, removed afterwards; a small
 * environment of its own; a time limit and an output cap.
 *
 * Pure Node, no dependencies: the server inside Desk, Desk itself and the
 * command-line runner all use it (server/__tests__/runnerBoundary.test.js).
 */
import { spawn } from 'node:child_process';
import { access, constants, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import path from 'node:path';

export class BoundaryError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

/** The levels of reach, in order, with what each means for the author. */
export const REACH = {
  answer: { label: 'Answer only', note: 'It sees the request and writes an answer. Nothing else.' },
  lookup: { label: 'Look things up', note: 'It can also read and search, the web included, but not change anything on your Mac.' },
  full: { label: 'Full tools', note: 'It works as it does when you use it yourself.' },
};

/** Claude Code with everything taken away but the prompt and the answer. */
export const CLAUDE_LOCKED = [
  '-p',
  '--safe-mode',
  '--restricted',
  '--tools', '',
  '--strict-mcp-config',
  '--no-session-persistence',
  '--output-format', 'text',
];

/** Claude Code's reading and research tools, and no others; granted in advance, as there is nobody to ask. */
export const CLAUDE_LOOKUP_TOOLS = 'Read,Grep,Glob,WebSearch,WebFetch';
export const CLAUDE_LOOKUP = [
  '-p',
  '--tools', CLAUDE_LOOKUP_TOOLS,
  '--allowedTools', CLAUDE_LOOKUP_TOOLS,
  '--strict-mcp-config',
  '--no-session-persistence',
  '--output-format', 'text',
];

const CODEX_ALWAYS = ['exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--color', 'never'];

/** Codex with a read-only sandbox, no shell, no apps, browser, plugins, hooks or web search, no saved session. */
export const CODEX_LOCKED = [
  ...CODEX_ALWAYS,
  '--sandbox', 'read-only',
  '-c', 'web_search=disabled',
  ...['shell_tool', 'apps', 'browser_use', 'browser_use_external', 'computer_use', 'image_generation',
    'in_app_browser', 'plugins', 'remote_plugin', 'multi_agent', 'hooks', 'goals', 'code_mode_host',
    'skill_search', 'shell_snapshot'].flatMap((feature) => ['--disable', feature]),
];

/** Codex in its read-only sandbox, with its shell and web search: it can read and research, and write nothing. */
export const CODEX_LOOKUP = [...CODEX_ALWAYS, '--sandbox', 'read-only'];

/**
 * Codex drawing pictures (server/codexDraw.js): a read-only sandbox, its image tool and
 * nothing else: no shell, apps, browser, plugins, hooks or web search. Code mode stays on,
 * because the image tool runs through it (with it off, Codex reports the tool as disabled;
 * found 2026-10-19). Its events come out as JSON, the first naming the run, and the
 * pictures it draws are kept in a folder named after the run.
 */
export const CODEX_DRAW = [
  ...CODEX_ALWAYS,
  '--json',
  '--sandbox', 'read-only',
  '-c', 'web_search=disabled',
  ...['shell_tool', 'apps', 'browser_use', 'browser_use_external', 'computer_use',
    'in_app_browser', 'plugins', 'remote_plugin', 'multi_agent', 'hooks', 'goals',
    'skill_search', 'shell_snapshot'].flatMap((feature) => ['--disable', feature]),
];

const withModel = (flag, model) => (model ? [flag, model] : []);
const codexTail = ({ scratch, answerFile, model }) => [...withModel('--model', model), '-C', scratch, '-o', answerFile, '-'];

/**
 * The universe, as read-only tools (server/mcpUniverse.js), for an agent that
 * may look things up: the MCP server named "contesora". Claude reads it from
 * an MCP config file and is allowed its tools in advance; Codex takes it as
 * config overrides. Its address and token are in a file only the author can
 * read, never on the command line.
 */
export const LOOKUP_SERVER = 'contesora';
const claudeLookup = ({ model, mcp }) => [
  '-p',
  '--tools', CLAUDE_LOOKUP_TOOLS,
  '--allowedTools', mcp ? `${CLAUDE_LOOKUP_TOOLS},mcp__${LOOKUP_SERVER}` : CLAUDE_LOOKUP_TOOLS,
  ...(mcp ? ['--mcp-config', mcp.claudeFile] : []),
  '--strict-mcp-config',
  '--no-session-persistence',
  '--output-format', 'text',
  ...withModel('--model', model),
];
const codexMcp = (mcp) => (mcp ? [
  '-c', `mcp_servers.${LOOKUP_SERVER}.command=${JSON.stringify(mcp.command)}`,
  '-c', `mcp_servers.${LOOKUP_SERVER}.args=${JSON.stringify([mcp.script, '--config', mcp.tokenFile])}`,
  '-c', `mcp_servers.${LOOKUP_SERVER}.env={ ${Object.entries(mcp.env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')} }`,
] : []);

/**
 * The agents a runner can answer with, and the argument list for each level
 * it offers. Nothing from a request reaches the arguments but the folders the
 * runner made (and the request itself, for a tool that takes it only as an argument).
 */
export const TOOLS = {
  claude: {
    label: 'Claude Code',
    command: 'claude',
    signIn: 'claude auth login',
    prompt: 'stdin',
    answer: 'stdout',
    levels: {
      answer: ({ model }) => [...CLAUDE_LOCKED, ...withModel('--model', model)],
      lookup: claudeLookup,
      full: null,
    },
    install: 'https://claude.com/claude-code',
  },
  codex: {
    label: 'Codex',
    command: 'codex',
    signIn: 'codex login',
    prompt: 'stdin',
    answer: 'file',
    env: ['CODEX_HOME'],
    levels: {
      answer: (ctx) => [...CODEX_LOCKED, ...codexTail(ctx)],
      lookup: (ctx) => [...CODEX_LOOKUP, ...codexMcp(ctx.mcp), ...codexTail(ctx)],
      full: null,
      // Not a reach the author chooses: how Codex draws pictures, whatever agent answers.
      draw: (ctx) => [...CODEX_DRAW, ...codexTail(ctx)],
    },
    install: 'https://developers.openai.com/codex/cli',
  },
  antigravity: {
    label: 'Antigravity',
    command: 'agy',
    prompt: 'argument',
    answer: 'stdout',
    levels: { answer: null, lookup: null, full: null },
    install: 'https://antigravity.google/docs/cli/',
    why: 'Antigravity cannot switch its tools off or narrow them when it runs on its own, so it can only be given full tools.',
  },
  grok: {
    label: 'Grok',
    command: 'grok',
    prompt: 'argument',
    answer: 'stdout',
    levels: { answer: null, lookup: null, full: null },
    install: 'https://docs.x.ai/build/overview',
    why: 'Grok cannot switch its tools off or narrow them when it runs on its own, so it can only be given full tools.',
  },
};

/** The levels a tool can be held to, in order. */
export const levelsOf = (name) => Object.keys(REACH).filter((level) => typeof TOOLS[name]?.levels[level] === 'function');

/** Where an agent installed by a package manager or its own installer usually lives. */
export const searchPaths = (home = homedir()) => [
  '/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local/bin'), path.join(home, '.claude/local'),
  path.join(home, '.grok/bin'), path.join(home, 'bin'), '/usr/bin',
];

/** The absolute, symlink-resolved path of a tool's command, or null. */
export async function discover(name, { paths = searchPaths() } = {}) {
  const tool = TOOLS[name];
  if (!tool) return null;
  for (const dir of paths) {
    const candidate = path.join(dir, tool.command);
    try {
      await access(candidate, constants.X_OK);
      return await realpath(candidate);
    } catch { /* not here */ }
  }
  return null;
}

/** The environment a tool gets: a PATH that finds it and the system's tools, its home, user and locale. */
export function lockedEnv(toolPath, { home = homedir(), from = process.env, allow = [] } = {}) {
  const user = (() => { try { return userInfo().username; } catch { return from.USER ?? ''; } })();
  const env = {
    PATH: [path.dirname(toolPath), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
    HOME: home,
    USER: user,
    LOGNAME: user,
    LANG: 'en_US.UTF-8',
    TMPDIR: tmpdir(),
  };
  for (const key of allow) if (from[key]) env[key] = from[key];
  return env;
}

/**
 * Pictures handed to an agent with its request, so it can see what the author
 * is looking at. Codex attaches image files (--image=, one value each, so the
 * trailing "-" stays the prompt). Claude Code takes them as image blocks in
 * structured input and then answers in structured output, from which the
 * answer is read. Each picture is { path, bytes, mediaType }.
 */
export function withPictures(name, args, prompt, pictures = []) {
  const plain = { args, input: prompt, read: (out) => out };
  if (!pictures.length) return plain;
  if (name === 'codex') {
    const images = pictures.map((p) => `--image=${p.path}`);
    const at = args.lastIndexOf('-');
    return { ...plain, args: at >= 0 ? [...args.slice(0, at), ...images, ...args.slice(at)] : [...args, ...images] };
  }
  if (name === 'claude') {
    const kept = [];
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '--output-format' || args[i] === '--input-format') { i += 1; continue; }
      if (args[i] !== '--verbose') kept.push(args[i]);
    }
    const content = [
      ...pictures.map((p) => ({ type: 'image', source: { type: 'base64', media_type: p.mediaType, data: p.bytes.toString('base64') } })),
      { type: 'text', text: prompt },
    ];
    return {
      args: [...kept, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
      input: `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`,
      read: readStructuredAnswer,
    };
  }
  return plain;
}

/** The events in Claude Code's structured output, one JSON object a line. */
const eventsIn = (out) => String(out).split('\n').map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter((e) => e && typeof e === 'object');
const assistantText = (events) => events.filter((e) => e.type === 'assistant')
  .flatMap((e) => e.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');

/** The answer in Claude Code's structured output: its result, or its last words if it gave none. */
export function readStructuredAnswer(out) {
  const events = eventsIn(out);
  if (!events.length) return String(out);
  const result = events.filter((e) => e.type === 'result').at(-1);
  if (result?.is_error) throw new BoundaryError(`Claude Code stopped: ${String(result.result ?? result.subtype ?? 'no message').slice(0, 300)}`, 'exit');
  if (typeof result?.result === 'string') return result.result;
  return assistantText(events);
}

/**
 * How the agents say they are not signed in, or that their sign-in has
 * expired: Claude Code says it failed to authenticate, Codex that it was
 * refused as unauthorized. Read only from an agent that has failed.
 */
export const SIGNED_OUT = /not logged in|not signed in|\/login|log in|sign in|failed to authenticate|authentication_failed|session expired|could not be refreshed|invalid api key|401 unauthorized|missing bearer/i;

/**
 * What an agent said as it failed, from both its outputs. Claude Code says why
 * on its standard output and nothing on its errors, inside its structured
 * output when it was given structured input.
 */
export function failureWords(out, err, structured = false) {
  const events = structured ? eventsIn(out) : [];
  const result = events.filter((e) => e.type === 'result').at(-1);
  const said = !structured ? String(out) : typeof result?.result === 'string' ? result.result : assistantText(events);
  return [String(err).trim().slice(-400), said.trim().slice(-400)].filter(Boolean).join('\n');
}

/** What to tell the author when their agent is not signed in. */
const signInAgain = (tool) => `${tool.label} is not signed in, or its sign-in has expired. ${tool.signIn
  ? `To sign in again, run "${tool.signIn}" in a terminal.` : 'Run it once in a terminal and sign in.'}`;

/** The biggest request passed as an argument; macOS limits a command line to about a megabyte. */
export const ARGUMENT_LIMIT = 200_000;
const FIFTEEN_MINUTES = 15 * 60_000;
const ONE_MEGABYTE = 1024 * 1024;

/**
 * Runs a tool on one request at the given reach; resolves with the answer.
 * `chosen` is { path } as Desk found it. `lookup`, for any reach but answer
 * only, is the universe's tools: { command, script, origin, token, env }.
 */
export async function runTool(name, chosen, prompt, {
  reach = 'answer', model, lookup = null, timeoutMs = FIFTEEN_MINUTES, maxOutputBytes = ONE_MEGABYTE, spawnImpl = spawn, env: from = process.env,
  pictures = [], signal = null, onOutput = null,
} = {}) {
  const tool = TOOLS[name];
  if (!tool) throw new BoundaryError(`No agent called "${name}".`, 'unknown');
  const argsFor = tool.levels[reach];
  if (typeof argsFor !== 'function') {
    throw new BoundaryError(`${tool.label} cannot be given "${REACH[reach]?.label ?? reach}" here.`, 'unavailable');
  }
  if (!chosen?.path) throw new BoundaryError(`${tool.label} is not set up in Contesora Desk.`, 'unapproved');
  try {
    await access(chosen.path, constants.X_OK);
  } catch {
    throw new BoundaryError(`${tool.label} is no longer at ${chosen.path}.`, 'missing');
  }
  if (tool.prompt === 'argument' && Buffer.byteLength(prompt) > ARGUMENT_LIMIT) {
    throw new BoundaryError(`This request is too long to hand to ${tool.label}, which takes a request only as a command-line argument.`, 'too-long');
  }

  // Real paths (macOS's temporary folder is behind a symlink), so what the tool is told is where it is.
  const scratch = await realpath(await mkdtemp(path.join(tmpdir(), 'contesora-job-')));
  // The answer file sits outside the folder the tool works in.
  const answers = await realpath(await mkdtemp(path.join(tmpdir(), 'contesora-answer-')));
  const answerFile = path.join(answers, 'answer.txt');
  try {
    let mcp = null;
    if (lookup && reach !== 'answer') {
      const tokenFile = path.join(answers, 'contesora-lookup.json');
      await writeFile(tokenFile, JSON.stringify({ origin: lookup.origin, token: lookup.token }), { mode: 0o600 });
      const args = [lookup.script, '--config', tokenFile];
      const claudeFile = path.join(answers, 'mcp.json');
      await writeFile(claudeFile, JSON.stringify({ mcpServers: { [LOOKUP_SERVER]: { type: 'stdio', command: lookup.command, args, env: lookup.env ?? {} } } }), { mode: 0o600 });
      mcp = { command: lookup.command, script: lookup.script, tokenFile, claudeFile, env: lookup.env ?? {} };
    }
    // What the author is looking at, copied into the tool's own folder.
    const shown = [];
    for (const [i, picture] of pictures.entries()) {
      const file = path.join(scratch, `picture-${i + 1}.${/png/.test(picture.mediaType) ? 'png' : /webp/.test(picture.mediaType) ? 'webp' : 'jpg'}`);
      await writeFile(file, picture.bytes);
      shown.push({ ...picture, path: file });
    }
    const run = withPictures(name, argsFor({ scratch, answerFile, model, prompt, mcp }), prompt, shown);
    const stdout = await new Promise((resolve, reject) => {
      const child = spawnImpl(chosen.path, run.args, {
        cwd: scratch, env: lockedEnv(chosen.path, { from, allow: tool.env ?? [] }), shell: false, stdio: ['pipe', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      let done = false;
      const stop = (error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 5_000).unref?.();
        reject(error);
      };
      const timer = setTimeout(() => stop(new BoundaryError(`${tool.label} took longer than ${Math.round(timeoutMs / 60_000)} minutes.`, 'timeout')), timeoutMs);
      // Whoever asked has stopped waiting: the tool stops too, rather than answering nobody.
      const abort = () => stop(new BoundaryError(`${tool.label} was stopped before it answered.`, 'stopped'));
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort, { once: true });
      child.stdout.on('data', (chunk) => {
        out += chunk;
        if (Buffer.byteLength(out) > maxOutputBytes) stop(new BoundaryError(`${tool.label} wrote more than an answer may be.`, 'too-long'));
      });
      child.stderr.on('data', (chunk) => { if (err.length < 64_000) err += chunk; });
      child.on('error', (error) => stop(error));
      child.on('close', (code) => {
        signal?.removeEventListener('abort', abort);
        if (done) return;
        done = true;
        clearTimeout(timer);
        const said = code === 0 ? '' : failureWords(out, err, run.args.includes('stream-json'));
        if (code === 0) resolve(out);
        else if (SIGNED_OUT.test(said)) reject(new BoundaryError(signInAgain(tool), 'signin'));
        else reject(new BoundaryError(`${tool.label} stopped with code ${code}: ${said || 'no message'}`, 'exit'));
      });
      child.stdin.on('error', () => {});
      child.stdin.end(tool.prompt === 'stdin' ? run.input : '');
    });
    // What the tool wrote as it worked, for a caller that reads its events (Codex drawing names its run there).
    onOutput?.(stdout);
    const answer = tool.answer === 'file' ? await readFile(answerFile, 'utf8').catch(() => '') : run.read(stdout);
    if (Buffer.byteLength(answer) > maxOutputBytes) throw new BoundaryError(`${tool.label} wrote more than an answer may be.`, 'too-long');
    if (!answer.trim()) throw new BoundaryError(`${tool.label} answered with nothing.`, 'empty');
    return answer.trim();
  } finally {
    await rm(scratch, { recursive: true, force: true });
    await rm(answers, { recursive: true, force: true });
  }
}

/**
 * How Codex is signed in, from `codex login status`, which asks no model: "chatgpt",
 * "api-key", "signed-out", or "unknown" when it cannot be told. Nothing it prints is
 * passed on, so no account detail or key leaves here.
 */
export async function codexSignIn(chosen, { spawnImpl = spawn, env: from = process.env, timeoutMs = 15_000 } = {}) {
  if (!chosen?.path) return 'unknown';
  return new Promise((resolve) => {
    let said = '';
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; clearTimeout(timer); resolve(value); } };
    let child;
    try {
      child = spawnImpl(chosen.path, ['login', 'status'], { env: lockedEnv(chosen.path, { from, allow: TOOLS.codex.env }), shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      done('unknown');
      return;
    }
    const timer = setTimeout(() => { child.kill('SIGKILL'); done('unknown'); }, timeoutMs);
    const hear = (chunk) => { if (said.length < 4_000) said += chunk; };
    child.stdout.on('data', hear);
    child.stderr.on('data', hear);
    child.on('error', () => done('unknown'));
    child.on('close', (code) => {
      if (/not logged in|not signed in/i.test(said)) done('signed-out');
      else if (code === 0 && /chatgpt/i.test(said)) done('chatgpt');
      else if (code === 0 && /api key/i.test(said)) done('api-key');
      else done(code === 0 ? 'unknown' : 'signed-out');
    });
  });
}

/** Whether a tool answers at all at that reach: signed in, working, and printing its answer. */
export async function check(name, chosen, options = {}) {
  const started = Date.now();
  try {
    const answer = await runTool(name, chosen, 'Reply with exactly one word: ready', { timeoutMs: 3 * 60_000, ...options });
    const ok = /\bready\b/i.test(answer);
    return { ok, ms: Date.now() - started, reason: ok ? null : `It answered "${answer.slice(0, 80)}" instead of "ready".` };
  } catch (error) {
    return { ok: false, ms: Date.now() - started, reason: error.message };
  }
}
