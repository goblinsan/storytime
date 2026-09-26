#!/usr/bin/env node
/**
 * The universe, as tools the author's agent can use (docs/desk-first-version-plan.md,
 * step 3.2): an MCP server over standard input and output, read only, that
 * asks Contesora Desk's own server (/api/desk/lookup, server/deskLookup.js).
 *
 *   node server/mcpUniverse.js --config <file>
 *
 * The file holds { "origin": "http://127.0.0.1:<port>", "token": "..." }: the
 * server's address and this launch's token, which never appear on a command
 * line. Desk writes it for each request, readable only by the author, and
 * removes it afterwards. No dependencies: JSON-RPC 2.0, one message per line.
 */
import { readFileSync } from 'node:fs';

const at = process.argv.indexOf('--config');
const config = JSON.parse(readFileSync(process.argv[at + 1], 'utf8'));
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const KINDS = ['character', 'place', 'event', 'society', 'creature', 'technology', 'arc', 'work'];

const TOOLS = [
  {
    name: 'list_universes',
    description: 'The universes in Contesora, with how much each holds. Start here to learn a universe\'s name or id.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    path: () => '/universes',
  },
  {
    name: 'search',
    description: 'Finds records (characters, places, events, groups, creatures, technologies, arcs, works) whose name or recorded fields contain every word searched for; works are searched through their prose too. Returns each match\'s kind, name, id and where the words were found.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The words to find, e.g. "Wren sister".' },
        universe: { type: 'string', description: 'A universe\'s title or id, to search only that one.' },
        kind: { type: 'string', enum: KINDS, description: 'Only this kind of record.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    path: ({ query, universe, kind }) => `/search?${new URLSearchParams({ q: query, ...(universe ? { universe } : {}), ...(kind ? { kind } : {}) })}`,
  },
  {
    name: 'read_record',
    description: 'Everything recorded about one record, by its kind and id (from search): its fields and what it is tied to.',
    inputSchema: {
      type: 'object',
      properties: { kind: { type: 'string', enum: [...KINDS, 'act'] }, id: { type: 'string' } },
      required: ['kind', 'id'],
      additionalProperties: false,
    },
    path: ({ kind, id }) => `/record/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`,
  },
  {
    name: 'read_work',
    description: 'The prose of a work (a story, novel, script...) by its id: all its parts, or one part by number. Long works are cut; read them a part at a time.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, part: { type: 'integer', description: 'One part (chapter) by its number.' } },
      required: ['id'],
      additionalProperties: false,
    },
    path: ({ id, part }) => `/work/${encodeURIComponent(id)}${part ? `?part=${part}` : ''}`,
  },
  {
    name: 'canon_index',
    description: 'The names of everything recorded in a universe, by kind: what exists, so nothing is invented that is already there, or assumed that is not.',
    inputSchema: {
      type: 'object',
      properties: { universe: { type: 'string', description: 'The universe\'s title or id.' } },
      required: ['universe'],
      additionalProperties: false,
    },
    path: ({ universe }) => `/index/${encodeURIComponent(universe)}`,
  },
];

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

async function callTool(name, args = {}) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { content: [{ type: 'text', text: `There is no tool called ${name}.` }], isError: true };
  try {
    const response = await fetch(`${config.origin}/api/desk/lookup${tool.path(args)}`, {
      headers: { authorization: `Bearer ${config.token}` },
      signal: AbortSignal.timeout(30_000),
    });
    const body = await response.json().catch(() => ({}));
    const text = body.text ?? body.error ?? `Contesora answered ${response.status}.`;
    return { content: [{ type: 'text', text }], isError: !response.ok };
  } catch (error) {
    return { content: [{ type: 'text', text: `Contesora could not be reached: ${error.message}` }], isError: true };
  }
}

async function handle(message) {
  const { id, method, params } = message;
  const reply = (result) => { if (id !== undefined) send({ id, result }); };
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'contesora', version: '1.0.0' },
        instructions: 'Read-only tools over the author\'s Contesora universes. Search first, then read what you find.',
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema, annotations: { readOnlyHint: true } })) });
    case 'tools/call':
      return reply(await callTool(params?.name, params?.arguments ?? {}));
    default:
      // Notifications (no id) need no answer; an unknown request is said to be unknown.
      if (id !== undefined) send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
      return undefined;
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    void handle(message).catch((error) => {
      if (message.id !== undefined) send({ id: message.id, error: { code: -32603, message: error.message } });
    });
  }
});
process.stdin.on('end', () => process.exit(0));
