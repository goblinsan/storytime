/**
 * An agent run is a prompt in and an answer out.
 *
 * Started bare, `claude -p` brought its whole toolset and the instructions of
 * whatever directory the server ran in, so a Collaborate question went looking
 * through the repository, tried to run scripts, and stalled on permission
 * prompts nobody can answer in print mode. These hold the boundary it runs in
 * now: no tools, no project customizations, and an empty directory of its own.
 */
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentArgs, runAgent } from '../canonAgent.js';

describe('the boundary an agent runs in', () => {
  it('turns off every tool and project customization for claude', () => {
    const [bin, args] = agentArgs('claude -p --model sonnet');
    expect(bin).toBe('claude');
    expect(args.slice(0, 3)).toEqual(['-p', '--model', 'sonnet']);
    expect(args[args.indexOf('--tools') + 1], 'an empty tool list, as its own argument').toBe('');
    for (const flag of ['--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) {
      expect(args).toContain(flag);
    }
  });

  it('recognizes claude by name wherever it is installed', () => {
    const [, args] = agentArgs('/opt/homebrew/bin/claude -p');
    expect(args).toContain('--safe-mode');
  });

  it('leaves a deliberately configured flag alone, and other commands untouched', () => {
    const [, args] = agentArgs('claude -p --tools Read');
    expect(args.filter((a) => a === '--tools')).toHaveLength(1);
    expect(args[args.indexOf('--tools') + 1]).toBe('Read');
    expect(agentArgs('codex exec --json')).toEqual(['codex', ['exec', '--json']]);
  });

  it('runs in an empty directory of its own, removed afterwards', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'contesora-stub-'));
    const stub = path.join(dir, 'where.cjs');
    writeFileSync(stub, `const fs = require('fs');
process.stdin.resume();
process.stdin.on('end', () => console.log(JSON.stringify({ cwd: process.cwd(), entries: fs.readdirSync(process.cwd()) })));
`);
    const answer = JSON.parse(await runAgent('hello', { command: `${process.execPath} ${stub}` }));
    expect(answer.cwd).not.toBe(process.cwd());
    expect(path.basename(answer.cwd)).toMatch(/^contesora-agent-/);
    expect(answer.entries).toEqual([]);
    expect(existsSync(answer.cwd), 'the scratch directory is gone once the run ends').toBe(false);
  });
});
