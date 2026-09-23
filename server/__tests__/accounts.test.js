/**
 * Accounts and membership (migration 047): the operator owns everything that
 * exists, an address becomes an account on first sight, and a universe nobody
 * owns becomes the operator's when the operator's server starts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

let db;
let accounts;

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  await db.run("DELETE FROM accounts WHERE NOT is_operator");
  accounts = await import('../accounts.js');
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.run("DELETE FROM accounts WHERE NOT is_operator");
  await db.close();
});

const universe = async () => {
  const id = randomUUID();
  await db.run("INSERT INTO stories (id, title, type) VALUES (?, ?, 'universe')", id, 'U');
  return id;
};

describe('accounts', () => {
  it('has exactly one operator after migrating, and a second cannot be made', async () => {
    const operator = await accounts.operatorAccount();
    expect(operator).toMatchObject({ is_operator: true });
    await expect(db.run("INSERT INTO accounts (id, display_name, is_operator) VALUES (?, 'Twin', true)", randomUUID()))
      .rejects.toThrow(/accounts_one_operator/);
  });

  it('makes an account from an address once, however it is spelt', async () => {
    const first = await accounts.ensureAccount(' Wren@Example.com ');
    const again = await accounts.ensureAccount('wren@example.com');
    expect(again.id).toBe(first.id);
    expect(first.email).toBe('wren@example.com');
    await expect(accounts.ensureAccount('not an address')).rejects.toThrow(/email/);
  });

  it('names the operator by address, and refuses an address another account holds', async () => {
    const other = await accounts.ensureAccount('other@example.com');
    await expect(accounts.nameOperator('other@example.com')).rejects.toThrow(/another account/);
    const named = await accounts.nameOperator('op@example.com');
    expect(named.is_operator).toBe(true);
    expect(named.email).toBe('op@example.com');
    expect((await accounts.ensureAccount('op@example.com')).id).toBe(named.id);
    expect(other.id).not.toBe(named.id);
  });

  it('gives a universe nobody owns to the operator, and leaves owned ones alone', async () => {
    const orphan = await universe();
    const owned = await universe();
    const wren = await accounts.ensureAccount('wren@example.com');
    await accounts.addMember(owned, wren.id, 'owner');
    const adopted = await accounts.adoptUnownedUniverses();
    expect(adopted).toBe(1);
    const operator = await accounts.operatorAccount();
    expect(await accounts.membership(operator.id, orphan)).toBe('owner');
    expect(await accounts.membership(operator.id, owned)).toBeNull();
    expect(await accounts.membership(wren.id, owned)).toBe('owner');
    expect(await accounts.adoptUnownedUniverses()).toBe(0);
  });

  it('lists what an account belongs to, with the role', async () => {
    const wren = await accounts.ensureAccount('wren@example.com');
    const mine = await universe();
    const theirs = await universe();
    await accounts.addMember(mine, wren.id, 'owner');
    await accounts.addMember(theirs, wren.id, 'member');
    const listed = await accounts.universesFor(wren.id);
    expect(listed.filter((m) => [mine, theirs].includes(m.universeId))).toEqual([
      { universeId: mine, role: 'owner' },
      { universeId: theirs, role: 'member' },
    ]);
    await expect(accounts.addMember(mine, wren.id, 'admin')).rejects.toThrow(/role/);
  });

  it('membership goes with the universe when it is deleted', async () => {
    const wren = await accounts.ensureAccount('wren@example.com');
    const id = await universe();
    await accounts.addMember(id, wren.id, 'owner');
    await db.run('DELETE FROM stories WHERE id = ?', id);
    expect(await accounts.membership(wren.id, id)).toBeNull();
  });
});
