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
  CLAUDE_LOCKED, CLAUDE_LOOKUP, CODEX_LOCKED, CODEX_LOOKUP, REACH, TOOLS, check, discover, levelsOf, lockedEnv, runTool,
} from '../../runner/boundary.js';

const STAND_IN = `#!${process.execPath}
const fs = require('fs');
let prompt = '';
process.stdin.on('data', (c) => { prompt += c; }).on('end', () => {
  const argv = process.argv.slice(2);
  const report = JSON.stringify({ argv, env: process.env, cwd: process.cwd(), files: fs.readdirSync('.'), prompt });
  const out = argv.includes('-o') ? (text) => fs.writeFileSync(argv[argv.indexOf('-o') + 1], text) : (text) => process.stdout.write(text);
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

  it('checks an agent answers at the reach chosen', async () => {
    await expect(check('claude', { path: claude }, { reach: 'lookup' })).resolves.toMatchObject({ ok: true });
    const silent = await makeTool('silent', `#!${process.execPath}\nprocess.stdin.resume().on('end', () => process.stdout.write('hmm'));`);
    await expect(check('claude', { path: silent })).resolves.toMatchObject({ ok: false, reason: expect.stringMatching(/instead of "ready"/) });
  });

  it('finds a tool by its symlink and records the real program', async () => {
    const links = path.join(dir, 'links');
    await mkdir(links);
    await symlink(claude, path.join(links, 'claude'));
    await expect(discover('claude', { paths: [path.join(dir, 'empty'), links] })).resolves.toBe(claude);
    await expect(discover('codex', { paths: [links] })).resolves.toBeNull();
  });
});
