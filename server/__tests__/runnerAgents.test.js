/** The runner's agent adapters (runner/agents.js): what the author's own agent is allowed to do. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLAUDE_LOCKED, claudeAgent, runLocked, withoutEmails } from '../../runner/agents.js';

const node = process.execPath;

describe('the runner’s agents', () => {
  it('starts Claude Code with no tools, no MCP, none of the author’s customizations and no saved session', () => {
    expect(CLAUDE_LOCKED).toEqual(expect.arrayContaining(['-p', '--safe-mode', '--restricted', '--strict-mcp-config', '--no-session-persistence']));
    expect(CLAUDE_LOCKED[CLAUDE_LOCKED.indexOf('--tools') + 1]).toBe('');
    expect(CLAUDE_LOCKED).not.toContain('bypassPermissions');
  });

  it('passes the prompt on stdin, in an empty directory that is gone afterwards', async () => {
    const script = "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{const fs=require('fs');process.stdout.write(JSON.stringify({cwd:process.cwd(),files:fs.readdirSync('.'),prompt:s}))})";
    const seen = JSON.parse(await runLocked(node, ['-e', script], 'Who is Wren?'));
    expect(seen.prompt).toBe('Who is Wren?');
    expect(seen.files).toEqual([]);
    expect(seen.cwd).toMatch(/contesora-runner-/);
    expect(existsSync(seen.cwd)).toBe(false);
  });

  it('says so when the agent fails, is missing, or runs too long', async () => {
    await expect(runLocked(node, ['-e', "process.stderr.write('not signed in');process.exit(3)"], '')).rejects.toThrow(/exited with 3: not signed in/);
    await expect(runLocked('contesora-no-such-agent', [], '')).rejects.toThrow(/not installed/);
    await expect(runLocked(node, ['-e', 'setTimeout(()=>{},10000)'], '', { timeoutMs: 200 })).rejects.toThrow(/took longer/);
  });

  it('adds the model the author chose, and nothing else', async () => {
    let seen;
    const spawnImpl = (bin, args, opts) => { seen = { bin, args }; return spawn(node, ['-e', "process.stdout.write('ok')"], opts); };
    await expect(claudeAgent({ model: 'sonnet', spawnImpl })({ prompt: 'x' })).resolves.toBe('ok');
    expect(seen).toEqual({ bin: 'claude', args: [...CLAUDE_LOCKED, '--model', 'sonnet'] });
  });

  it('sends back no email address, even one the agent was coaxed into writing', async () => {
    expect(withoutEmails('{"motivation":"write to wren.salt+maps@example.co.uk or ME@Mail.Example.com"}'))
      .toBe('{"motivation":"write to (an email address) or (an email address)"}');
    expect(withoutEmails('She met him at 4 @ the dock; version 1.2 of the chart.')).toBe('She met him at 4 @ the dock; version 1.2 of the chart.');
    const spawnImpl = (bin, args, opts) => spawn(node, ['-e', "process.stdout.write('signed in as someone@example.com')"], opts);
    await expect(claudeAgent({ spawnImpl })({ prompt: 'who are you?' })).resolves.toBe('signed in as (an email address)');
  });
});
