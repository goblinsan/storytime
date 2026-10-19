/**
 * How a runner starts the author's own agent (runner/boundary.js): at the
 * reach the author chose, with a stand-in agent -- a program that reports what
 * it was given (its arguments, environment, folder and standard input) and
 * misbehaves on request.
 */
import { appendFile, chmod, mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLAUDE_LOCKED, CLAUDE_LOOKUP, CLAUDE_LOOKUP_TOOLS, CODEX_DRAW, CODEX_LOCKED, CODEX_LOOKUP, REACH, TOOLS, check, codexSignIn, discover, levelsOf, lockedEnv, runTool,
} from '../../runner/boundary.js';
import { standInCodex } from './support/standInCodex.js';

const STAND_IN = `#!${process.execPath}
const fs = require('fs');
let prompt = '';
process.stdin.on('data', (c) => { prompt += c; }).on('end', () => {
  const argv = process.argv.slice(2);
  const report = JSON.stringify({ argv, env: process.env, cwd: process.cwd(), files: fs.readdirSync('.'), prompt });
  // Structured output, as Claude Code gives it when handed structured input.
  const structured = argv.includes('--input-format');
  const out = argv.includes('-o') ? (text) => fs.writeFileSync(argv[argv.indexOf('-o') + 1], text)
    : structured ? (text) => process.stdout.write(JSON.stringify({ type: 'system' }) + '\\n' + JSON.stringify({ type: 'result', is_error: false, result: text }) + '\\n')
      : (text) => process.stdout.write(text);
  // Claude Code says why it failed on its standard output, and nothing on its errors.
  const asked = structured ? JSON.parse(prompt).message.content.at(-1).text : prompt;
  const fail = (text) => process.stdout.write(structured ? JSON.stringify({ type: 'system' }) + '\\n' + JSON.stringify({ type: 'result', is_error: true, result: text }) + '\\n' : text, () => process.exit(1));
  if (asked.startsWith('EXPIRED')) return fail('Failed to authenticate: OAuth session expired and could not be refreshed');
  if (asked.startsWith('OVERLOADED')) return fail('The model is overloaded. Try again later.');
  // As Codex says it, refused for want of a sign-in.
  if (asked.startsWith('UNAUTHORIZED')) return process.stderr.write('ERROR: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header', () => process.exit(1));
  if (prompt.startsWith('SLEEP')) return setTimeout(() => {}, 60_000);
  if (prompt.startsWith('FLOOD')) return process.stdout.write('x'.repeat(2_000_000));
  if (prompt.startsWith('FAIL')) { process.stderr.write('something broke'); process.exit(4); }
  if (prompt.startsWith('SIGNIN')) { process.stdout.write('Not logged in · Please run /login'); process.exit(1); }
  if (prompt.includes('Reply with exactly one word: ready')) return out('ready');
  if (prompt.startsWith('LEAVE')) fs.writeFileSync('left-behind.txt', 'x');
  out(report);
});
`;

let dir; let claude; let codex;

const makeTool = async (name, body = STAND_IN) => {
  const file = path.join(dir, 'bin', name);
  await writeFile(file, body);
  await chmod(file, 0o755);
  return file;
};

beforeAll(async () => {
  dir = await realpath(await mkdtemp(path.join(tmpdir(), 'boundary-test-')));
  await mkdir(path.join(dir, 'bin'));
  claude = await makeTool('claude');
  codex = await makeTool('codex');
});

afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

const report = async (prompt, name = 'claude', options = {}) => JSON.parse(await runTool(name, { path: name === 'codex' ? codex : claude }, prompt, options));

describe('what each agent offers', () => {
  it('holds Claude Code and Codex to answer only or look things up, and leaves full tools to the author', () => {
    expect(levelsOf('claude')).toEqual(['answer', 'lookup']);
    expect(levelsOf('codex')).toEqual(['answer', 'lookup']);
    expect(Object.keys(REACH)).toEqual(['answer', 'lookup', 'full']);
    for (const name of Object.keys(TOOLS)) expect(TOOLS[name].levels.full).toBeNull();
  });

  it('offers nothing for Antigravity and Grok, which can only be given full tools, and says why', () => {
    for (const name of ['antigravity', 'grok']) {
      expect(levelsOf(name)).toEqual([]);
      expect(TOOLS[name].why).toMatch(/can only be given full tools/);
    }
  });

  it('takes everything away but the prompt and the answer at answer only', () => {
    expect(CLAUDE_LOCKED[CLAUDE_LOCKED.indexOf('--tools') + 1]).toBe('');
    expect(CLAUDE_LOCKED).toEqual(expect.arrayContaining(['--safe-mode', '--restricted', '--strict-mcp-config', '--no-session-persistence']));
    expect(CODEX_LOCKED[CODEX_LOCKED.indexOf('--sandbox') + 1]).toBe('read-only');
    for (const feature of ['shell_tool', 'apps', 'browser_use', 'computer_use', 'plugins', 'hooks']) {
      expect(CODEX_LOCKED.join(' ')).toContain(`--disable ${feature}`);
    }
  });

  it('gives reading and research tools, and nothing that writes, at look things up', () => {
    const tools = CLAUDE_LOOKUP[CLAUDE_LOOKUP.indexOf('--tools') + 1].split(',');
    expect(tools.sort()).toEqual(['Glob', 'Grep', 'Read', 'WebFetch', 'WebSearch']);
    expect(CLAUDE_LOOKUP[CLAUDE_LOOKUP.indexOf('--allowedTools') + 1]).toBe(CLAUDE_LOOKUP[CLAUDE_LOOKUP.indexOf('--tools') + 1]);
    expect(CLAUDE_LOOKUP.join(' ')).not.toMatch(/bypassPermissions|dangerously|Bash|Write|Edit/);
    expect(CODEX_LOOKUP[CODEX_LOOKUP.indexOf('--sandbox') + 1]).toBe('read-only');
    expect(CODEX_LOOKUP.join(' ')).not.toMatch(/dangerously|danger-full-access|workspace-write/);
  });
});

describe('drawing, for Inspiration', () => {
  it('gives Codex its image tool and the code mode it runs through, and nothing more than answer only gives it', async () => {
    const pairs = (args) => args.flatMap((a, i) => (a === '--disable' ? [] : args[i - 1] === '--disable' ? [`--disable ${a}`] : [a]));
    // Its events as JSON, so the run's name can be read: that is all it adds.
    expect(pairs(CODEX_DRAW).filter((a) => a !== '--json')).toEqual(pairs(CODEX_LOCKED).filter((a) => a !== '--disable image_generation' && a !== '--disable code_mode_host'));
    expect(CODEX_DRAW).toContain('--json');
    const seen = await report('draw', 'codex', { reach: 'draw' });
    expect(seen.argv.slice(0, CODEX_DRAW.length)).toEqual(CODEX_DRAW);
  });

  it('is not a reach the author chooses, and no other agent can be asked to draw', async () => {
    expect(levelsOf('codex')).not.toContain('draw');
    await expect(runTool('claude', { path: claude }, 'draw', { reach: 'draw' })).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('tells how Codex is signed in without asking a model, and passes on nothing it printed', async () => {
    const said = async (signin) => codexSignIn({ path: standInCodex(path.join(dir, `signin-${signin}`), { signin }).path });
    expect(await said('chatgpt')).toBe('chatgpt');
    expect(await said('api-key')).toBe('api-key');
    expect(await said('signed-out')).toBe('signed-out');
    expect(await codexSignIn({ path: path.join(dir, 'no-such-codex') })).toBe('unknown');
    expect(await codexSignIn(null)).toBe('unknown');
  });
});

describe('running an agent', () => {
  it('starts it with the arguments for the reach chosen, and the prompt only on standard input', async () => {
    const prompt = 'Who is Wren? $(touch /tmp/contesora-pwned) `id` ; rm -rf ~';
    expect((await report(prompt)).argv).toEqual(CLAUDE_LOCKED);
    const looking = await report(prompt, 'claude', { reach: 'lookup', model: 'sonnet' });
    expect(looking.argv).toEqual([...CLAUDE_LOOKUP, '--model', 'sonnet']);
    expect(looking.prompt).toBe(prompt);
    expect(existsSync('/tmp/contesora-pwned')).toBe(false);
  });

  it('refuses a reach the tool cannot be held to', async () => {
    await expect(runTool('claude', { path: claude }, 'hi', { reach: 'full' })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(runTool('grok', { path: claude }, 'hi', { reach: 'lookup' })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(runTool('nobody', { path: claude }, 'hi')).rejects.toMatchObject({ code: 'unknown' });
    await expect(runTool('claude', null, 'hi')).rejects.toMatchObject({ code: 'unapproved' });
    await expect(runTool('claude', { path: path.join(dir, 'bin', 'gone') }, 'hi')).rejects.toMatchObject({ code: 'missing' });
  });

  it('keeps running a tool after it is updated: nothing needs approving again', async () => {
    const updated = await makeTool('claude-updated');
    await appendFile(updated, '\n// a new version\n');
    await expect(check('claude', { path: updated })).resolves.toMatchObject({ ok: true });
  });

  it('gives it a small environment of its own, and a fresh folder removed afterwards', async () => {
    const seen = await report('LEAVE', 'claude', { env: { ...process.env, CONTESORA_DESK_TOKEN: 'secret', CODEX_HOME: '/c' } });
    const keys = Object.keys(seen.env).filter((k) => !k.startsWith('__CF'));
    expect(keys.sort()).toEqual(['HOME', 'LANG', 'LOGNAME', 'PATH', 'TMPDIR', 'USER']);
    expect(seen.env.PATH).toBe(`${path.dirname(claude)}:/usr/bin:/bin:/usr/sbin:/sbin`);
    expect(seen.files).toEqual([]);
    expect(existsSync(seen.cwd)).toBe(false);
    expect(lockedEnv(codex, { from: { CODEX_HOME: '/c', SECRET: 's' }, allow: TOOLS.codex.env })).toMatchObject({ CODEX_HOME: '/c' });
  });

  it('runs Codex in its folder, with its answer written outside it', async () => {
    for (const reach of ['answer', 'lookup']) {
      const seen = await report('hello', 'codex', { reach });
      const args = seen.argv;
      expect(args.slice(0, (reach === 'answer' ? CODEX_LOCKED : CODEX_LOOKUP).length)).toEqual(reach === 'answer' ? CODEX_LOCKED : CODEX_LOOKUP);
      expect(args.at(-1)).toBe('-');
      expect(args[args.indexOf('-C') + 1]).toBe(seen.cwd);
      expect(path.dirname(args[args.indexOf('-o') + 1])).not.toBe(seen.cwd);
    }
  });

  it('stops one that runs too long, writes too much, fails or is not signed in, and says which', async () => {
    await expect(runTool('claude', { path: claude }, 'SLEEP', { timeoutMs: 300 })).rejects.toMatchObject({ code: 'timeout' });
    await expect(runTool('claude', { path: claude }, 'FLOOD', { maxOutputBytes: 1000 })).rejects.toMatchObject({ code: 'too-long' });
    await expect(runTool('claude', { path: claude }, 'FAIL')).rejects.toThrow(/stopped with code 4: something broke/);
    await expect(runTool('claude', { path: claude }, 'SIGNIN')).rejects.toThrow(/not signed in/);
  });

  it('stops an agent when whoever asked stops waiting, and says it was stopped', async () => {
    const stop = new AbortController();
    const started = Date.now();
    const running = runTool('claude', { path: claude }, 'SLEEP', { signal: stop.signal, timeoutMs: 30_000 });
    setTimeout(() => stop.abort(), 200);
    await expect(running).rejects.toMatchObject({ code: 'stopped', message: 'Claude Code was stopped before it answered.' });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('says why an agent failed when it says so only on its standard output, and how to sign in again', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    for (const pictures of [[], [{ bytes: png, mediaType: 'image/png' }]]) {
      await expect(runTool('claude', { path: claude }, 'EXPIRED', { pictures }))
        .rejects.toMatchObject({ code: 'signin', message: expect.stringContaining('sign-in has expired. To sign in again, run "claude auth login" in a terminal.') });
      await expect(runTool('claude', { path: claude }, 'OVERLOADED', { pictures }))
        .rejects.toThrow('Claude Code stopped with code 1: The model is overloaded. Try again later.');
    }
    await expect(runTool('codex', { path: codex }, 'UNAUTHORIZED')).rejects.toMatchObject({ code: 'signin', message: expect.stringContaining('run "codex login"') });
  });

  it('checks an agent answers at the reach chosen', async () => {
    await expect(check('claude', { path: claude }, { reach: 'lookup' })).resolves.toMatchObject({ ok: true });
    const silent = await makeTool('silent', `#!${process.execPath}\nprocess.stdin.resume().on('end', () => process.stdout.write('hmm'));`);
    await expect(check('claude', { path: silent })).resolves.toMatchObject({ ok: false, reason: expect.stringMatching(/instead of "ready"/) });
  });

  it('shows Codex a picture as a file in its folder, attached before the prompt', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const seen = await report('What is this?', 'codex', { pictures: [{ bytes: png, mediaType: 'image/png' }] });
    expect(seen.files).toContain('picture-1.png');
    const at = seen.argv.indexOf(`--image=${path.join(seen.cwd, 'picture-1.png')}`);
    expect(at).toBeGreaterThan(-1);
    expect(seen.argv.at(-1)).toBe('-');
    expect(at).toBeLessThan(seen.argv.length - 1);
    expect(seen.prompt).toBe('What is this?');
  });

  it('shows Claude Code a picture as an image in structured input, and reads its structured answer', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const seen = await report('What is this?', 'claude', { pictures: [{ bytes: png, mediaType: 'image/png' }] });
    expect(seen.argv).toEqual(expect.arrayContaining(['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']));
    expect(seen.argv).not.toContain('text');
    const sent = JSON.parse(seen.prompt);
    expect(sent.message.content[0]).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } });
    expect(sent.message.content.at(-1)).toEqual({ type: 'text', text: 'What is this?' });
  });

  it('hands the universe\'s tools to an agent that may look things up, and never to one that may only answer', async () => {
    const reporter = await makeTool('claude-reporter', `#!${process.execPath}
const fs = require('fs');
process.stdin.resume().on('end', () => {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--mcp-config');
  const mcp = at >= 0 ? JSON.parse(fs.readFileSync(argv[at + 1], 'utf8')) : null;
  const tokenFile = mcp ? mcp.mcpServers.contesora.args[2] : null;
  process.stdout.write(JSON.stringify({ argv, mcp, tokenFile, tokenMode: tokenFile ? (fs.statSync(tokenFile).mode & 0o777) : null, token: tokenFile ? JSON.parse(fs.readFileSync(tokenFile, 'utf8')) : null }));
});
`);
    const lookup = { command: '/usr/local/bin/node', script: '/app/server/mcpUniverse.js', origin: 'http://127.0.0.1:4000', token: 'launch-token', env: { ELECTRON_RUN_AS_NODE: '1' } };
    const seen = JSON.parse(await runTool('claude', { path: reporter }, 'q', { reach: 'lookup', lookup }));
    expect(seen.argv[seen.argv.indexOf('--allowedTools') + 1]).toBe(`${CLAUDE_LOOKUP_TOOLS},mcp__contesora`);
    expect(seen.argv).toContain('--strict-mcp-config');
    expect(seen.mcp.mcpServers.contesora).toMatchObject({ type: 'stdio', command: '/usr/local/bin/node', env: { ELECTRON_RUN_AS_NODE: '1' } });
    expect(seen.mcp.mcpServers.contesora.args.slice(0, 2)).toEqual(['/app/server/mcpUniverse.js', '--config']);
    expect(seen.token).toEqual({ origin: 'http://127.0.0.1:4000', token: 'launch-token' });
    expect(seen.tokenMode).toBe(0o600);
    expect(seen.argv.join(' ')).not.toContain('launch-token');
    expect(existsSync(seen.tokenFile)).toBe(false);
    const answering = JSON.parse(await runTool('claude', { path: reporter }, 'q', { reach: 'answer', lookup }));
    expect(answering.argv).toEqual(CLAUDE_LOCKED);
    expect(answering.mcp).toBeNull();
    const codexSeen = await report('q', 'codex', { reach: 'lookup', lookup });
    const overrides = codexSeen.argv.filter((a) => a.startsWith('mcp_servers.contesora.'));
    expect(overrides).toEqual([
      'mcp_servers.contesora.command="/usr/local/bin/node"',
      expect.stringMatching(/^mcp_servers\.contesora\.args=\["\/app\/server\/mcpUniverse\.js","--config",".+contesora-lookup\.json"\]$/),
      'mcp_servers.contesora.env={ ELECTRON_RUN_AS_NODE = "1" }',
    ]);
    expect(codexSeen.argv.join(' ')).not.toContain('launch-token');
    expect((await report('q', 'codex', { reach: 'answer', lookup })).argv.some((a) => a.startsWith('mcp_servers'))).toBe(false);
  });

  it('finds a tool by its symlink and records the real program', async () => {
    const links = path.join(dir, 'links');
    await mkdir(links);
    await symlink(claude, path.join(links, 'claude'));
    await expect(discover('claude', { paths: [path.join(dir, 'empty'), links] })).resolves.toBe(claude);
    await expect(discover('codex', { paths: [links] })).resolves.toBeNull();
  });
});
