import { randomUUID } from 'node:crypto';
import db from './db.js';

/**
 * Accounts and universe membership (migration 047).
 *
 * The operator's instance never asks who is asking: it is the operator, the
 * owner of every universe, and `adoptUnownedUniverses` keeps that true for
 * anything created there. The public site asks on every request (see
 * server/access.js) and answers only what the account is a member of.
 */

export const ROLES = ['owner', 'member'];

const normalizeEmail = (email) => String(email ?? '').trim().toLowerCase();

export const operatorAccount = () => db.get('SELECT * FROM accounts WHERE is_operator');

export const accountById = (id) => db.get('SELECT * FROM accounts WHERE id = ?', id);

export const accountByEmail = (email) => db.get('SELECT * FROM accounts WHERE email = ?', normalizeEmail(email));

/** The account for an address, made on first sight. The address is the identity. */
export async function ensureAccount(email, { displayName = '' } = {}) {
  const normalized = normalizeEmail(email);
  if (!normalized.includes('@')) throw new Error('an account needs an email address');
  const existing = await accountByEmail(normalized);
  if (existing) {
    await db.run('UPDATE accounts SET last_seen_at = now() WHERE id = ?', existing.id);
    return existing;
  }
  const id = randomUUID();
  await db.run(
    'INSERT INTO accounts (id, email, display_name, last_seen_at) VALUES (?, ?, ?, now()) ON CONFLICT (email) DO NOTHING',
    id, normalized, displayName,
  );
  return accountByEmail(normalized);
}

/**
 * Tells the operator's row which address is the operator's, once. Signing in
 * to the public site with that address then lands on the operator's universes
 * rather than on a fresh, empty account.
 */
export async function nameOperator(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return operatorAccount();
  const operator = await operatorAccount();
  if (!operator) return null;
  if (operator.email === normalized) return operator;
  const taken = await accountByEmail(normalized);
  if (taken && taken.id !== operator.id) {
    throw new Error('the operator address already belongs to another account; merge them before naming the operator');
  }
  await db.run('UPDATE accounts SET email = ? WHERE id = ?', normalized, operator.id);
  return operatorAccount();
}

export const membership = (accountId, universeId) =>
  db.get('SELECT role FROM universe_members WHERE account_id = ? AND universe_id = ?', accountId, universeId)
    .then((row) => row?.role ?? null);

export async function addMember(universeId, accountId, role = 'member') {
  if (!ROLES.includes(role)) throw new Error(`role must be one of ${ROLES.join(', ')}`);
  await db.run(
    'INSERT INTO universe_members (universe_id, account_id, role) VALUES (?, ?, ?) ON CONFLICT (universe_id, account_id) DO UPDATE SET role = EXCLUDED.role',
    universeId, accountId, role,
  );
}

export const universesFor = (accountId) =>
  db.all('SELECT universe_id AS "universeId", role FROM universe_members WHERE account_id = ? ORDER BY created_at', accountId);

/**
 * Every universe nobody owns becomes the operator's. Run when the operator's
 * server starts, so a universe made there without a login (the studio, a
 * script, the GPT) is the operator's on the public site too. Returns how many.
 */
export async function adoptUnownedUniverses() {
  const { changes } = await db.run(`
    INSERT INTO universe_members (universe_id, account_id, role)
    SELECT s.id, a.id, 'owner'
    FROM stories s
    CROSS JOIN accounts a
    WHERE a.is_operator
      AND NOT EXISTS (SELECT 1 FROM universe_members m WHERE m.universe_id = s.id AND m.role = 'owner')
    ON CONFLICT DO NOTHING
  `);
  return changes;
}
