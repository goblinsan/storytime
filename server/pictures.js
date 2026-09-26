#!/usr/bin/env node
/**
 * Picture storage, as Contesora Desk checks it before using it:
 *
 *   node server/pictures.js check
 *
 * With the object storage settings in the environment (CONTESORA_R2_*: see
 * server/r2.js), writes a small file named `.contesora-desk-check` among the
 * pictures and reads it back, which proves the bucket is there and the keys
 * may write and read it. Prints one line of JSON, never a key. Exit codes: 0
 * works, 1 does not, 2 nothing is configured.
 */
import { r2Config, r2Has, r2Put } from './r2.js';

const print = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const config = r2Config();
if (!config) {
  print({ ok: false, error: 'No object storage is configured: an endpoint (or R2 account), a bucket and both keys are needed.' });
  process.exit(2);
}
try {
  await r2Put('.contesora-desk-check', Buffer.from('Contesora Desk checked it could write here.\n'), 'text/plain');
  if (!(await r2Has('.contesora-desk-check'))) throw new Error('wrote a file and could not find it again');
  print({ ok: true, bucket: config.bucket, endpoint: config.endpoint });
} catch (error) {
  const said = String(error.message);
  const why = /403/.test(said) ? 'the keys were refused (check the access key, the secret, and that they may write to this bucket)'
    : /404/.test(said) ? 'there is no such bucket at that address'
      : /fetch failed|ENOTFOUND|ECONNREFUSED|timeout|aborted/i.test(said) ? 'the storage could not be reached at that address'
        : said;
  print({ ok: false, error: `Pictures cannot be kept there: ${why}.` });
  process.exitCode = 1;
}
