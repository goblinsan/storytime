import { env } from './env.js';

/**
 * Which Contesora this process is.
 *
 * The operator's own instance and the site other people use share one codebase,
 * one database and one deploy branch, so a change meant for other people can
 * reach the operator by accident. The profile is the seam that stops that:
 *
 * - `operator` (the default when nothing is set) is today's server, exactly.
 *   Every route, no login, the request sweep, migrations on start, the
 *   full-toolset agent. A test pins its route inventory to the checked-in
 *   list, so a route cannot be lost or gated by mistake.
 * - `public` is what other people use. It mounts only the routes that are
 *   theirs to have, starts no agent, never migrates the shared database, and
 *   is where logins and membership checks apply.
 *
 * See docs/deployment-profiles.md.
 */
export const PROFILES = ['operator', 'public'];

export function currentProfile() {
  const named = (env('PROFILE') ?? 'operator').toLowerCase();
  if (!PROFILES.includes(named)) {
    throw new Error(`CONTESORA_PROFILE must be one of ${PROFILES.join(', ')}, not "${named}"`);
  }
  return named;
}

export const isPublic = () => currentProfile() === 'public';
