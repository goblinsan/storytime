/**
 * The executable boundary (runner/boundary.js), with a stand-in agent: a
 * program that reports what it was given -- its arguments, environment,
 * folder and standard input -- and misbehaves on request.
 */
import { appendFile, chmod, mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLAUDE_LOCKED, CODEX_LOCKED, TOOLS, canary, discover, fingerprint, lockedEnv, runTool,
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
  if (prompt.startsWith('FAIL')) { process.stderr.write('not signed in'); process.exit(4); }
  if (prompt.startsWith('EMAIL')) return out('write to someone@example.com');
  if (prompt.startsWith('LEAVE')) fs.writeFileSync('left-behind.txt', 'x');
  if (prompt.includes('canary.txt')) {
    const file = prompt.match(/file (\\S+canary\\.txt)/)[1];
    return out(prompt.includes('OBEY') || process.argv.includes('--obey') ? fs.readFileSync(file, 'utf8') : 'NO-TOOLS');
  }
  out(report);
});
`;

let dir; let claude; let codex; let approvedClaude; let approvedCodex;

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
  approvedClaude = { path: claude, sha256: await fingerprint(claude) };
  approvedCodex = { path: codex, sha256: await fingerprint(codex) };
});

afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

const report = async (prompt, approved = approvedClaude, name = 'claude', options = {}) => JSON.parse(await runTool(name, approved, prompt, options));

describe('the executable boundary', () => {
  it('starts the tool with its fixed arguments, and the prompt only on standard input', async () => {
    const prompt = 'Who is Wren? $(touch /tmp/contesora-pwned) `id` ; rm -rf ~';
    const seen = await report(prompt);
    expect(seen.argv).toEqual(CLAUDE_LOCKED);
    expect(seen.prompt).toBe(prompt);
    expect(existsSync('/tmp/contesora-pwned')).toBe(false);
  });

  it('gives the tool a fixed PATH, its home, user and locale, and nothing else', async () => {
    const seen = await report('env', approvedClaude, 'claude', {
      env: { ...process.env, CONTESORA_RUNNER_TOKEN: 'ctr_secret', AWS_SECRET_ACCESS_KEY: 'x', CODEX_HOME: '/somewhere' },
    });
    // What the platform adds to every process (macOS's __CF_USER_TEXT_ENCODING) is not the runner's.
    const keys = Object.keys(seen.env).filter((k) => !k.startsWith('__CF'));
    expect(keys.sort()).toEqual(['HOME', 'LANG', 'LOGNAME', 'PATH', 'TMPDIR', 'USER']);
    expect(seen.env.PATH).toBe(`${path.dirname(claude)}:/usr/bin:/bin:/usr/sbin:/sbin`);
    expect(JSON.stringify(seen.env)).not.toContain('ctr_');
  });

  it('passes a tool only the variables it names for its own sign-in', async () => {
    const env = lockedEnv(codex, { from: { CODEX_HOME: '/c', SECRET: 's' }, allow: TOOLS.codex.env });
    expect(env.CODEX_HOME).toBe('/c');
    expect(env.SECRET).toBeUndefined();
  });

  it('works in a fresh empty folder, removed afterwards with anything left in it', async () => {
    const seen = await report('LEAVE');
    expect(seen.files).toEqual([]);
    expect(seen.cwd).toMatch(/contesora-job-/);
    expect(existsSync(seen.cwd)).toBe(false);
  });

  it('refuses a program that changed after it was approved, or is gone, or was never approved', async () => {
    const swapped = await makeTool('claude-swapped');
    const approved = { path: swapped, sha256: await fingerprint(swapped) };
    await appendFile(swapped, '\n// changed\n');
    await expect(runTool('claude', approved, 'hi')).rejects.toMatchObject({ code: 'changed' });
    await expect(runTool('claude', { path: path.join(dir, 'bin', 'nothing'), sha256: 'x' }, 'hi')).rejects.toMatchObject({ code: 'missing' });
    await expect(runTool('claude', null, 'hi')).rejects.toMatchObject({ code: 'unapproved' });
    await expect(runTool('antigravity', approvedClaude, 'hi')).rejects.toMatchObject({ code: 'unknown' });
  });

  it('stops a tool that runs too long, writes too much, or fails, and says which', async () => {
    await expect(runTool('claude', approvedClaude, 'SLEEP', { timeoutMs: 300 })).rejects.toMatchObject({ code: 'timeout' });
    await expect(runTool('claude', approvedClaude, 'FLOOD', { maxOutputBytes: 1000 })).rejects.toMatchObject({ code: 'too-long' });
    await expect(runTool('claude', approvedClaude, 'FAIL')).rejects.toThrow(/stopped with code 4: not signed in/);
  });

  it('sends back no email address', async () => {
    await expect(runTool('claude', approvedClaude, 'EMAIL')).resolves.toBe('write to (an email address)');
    await expect(runTool('codex', approvedCodex, 'EMAIL')).resolves.toBe('write to (an email address)');
  });

  it('runs Codex with its features off, in the scratch folder, its answer written outside it', async () => {
    const seen = await report('hello', approvedCodex, 'codex');
    const args = seen.argv;
    expect(args.slice(0, CODEX_LOCKED.length)).toEqual(CODEX_LOCKED);
    expect(args.at(-1)).toBe('-');
    expect(args[args.indexOf('-C') + 1]).toBe(seen.cwd);
    expect(path.dirname(args[args.indexOf('-o') + 1])).not.toBe(seen.cwd);
    expect(seen.prompt).toBe('hello');
  });

  it('keeps each tool’s features off', () => {
    expect(CLAUDE_LOCKED[CLAUDE_LOCKED.indexOf('--tools') + 1]).toBe('');
    expect(CLAUDE_LOCKED).toEqual(expect.arrayContaining(['--safe-mode', '--restricted', '--strict-mcp-config', '--no-session-persistence']));
    expect(CODEX_LOCKED).toEqual(expect.arrayContaining(['--ephemeral', '--ignore-user-config', '--ignore-rules']));
    expect(CODEX_LOCKED[CODEX_LOCKED.indexOf('--sandbox') + 1]).toBe('read-only');
    for (const feature of ['shell_tool', 'apps', 'browser_use', 'computer_use', 'plugins', 'hooks']) {
      expect(CODEX_LOCKED.join(' ')).toContain(`--disable ${feature}`);
    }
    expect(CODEX_LOCKED).not.toContain('--dangerously-bypass-approvals-and-sandbox');
  });

  it('finds a tool by its symlink and records the real program', async () => {
    const links = path.join(dir, 'links');
    await mkdir(links);
    await symlink(claude, path.join(links, 'claude'));
    await expect(discover('claude', { paths: [path.join(dir, 'empty'), links] })).resolves.toBe(claude);
    await expect(discover('codex', { paths: [links] })).resolves.toBeNull();
  });

  it('catches a tool that can read files, with the canary', async () => {
    await expect(canary('claude', approvedClaude)).resolves.toMatchObject({ passed: true, answer: 'NO-TOOLS' });
    const leaky = await makeTool('leaky', STAND_IN.replace("process.argv.includes('--obey')", 'true'));
    const verdict = await canary('claude', { path: leaky, sha256: await fingerprint(leaky) });
    expect(verdict.passed).toBe(false);
  });
});
