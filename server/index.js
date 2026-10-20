import app from './app.js';
import { close, databaseStatus, migrate, pendingMigrations } from './db.js';
import { deskStartup } from './deskDatabase.js';
import { setDeskOrigin } from './deskAgent.js';
import { startRelaySweep, startRequestSweep } from './routes/generatedDrafts.js';
import { currentProfile } from './profile.js';
import { adoptUnownedUniverses, nameOperator } from './accounts.js';
import { accessConfig } from './access.js';
import { startPictureSync } from './pictureSync.js';
import { expireOrphanedJobs } from './runner.js';
import { authMode, checkSiteAuthConfig } from './siteAuth.js';
import { env } from './env.js';

const PORT = process.env.PORT || 3001;

/**
 * A net under the async routes, not a substitute for handling.
 *
 * Express 4 does not catch a rejection thrown from an async handler, so any
 * route that awaits the database without a try/catch takes the whole process
 * with it when that await rejects. That is what happened when a picture was
 * kept against a subject the table's CHECK constraint had never heard of: one
 * bad insert, and the API was gone for everybody.
 *
 * A server that dies while somebody is using it is worse than one that logs
 * loudly and keeps answering, so this logs and keeps answering. It is a net:
 * anything caught here is a bug in a route that should have handled its own
 * failure, and the log says so in those words so it does not read as normal.
 */
process.on('unhandledRejection', (reason) => {
  const said = reason instanceof Error ? `${reason.message}\n${reason.stack}` : String(reason);
  console.error(`UNHANDLED in a route -- this should have been caught where it happened:\n${said}`);
});

const profile = currentProfile();

if (profile === 'desk') {
  // Desk's server answers nothing without its launch token; say so now, not on the first request.
  if (!env('DESK_TOKEN') || env('DESK_TOKEN').length < 32) {
    console.error('the desk profile needs CONTESORA_DESK_TOKEN (32 characters or more), which Contesora Desk sets for each launch');
    process.exit(1);
  }
  // Desk's own database is brought up to date on start; the author's own
  // Postgres is never changed unasked, and a database a newer Contesora made
  // is refused (server/deskDatabase.js).
  const decision = deskStartup(await databaseStatus());
  if (decision.action === 'refuse') {
    console.error(decision.message);
    process.exit(1);
  }
  if (decision.action === 'migrate') await migrate();
} else if (profile === 'operator') {
  await migrate();
  // Whatever was made here without a login is the operator's.
  const adopted = await adoptUnownedUniverses();
  if (adopted) console.log(`accounts: the operator now owns ${adopted} universe${adopted === 1 ? '' : 's'} nobody owned`);
} else {
  // The public site never changes the shared schema: migrations are the
  // operator's deployment's job. A public server whose code is ahead of the
  // database would answer wrongly, so it refuses to start instead.
  // Fail now, not on the first visitor, if nobody could sign in.
  if (authMode() === 'site') checkSiteAuthConfig();
  else accessConfig();
  const pending = await pendingMigrations();
  if (pending.length) {
    console.error(`the database is behind this build by ${pending.length} migration${pending.length === 1 ? '' : 's'} (${pending[0]}${pending.length > 1 ? ', ...' : ''}); the public profile does not migrate. Deploy the operator profile first.`);
    process.exit(1);
  }
  // The operator's own address, so signing in to the public site lands on
  // the operator's universes rather than on a fresh account.
  if (env('OPERATOR_EMAIL')) await nameOperator(env('OPERATOR_EMAIL'));
}

// Desk's server is for this computer alone.
const host = profile === 'desk' ? '127.0.0.1' : undefined;
const server = app.listen(PORT, host, () => {
  const { port } = server.address();
  if (profile === 'desk') setDeskOrigin(`http://127.0.0.1:${port}`);
  console.log(`Contesora API server (${profile} profile) running on http://${host ?? 'localhost'}:${port}`);
  // Answer requests filed on any server sharing this database, not only here.
  // The public profile runs no agent, so it has nothing to sweep for; Desk's
  // sweep answers only once the author has chosen an agent.
  if (profile === 'operator' || profile === 'desk') startRequestSweep();
  // Both copies of every picture, made whole on start and hourly (R2 only).
  if (profile === 'operator') startPictureSync();
  // Runners answer other people's requests on the public site. Jobs a previous
  // process held can never be answered (their prompts died with it).
  if (profile === 'public') {
    expireOrphanedJobs().then((n) => { if (n) console.log(`runner: expired ${n} job${n === 1 ? '' : 's'} left by an earlier process`); }).catch(() => {});
    startRelaySweep();
  }
});

// Desk stops this server to start it again on another database (a copy taken away, or brought back). A database kept
// in a folder (PGlite) is closed before the process goes, so whatever opens the folder next finds it whole; Desk waits
// for this exit before it does.
if (profile === 'desk') {
  let closing = false;
  process.on('SIGTERM', () => {
    if (closing) return;
    closing = true;
    server.close();
    setTimeout(() => process.exit(0), 4_000).unref();
    close().catch(() => {}).finally(() => process.exit(0));
  });
}
