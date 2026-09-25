import app from './app.js';
import { migrate, pendingMigrations } from './db.js';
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

if (profile === 'operator') {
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

app.listen(PORT, () => {
  console.log(`Contesora API server (${profile} profile) running on http://localhost:${PORT}`);
  // Answer requests filed on any server sharing this database, not only here.
  // The public profile runs no agent, so it has nothing to sweep for.
  if (profile === 'operator') startRequestSweep();
  // Both copies of every picture, made whole on start and hourly (R2 only).
  if (profile === 'operator') startPictureSync();
  // Runners answer other people's requests on the public site. Jobs a previous
  // process held can never be answered (their prompts died with it).
  if (profile === 'public') {
    expireOrphanedJobs().then((n) => { if (n) console.log(`runner: expired ${n} job${n === 1 ? '' : 's'} left by an earlier process`); }).catch(() => {});
    startRelaySweep();
  }
});
