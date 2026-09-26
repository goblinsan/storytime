/**
 * What Contesora Desk's server does with the database it was given, before it
 * answers anything (docs/desk-first-version-plan.md, step 1.3).
 *
 * - A database a newer Contesora made is refused, even Desk's own: this build
 *   would answer it wrongly.
 * - Desk's own database (PGlite in its folder) is set up and brought up to
 *   date on start.
 * - The author's own Postgres may be shared -- the operator's is also updated
 *   by the site's deploys -- so it is never changed unasked. Desk asks, then
 *   runs `node server/database.js migrate`; until then the server refuses it.
 */
export function deskStartup({ kind, state, pending = [], unknown = [] }) {
  if (state === 'ahead') {
    return {
      action: 'refuse',
      message: `This database was made by a newer Contesora (it has ${unknown.length} update${unknown.length === 1 ? '' : 's'} this version does not know, the latest ${unknown.at(-1)}). Update Contesora Desk to open it.`,
    };
  }
  if (state === 'current') return { action: 'start' };
  if (kind === 'pglite') return { action: 'migrate' };
  return {
    action: 'refuse',
    message: state === 'empty'
      ? 'This Postgres has no Contesora database yet. Contesora Desk sets one up when you choose to.'
      : `This Postgres is behind this Contesora Desk by ${pending.length} update${pending.length === 1 ? '' : 's'} (${pending[0]}${pending.length > 1 ? ', ...' : ''}). Contesora Desk updates it when you choose to.`,
  };
}
