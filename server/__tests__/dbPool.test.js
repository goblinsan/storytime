import { afterAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

const db = await import('../db.js');

afterAll(async () => { await db.close(); });

describe('the connection pool', () => {
  it('hears a lost idle connection instead of letting it end the server', () => {
    // pg-pool reports an idle client's socket error as an 'error' event on
    // the pool. With no listener, Node treats it as fatal: one network blink
    // took the workstation's API down. The listener is the whole fix.
    expect(db.hearsLostConnections()).toBe(true);
  });
});
