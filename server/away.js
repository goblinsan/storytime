#!/usr/bin/env node
/**
 * Taking a copy of every universe to work on away from the author's Postgres,
 * and bringing it back (server/awayCopy.js), as Contesora Desk asks:
 *
 *   node server/away.js take
 *   node server/away.js check   (is CONTESORA_AWAY_HOME_URL the database the copy came from?)
 *   node server/away.js bring [--mine <id>]... [--home <id>]... [--whole-mine <id>]... [--whole-home <id>]...
 *
 * Reads CONTESORA_AWAY_HOME_URL (the author's Postgres), CONTESORA_AWAY_DIR
 * (the folder the copy is kept in), CONTESORA_AWAY_BASE (the file of what the
 * copy was when taken) and CONTESORA_AWAY_KEPT (where every row a choice
 * writes over is kept first), and prints one line of JSON. Exit codes: 0 done
 * (a universe may still be waiting for the author's word), 1 failed, 2 the
 * Postgres was set up by a newer Contesora, 3 it could not be reached or
 * signed in to (state unreachable, signin, missing or ssl), 4 it needs
 * updating first, 5 there is already a copy, the copy did not read back the
 * same, or the copy to bring back is not there, 64 usage. It never prints the
 * connection string.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { AwayError, bringBack, checkHome, takeCopy } from './awayCopy.js';

const [command, ...rest] = process.argv.slice(2);
const print = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const usage = () => {
  process.stderr.write('usage: node server/away.js take | check | bring [--mine <id>]... [--home <id>]... [--whole-mine <id>]... [--whole-home <id>]...\n');
  process.exit(64);
};

if (!['take', 'check', 'bring'].includes(command)) usage();
const chosen = { '--mine': [], '--home': [], '--whole-mine': [], '--whole-home': [] };
for (let i = 0; i < rest.length; i += 2) {
  const [flag, id] = [rest[i], rest[i + 1]];
  if (!id || !chosen[flag]) usage();
  chosen[flag].push(id);
}
const home = process.env.CONTESORA_AWAY_HOME_URL;
const dir = process.env.CONTESORA_AWAY_DIR;
const baseFile = process.env.CONTESORA_AWAY_BASE;
if (!home || !dir || !baseFile) {
  print({ ok: false, state: 'failed', error: 'Desk did not say where the copy is, or where your Postgres is.' });
  process.exit(1);
}
const here = `pglite:${dir}`;
// A copy that is not there is never brought back: PGlite would make an empty one, and every universe would look
// deleted here.
if (command === 'bring' && !existsSync(path.join(dir, 'PG_VERSION'))) {
  print({ ok: false, state: 'nocopy', error: 'The copy is no longer on this Mac, so nothing on it can go home. Your Postgres has not been changed.' });
  process.exit(5);
}

const EXIT = { ahead: 2, behind: 4, empty: 4, occupied: 5, unfaithful: 5, nocopy: 5 };
try {
  const result = command === 'take' ? await takeCopy({ home, here, baseFile })
    : command === 'check' ? await checkHome({ home, baseFile })
      : await bringBack({
      here, home, baseFile, keptFile: process.env.CONTESORA_AWAY_KEPT || null,
      mine: chosen['--mine'], homes: chosen['--home'], wholeMine: chosen['--whole-mine'], wholeHome: chosen['--whole-home'],
    });
  print({ ok: true, ...result });
} catch (error) {
  if (error instanceof AwayError) {
    print({ ok: false, state: error.reason, error: error.message, ...(error.pending ? { pending: error.pending } : {}) });
    process.exitCode = EXIT[error.reason] ?? 1;
  } else {
    // Could not connect or sign in, as opposed to connected and then failed; and which of those, since the author
    // does something different about each (a password changed at home is not a missing network).
    const code = String(error.code);
    const state = /^(28P01|28000)$/.test(code) ? 'signin'
      : code === '3D000' ? 'missing'
        : /certificate|SSL|self.signed/i.test(error.message) ? 'ssl'
          : /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|ENETUNREACH|57P03)$/.test(code) || /connection terminated|timeout/i.test(error.message) ? 'unreachable'
            : 'failed';
    print({ ok: false, state, error: error.message, code: error.code ?? null });
    process.exitCode = state === 'failed' ? 1 : 3;
  }
}
