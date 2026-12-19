/**
 * Stages the Contesora server for Desk to run (docs/desk-first-version-plan.md,
 * step 2.1), in desk/build/server:
 *
 *   dist/          the app, built for Desk: served from the root, and not the
 *                  public site (VITE_CONTESORA_TARGET=desk)
 *   server/        the server, without its tests and one-off scripts
 *   runner/        the runner's tool module, which the server starts agents with
 *   node_modules/  its production dependencies, from the repository's lockfile
 *
 * Desk runs server/index.js from here with its own Node (ELECTRON_RUN_AS_NODE),
 * in development and in the packaged app alike (electron-builder copies it in
 * as a resource). Not committed.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desk = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repo = path.dirname(desk);
const out = path.join(desk, 'build', 'server');
const step = (what) => console.log(`stage-server: ${what}`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

step('building the app for Desk');
execFileSync(process.execPath, [path.join(repo, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', path.join(out, 'dist'), '--emptyOutDir', '--logLevel', 'warn'], {
  cwd: repo,
  env: { ...process.env, CONTESORA_BASE: '/', VITE_CONTESORA_TARGET: 'desk' },
  stdio: 'inherit',
});

step('copying the server');
cpSync(path.join(repo, 'server'), path.join(out, 'server'), {
  recursive: true,
  filter: (source) => !/[/\\]server[/\\](__tests__|scripts)([/\\]|$)/.test(source),
});

// The server runs the author's agent through the runner's tool module (server/deskAgent.js).
step('copying the runner\'s tool module');
cpSync(path.join(repo, 'runner'), path.join(out, 'runner'), { recursive: true });

step('installing its production dependencies');
for (const file of ['package.json', 'package-lock.json']) cpSync(path.join(repo, file), path.join(out, file));
execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: out, stdio: 'inherit' });
// Desk answers with the author's own tools and never asks the Claude API itself: only the command-line runner's
// answering service loads this package (runner/agents.js, anthropicAgent), and it is some thirty megabytes.
rmSync(path.join(out, 'node_modules', '@anthropic-ai'), { recursive: true, force: true });

if (!existsSync(path.join(out, 'server', 'index.js')) || !existsSync(path.join(out, 'dist', 'index.html'))) {
  throw new Error('staging is incomplete');
}
step(`done: ${out}`);
