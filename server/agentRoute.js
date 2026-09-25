import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Where the agent call being made right now should go.
 *
 * Every agent call on the server goes through runAgent (server/canonAgent.js).
 * Work that belongs to someone's runner is run inside `withRunner(route, ...)`;
 * runAgent reads the route and hands the prompt to that runner instead of
 * starting a process. Outside a route nothing changes: the operator's own
 * instance runs its agent as it always has.
 *
 * route: { remote: true, accountId, universeId, requestId?, kind, label, trusted }
 */
export const agentRoute = new AsyncLocalStorage();

export const withRunner = (route, fn) => agentRoute.run({ remote: true, trusted: false, ...route }, fn);

export const currentRoute = () => agentRoute.getStore() ?? null;
