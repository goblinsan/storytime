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
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CLAUDE_LOCKED, withoutEmails } from './boundary.js';

export { CLAUDE_LOCKED, withoutEmails };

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
        else reject(new Error(`${bin} exited with ${code}: ${err.trim().slice(-500) || 'no message'}`));
      });
      child.stdin.end(prompt);
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export function claudeAgent({ bin = 'claude', model, timeoutMs, spawnImpl } = {}) {
  const args = [...CLAUDE_LOCKED, ...(model ? ['--model', model] : [])];
  return async (job) => withoutEmails(await runLocked(bin, args, job.prompt, { timeoutMs, spawnImpl }));
}

export const AGENTS = {
  claude: { label: 'Claude Code', make: claudeAgent },
};
