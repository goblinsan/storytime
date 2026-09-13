/**
 * How the agent is started when it answers for Contesora.
 *
 * With its tools, so a question like "pull the chapter and review it" can be
 * answered by fetching the chapter. With permission prompts bypassed, because
 * `claude -p` has nobody to answer them: in the default mode the agent stalled
 * on every command and asked the author to approve something they couldn't
 * reach. And in the server's own directory, where its scripts are.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentArgs, runAgent } from '../canonAgent.js';

describe('how the agent is started', () => {
  it('bypasses permission prompts for claude, and leaves its tools alone', () => {
    const [bin, args] = agentArgs('claude -p --model sonnet');
    expect(bin).toBe('claude');
    expect(args).toEqual(['-p', '--model', 'sonnet', '--permission-mode', 'bypassPermissions']);
    expect(args).not.toContain('--tools');
    expect(args).not.toContain('--safe-mode');
  });

  it('recognizes claude by name wherever it is installed', () => {
    expect(agentArgs('/opt/homebrew/bin/claude -p')[1]).toContain('bypassPermissions');
  });

  it('keeps a permission mode the command sets itself, and leaves other commands untouched', () => {
    const [, args] = agentArgs('claude -p --permission-mode acceptEdits');
    expect(args.filter((a) => a === '--permission-mode')).toHaveLength(1);
    expect(args).toContain('acceptEdits');
    expect(agentArgs('codex exec --json')).toEqual(['codex', ['exec', '--json']]);
  });

  it('runs in the server\'s own directory', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'contesora-stub-'));
    const stub = path.join(dir, 'where.cjs');
    writeFileSync(stub, `process.stdin.resume();
process.stdin.on('end', () => console.log(JSON.stringify({ cwd: process.cwd() })));
`);
    const answer = JSON.parse(await runAgent('hello', { command: `${process.execPath} ${stub}` }));
    expect(answer.cwd).toBe(process.cwd());
  });
});

describe('how long an agent run may take', () => {
  it('allows a full review with tools, not the old 150 seconds', async () => {
    const { agentTimeoutMs } = await import('../canonAgent.js');
    delete process.env.CONTESORA_AGENT_TIMEOUT_MS;
    expect(agentTimeoutMs()).toBe(15 * 60_000);
    process.env.CONTESORA_AGENT_TIMEOUT_MS = '1234';
    try {
      expect(agentTimeoutMs()).toBe(1234);
    } finally {
      delete process.env.CONTESORA_AGENT_TIMEOUT_MS;
    }
  });
});
