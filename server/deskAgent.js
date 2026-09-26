import { REACH, TOOLS, runTool } from '../runner/boundary.js';
import { env } from './env.js';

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

export async function runDeskAgent(prompt, { timeoutMs } = {}) {
  const agent = deskAgent();
  if (!agent) throw new Error('No agent is chosen in Contesora Desk: choose one in Desk settings.');
  return runTool(agent.name, { path: agent.path }, prompt, { reach: agent.reach, model: agent.model ?? undefined, timeoutMs });
}

/** How a draft records what answered it: "Codex (look things up)". */
export function deskAgentLabel() {
  const agent = deskAgent();
  if (!agent) return null;
  const who = TOOLS[agent.name]?.label ?? agent.name;
  return `${who}${agent.model ? ` ${agent.model}` : ''} (${(REACH[agent.reach]?.label ?? agent.reach).toLowerCase()})`;
}
