import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REACH, TOOLS, runTool } from '../runner/boundary.js';
import { env } from './env.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let origin = null;

/** The server's own address, known once it listens (server/index.js), for the lookup tools to ask. */
export function setDeskOrigin(value) { origin = value; }
export const deskOrigin = () => origin;

/**
 * The agent the author chose in Contesora Desk, at the reach they chose for it
 * (docs/contesora-desk-intent.md). Desk passes it to its server as
 * CONTESORA_DESK_AGENT: {"name":"claude","path":"/abs/claude","reach":"lookup","model":null}.
 * The server runs it through runner/boundary.js, the same way Desk checked it.
 */
export function deskAgent() {
  const raw = env('DESK_AGENT');
  if (!raw) return null;
  try {
    const agent = JSON.parse(raw);
    return agent?.name && agent?.path && agent?.reach ? agent : null;
  } catch {
    return null;
  }
}

export async function runDeskAgent(prompt, { timeoutMs, pictures = [], signal = null } = {}) {
  const agent = deskAgent();
  if (!agent) throw new Error('No agent is chosen in Contesora Desk: choose one in Desk settings.');
  // An agent that may look things up gets the universe as tools (server/mcpUniverse.js),
  // run with this server's own Node (Desk's, as plain Node) and asking this server.
  const lookup = agent.reach !== 'answer' && origin ? {
    command: process.execPath,
    script: path.join(here, 'mcpUniverse.js'),
    origin,
    token: env('DESK_TOKEN'),
    env: { ELECTRON_RUN_AS_NODE: '1' },
  } : null;
  return runTool(agent.name, { path: agent.path }, prompt, { reach: agent.reach, model: agent.model ?? undefined, timeoutMs, lookup, pictures, signal });
}

/** How a draft records what answered it: "Codex (look things up)". */
export function deskAgentLabel() {
  const agent = deskAgent();
  if (!agent) return null;
  const who = TOOLS[agent.name]?.label ?? agent.name;
  return `${who}${agent.model ? ` ${agent.model}` : ''} (${(REACH[agent.reach]?.label ?? agent.reach).toLowerCase()})`;
}
