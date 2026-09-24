import { Router } from 'express';
import db from '../db.js';
import { NOTICE } from '../privacy.js';
import { cleanName } from '../siteAuth.js';

/**
 * The signed-in person's own account, on the public site only: who they are,
 * the privacy notice and their answer to it, and deleting the account.
 * Mounted after the Access identity check, so req.account is always set.
 */
const router = Router();

export const consentedTo = (accountId, version = NOTICE.version) =>
  db.get('SELECT 1 AS ok FROM consents WHERE account_id = ? AND notice_version = ?', accountId, version)
    .then((row) => Boolean(row));

router.get('/', async (req, res) => {
  const { account } = req;
  const universes = await db.all(`
    SELECT s.id, s.title, m.role FROM universe_members m JOIN stories s ON s.id = m.universe_id
    WHERE m.account_id = ? AND (s.type = 'universe' OR s.type IS NULL)
    ORDER BY s.title
  `, account.id);
  res.json({
    email: account.email,
    displayName: account.display_name ?? '',
    isOperator: Boolean(account.is_operator),
    notice: NOTICE,
    consented: account.is_operator ? true : await consentedTo(account.id),
    universes,
    signIn: req.app.locals.signIn,
  });
});

/**
 * Who may sign up while sign-up is by invitation (CONTESORA_SIGNUP=invite).
 * The operator's to keep, from the Account page.
 */
const operatorOnly = (req, res, next) => (req.account?.is_operator
  ? next()
  : res.status(403).json({ error: 'Only the operator keeps the invite list.' }));

router.get('/invites', operatorOnly, async (_req, res) => {
  res.json(await db.all(`
    SELECT i.email, i.created_at AS "invitedAt", i.accepted_at AS "acceptedAt"
    FROM invites i ORDER BY i.created_at DESC
  `));
});

router.post('/invites', operatorOnly, async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'That does not look like an email address.' });
  await db.run('INSERT INTO invites (email, invited_by) VALUES (?, ?) ON CONFLICT (email) DO NOTHING', email, req.account.id);
  res.status(201).json({ email });
});

router.delete('/invites/:email', operatorOnly, async (req, res) => {
  const { changes } = await db.run('DELETE FROM invites WHERE email = ?', String(req.params.email).toLowerCase());
  res.json({ removed: changes });
});

/** Sets the account's name, or answers why not. */
async function setName(account, value, res) {
  const name = cleanName(value);
  if (!name) { res.status(400).json({ error: 'Give a name, as you would like it shown.' }); return false; }
  await db.run('UPDATE accounts SET display_name = ? WHERE id = ?', name, account.id);
  return name;
}

router.patch('/', async (req, res) => {
  const name = await setName(req.account, req.body?.displayName, res);
  if (name === false) return undefined;
  return res.json({ displayName: name });
});

router.post('/consent', async (req, res) => {
  if (req.body?.version !== NOTICE.version) {
    return res.status(409).json({ error: 'The notice has changed since you read it. Read it again.', version: NOTICE.version });
  }
  // The name is asked for with the notice, the first thing after signing in.
  if (req.body?.displayName !== undefined && (await setName(req.account, req.body.displayName, res)) === false) return undefined;
  await db.run(
    'INSERT INTO consents (account_id, notice_version) VALUES (?, ?) ON CONFLICT DO NOTHING',
    req.account.id, NOTICE.version,
  );
  res.json({ consented: true, version: NOTICE.version });
});

/**
 * Deletes the account, every universe it owns (for everyone in them), and its
 * place in the rest. The body must repeat the account's address. The
 * operator's account cannot be deleted from here.
 */
router.delete('/', async (req, res) => {
  const { account } = req;
  if (account.is_operator) return res.status(403).json({ error: "The operator's account cannot be deleted here." });
  if (String(req.body?.confirm ?? '').trim().toLowerCase() !== account.email) {
    return res.status(400).json({ error: 'Type your email address to confirm.' });
  }
  const deleted = await db.transaction(async (q) => {
    const owned = await q.all("SELECT universe_id AS id FROM universe_members WHERE account_id = ? AND role = 'owner'", account.id);
    for (const { id } of owned) await q.run('DELETE FROM stories WHERE id = ?', id);
    await q.run('DELETE FROM accounts WHERE id = ?', account.id);
    return owned.length;
  });
  res.json({ deleted: true, universes: deleted });
});

/**
 * On the public site nothing but the account itself answers until the person
 * has accepted the current notice: the app's own files load, so the notice can
 * be shown, and every request for data is refused with consentRequired.
 */
export async function requireConsent(req, res, next) {
  if (!req.account || req.account.is_operator) return next();
  const aboutData = req.path.startsWith('/api/') || req.path.startsWith('/media-files/');
  if (!aboutData || req.path === '/api/health' || req.path === '/api/account' || req.path.startsWith('/api/account/')
    || req.path.startsWith('/api/auth/') || req.path === '/api/editions' || req.path.startsWith('/api/editions/')) return next();
  if (await consentedTo(req.account.id)) return next();
  return res.status(403).json({ error: 'Read and accept the privacy notice first.', consentRequired: true });
}

export default router;
