#!/usr/bin/env node
/**
 * The command-line runner: your own agent answering your requests on
 * contesora.com (docs/agent-runner.md). Contesora Desk will do the same from
 * the menu bar; this is the headless form, and what the tests drive.
 *
 *   node runner/cli.js pair [--site https://contesora.com] [--name "My laptop"]
 *   node runner/cli.js run  [--agent claude] [--model <name>]
 *   node runner/cli.js run  --agent anthropic [--model <id>] [--monthly-limit <dollars>]
 *   node runner/cli.js status
 *   node runner/cli.js forget
 *
 * The runner's token is kept in ~/.contesora/runner.json, readable only by
 * you. It is never printed. Revoke it on the Account page, or with `forget`.
 *
 * `--agent anthropic` answers through the Claude API, with the key in
 * ANTHROPIC_API_KEY: an answering service the operator runs for someone
 * else's account. It keeps count of what it spends in usage.json, beside
 * runner.json, and stops for the month at --monthly-limit dollars (5 unless
 * that or CONTESORA_ANSWER_MONTHLY_USD says otherwise).
 */
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createRunner, pair } from './core.js';
import { AGENTS } from './agents.js';

const DEFAULT_SITE = 'https://contesora.com';
const configDir = () => process.env.CONTESORA_RUNNER_HOME ?? path.join(homedir(), '.contesora');
const configFile = () => path.join(configDir(), 'runner.json');

async function readConfig() {
  try {
    return JSON.parse(await readFile(configFile(), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function saveConfig(config) {
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  await writeFile(configFile(), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await chmod(configFile(), 0o600);
}

const say = (line) => process.stdout.write(`${line}\n`);
const stamp = (line) => say(`${new Date().toLocaleTimeString()}  ${line}`);

async function pairCommand({ site = DEFAULT_SITE, name = hostname() }) {
  const started = await pair({ site, name });
  say(`To connect this computer, sign in to Contesora and open:\n\n  ${started.verifyUrl}\n\nand check the code there reads ${started.userCode}.`);
  say('\nWaiting for you to approve it...');
  const paired = await started.collected;
  await saveConfig({ site, token: paired.token, deviceId: paired.deviceId, email: paired.email, name, pairedAt: new Date().toISOString() });
  say(`Connected as ${paired.email}. Start answering with: node runner/cli.js run`);
}

async function runCommand({ agent: agentName = 'claude', model, 'monthly-limit': monthlyLimit }) {
  const config = await readConfig();
  if (!config) throw new Error('This computer is not connected yet: run `node runner/cli.js pair` first.');
  const chosen = AGENTS[agentName];
  if (!chosen) throw new Error(`No agent called "${agentName}". This runner knows: ${Object.keys(AGENTS).join(', ')}.`);
  // Asked for by name: with no key the SDK would turn to whatever Console sign-in
  // this computer has, and bill that instead of the workspace kept for answering.
  if (agentName === 'anthropic' && !process.env.ANTHROPIC_API_KEY) {
    throw new Error('Set ANTHROPIC_API_KEY to the key of the Console workspace kept for answering, then run this again.');
  }
  const agent = chosen.make({ model, monthlyLimit, home: configDir(), log: stamp });
  const runner = createRunner({ site: config.site, token: config.token, agent, log: stamp });
  await runner.hello([agentName]);
  stamp(`answering for ${config.email} on ${config.site} with ${chosen.label}; Ctrl-C to stop`);
  const quit = () => { stamp('stopping'); runner.stop(); };
  process.once('SIGINT', quit);
  process.once('SIGTERM', quit);
  try {
    await runner.start();
  } catch (error) {
    if (error.status === 401) throw new Error('The site no longer accepts this computer (it was revoked, or its account deleted). Pair again.');
    throw error;
  }
}

async function statusCommand() {
  const config = await readConfig();
  if (!config) return say('Not connected.');
  say(`Connected to ${config.site} as ${config.email}, named "${config.name}", since ${config.pairedAt}.`);
}

async function forgetCommand() {
  const config = await readConfig();
  if (!config) return say('Not connected; nothing to forget.');
  await rm(configFile(), { force: true });
  say(`Forgot the connection to ${config.site}. To stop the site trusting it too, remove "${config.name}" on your Account page.`);
}

const COMMANDS = { pair: pairCommand, run: runCommand, status: statusCommand, forget: forgetCommand };

async function main(argv) {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      site: { type: 'string' }, name: { type: 'string' }, agent: { type: 'string' }, model: { type: 'string' },
      'monthly-limit': { type: 'string' },
    },
  });
  const run = COMMANDS[command];
  if (!run) {
    say('Usage: node runner/cli.js pair|run|status|forget  (see the top of runner/cli.js)');
    process.exitCode = command ? 2 : 0;
    return;
  }
  await run(values);
}

main(process.argv.slice(2)).catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
