import { createHash, randomBytes } from 'node:crypto';
import express, { Router } from 'express';
import { SignJWT, createRemoteJWKSet, importPKCS8, jwtVerify } from 'jose';
import db from './db.js';
import { env } from './env.js';
import { accountByEmail, accountById, ensureAccount } from './accounts.js';
import { holdsRenderPass, RENDER_ACCOUNT_HEADER, RENDER_HEADER } from './access.js';

/**
 * Signing in to the public site itself (CONTESORA_AUTH=site), with Google or
 * an emailed link, instead of through Cloudflare Access (CONTESORA_AUTH=access,
 * the default). What the plan asks of it (opening-contesora.md, phase 2):
 *
 * - a session is a random 256-bit id in a Secure, HttpOnly, SameSite=Lax
 *   cookie; the database keeps only its hash, and it expires;
 * - Google sign-in is the authorization-code flow with state, nonce and PKCE,
 *   and the ID token is verified against Google's keys and this client;
 * - Apple sign-in uses state and nonce, verifies Apple's ID token, and signs
 *   its client secret with the Apple key for five minutes at a time;
 * - GitHub sign-in uses state and PKCE, and takes only a verified address from
 *   the account's email list;
 * - an emailed link is single use, lasts fifteen minutes, is kept as a hash,
 *   and is finished by a button rather than by opening it (mail scanners open
 *   links);
 * - asking for a link says the same thing whether or not the address may sign
 *   in, and is rate limited by address and by client;
 * - every request that changes something must come from the site's own
 *   origin;
 * - while sign-up is by invitation (CONTESORA_SIGNUP=invite, the default), an
 *   address may sign in only if it is invited, already has an account, or is
 *   the operator's.
 */

export const SESSION_COOKIE = '__Host-contesora_session';
const FLOW_COOKIE = '__Host-contesora_flow';
const SESSION_DAYS = 30;
const LINK_MINUTES = 15;
const FLOW_MINUTES = 10;

const GITHUB = {
  authUrl: 'https://github.com/login/oauth/authorize',
  tokenUrl: 'https://github.com/login/oauth/access_token',
  apiUrl: 'https://api.github.com',
};

const APPLE = {
  authUrl: 'https://appleid.apple.com/auth/authorize',
  tokenUrl: 'https://appleid.apple.com/auth/token',
  jwksUrl: 'https://appleid.apple.com/auth/keys',
  issuer: 'https://appleid.apple.com',
};

const GOOGLE = {
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
  issuers: ['https://accounts.google.com', 'accounts.google.com'],
};

export const authMode = () => ((env('AUTH') ?? 'access').toLowerCase() === 'site' ? 'site' : 'access');

export function siteAuthConfig(overrides = {}) {
  const origin = (overrides.origin ?? env('SITE_ORIGIN') ?? '').replace(/\/+$/, '');
  const clientId = overrides.google?.clientId ?? env('GOOGLE_CLIENT_ID');
  const clientSecret = overrides.google?.clientSecret ?? env('GOOGLE_CLIENT_SECRET');
  const appleTeam = overrides.apple?.teamId ?? env('APPLE_TEAM_ID');
  const appleClient = overrides.apple?.clientId ?? env('APPLE_SERVICES_ID');
  const appleKeyId = overrides.apple?.keyId ?? env('APPLE_KEY_ID');
  const appleKeyB64 = env('APPLE_PRIVATE_KEY_B64');
  const appleKey = overrides.apple?.privateKey ?? (appleKeyB64 ? Buffer.from(appleKeyB64, 'base64').toString('utf8') : null);
  const githubId = overrides.github?.clientId ?? env('GITHUB_CLIENT_ID');
  const githubSecret = overrides.github?.clientSecret ?? env('GITHUB_CLIENT_SECRET');
  const resendKey = overrides.email?.resendKey ?? env('RESEND_API_KEY');
  const from = overrides.email?.from ?? env('EMAIL_FROM') ?? 'Contesora <signin@contesora.com>';
  return {
    origin,
    signup: (overrides.signup ?? env('SIGNUP') ?? 'invite').toLowerCase() === 'open' ? 'open' : 'invite',
    google: clientId && clientSecret ? { ...GOOGLE, clientId, clientSecret, ...(overrides.google ?? {}) } : null,
    github: githubId && githubSecret ? { ...GITHUB, clientId: githubId, clientSecret: githubSecret, ...(overrides.github ?? {}) } : null,
    apple: appleTeam && appleClient && appleKeyId && appleKey
      ? { ...APPLE, teamId: appleTeam, clientId: appleClient, keyId: appleKeyId, privateKey: appleKey, ...(overrides.apple ?? {}) } : null,
    email: overrides.sendEmail || resendKey ? { from, send: overrides.sendEmail ?? resendSender(resendKey) } : null,
    operatorEmail: (env('OPERATOR_EMAIL') ?? '').trim().toLowerCase(),
  };
}

/** Refuses to start a site with no address of its own; warns when nobody could sign in. */
export function checkSiteAuthConfig(config = siteAuthConfig()) {
  if (!/^https:\/\//.test(config.origin)) throw new Error('CONTESORA_AUTH=site needs CONTESORA_SITE_ORIGIN, the https address people use');
  if (!config.google && !config.github && !config.apple && !config.email) {
    // The public pages still need to be up (Google checks them before it will
    // finish setting up sign-in), so this says so rather than refusing to start.
    console.warn('sign-in: no way in is set up yet (CONTESORA_GOOGLE_CLIENT_ID and _SECRET, CONTESORA_GITHUB_CLIENT_ID and _SECRET, the CONTESORA_APPLE_* settings, or CONTESORA_RESEND_API_KEY); nobody can sign in');
  }
  return config;
}

function resendSender(key) {
  return async ({ from, to, subject, text, html }) => {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`the email service answered ${response.status}`);
  };
}

/**
 * The sign-in email. Mail filters distrust a message that is little more than
 * a link, so this one says who sent it, why, and what the link does, shows
 * the address it goes to as plain text beside the button, carries a plain-text
 * twin, and has no images or tracking.
 */
export function signInEmail(url, origin) {
  const site = origin.replace(/^https?:\/\//, '');
  const text = [
    'Sign in to Contesora',
    '',
    `Someone asked to sign in to Contesora (${site}) with this email address. If it was you, open this link:`,
    '',
    url,
    '',
    'The link works once, for fifteen minutes, and signs in whoever opens it, so do not forward this email.',
    '',
    'If you did not ask to sign in, you can ignore this email; nothing happens unless the link is opened.',
    '',
    `Contesora, ${site}`,
  ].join('\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign in to Contesora</title></head>
<body style="margin:0;padding:0;background:#faf8f4;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf8f4;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e4ded5;border-radius:8px;">
<tr><td style="padding:32px 32px 8px;font-family:Georgia,'Times New Roman',serif;color:#2b2723;">
<h1 style="margin:0 0 16px;font-size:24px;line-height:1.3;font-weight:bold;">Sign in to Contesora</h1>
<p style="margin:0 0 20px;font-size:16px;line-height:1.6;">Someone asked to sign in to Contesora (${site}) with this email address. If it was you, use the button below.</p>
<p style="margin:0 0 24px;"><a href="${url}" style="display:inline-block;background:#8a3b1e;color:#fbf7f2;text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;padding:12px 20px;border-radius:6px;">Sign in to Contesora</a></p>
<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#6b645c;">Or open this address:</p>
<p style="margin:0 0 24px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;word-break:break-all;"><a href="${url}" style="color:#8a3b1e;">${url}</a></p>
<p style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:#6b645c;">The link works once, for fifteen minutes, and signs in whoever opens it, so do not forward this email. If you did not ask to sign in, you can ignore it; nothing happens unless the link is opened.</p>
</td></tr>
<tr><td style="padding:16px 32px 28px;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#8a8279;border-top:1px solid #efe9e0;">Contesora &middot; ${site}</td></tr>
</table></td></tr></table>
</body></html>`;
  return { subject: 'Sign in to Contesora', text, html };
}

const token = () => randomBytes(32).toString('base64url');
const hash = (value) => createHash('sha256').update(String(value)).digest('hex');
const normalize = (email) => String(email ?? '').trim().toLowerCase();
const looksLikeEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0) out[part.slice(0, at).trim()] = decodeURIComponent(part.slice(at + 1).trim());
  }
  return out;
}

const cookie = (name, value, seconds, sameSite = 'Lax') =>
  `${name}=${encodeURIComponent(value)}; Path=/; Secure; HttpOnly; SameSite=${sameSite}; Max-Age=${seconds}`;

/**
 * Apple answers by posting a form back to the site from appleid.apple.com. A
 * Lax cookie is not sent on a cross-site post, so the cookie that ties an
 * Apple sign-in to the browser that started it is SameSite=None, and lives
 * only for that sign-in.
 */
const APPLE_FLOW_COOKIE = '__Host-contesora_apple_flow';
const APPLE_CALLBACK_PATH = '/api/auth/apple/callback';

/** Whether an address may sign in, under the sign-up rule. */
export async function mayEnter(email, config) {
  if (config.signup === 'open') return true;
  if (config.operatorEmail && email === config.operatorEmail) return true;
  if (await accountByEmail(email)) return true;
  return Boolean(await db.get('SELECT 1 AS ok FROM invites WHERE email = ?', email));
}

/** A name as a person would write it: trimmed, one space between words, no control characters. */
export function cleanName(value) {
  const name = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return name.length > 80 ? name.slice(0, 80).trim() : name;
}

async function startSession(res, email, method, name = '') {
  const account = await ensureAccount(email, { displayName: name });
  // A name from Google fills in an account that has none; a name the person
  // has set themselves is never overwritten.
  if (name && !account.display_name) await db.run('UPDATE accounts SET display_name = ? WHERE id = ?', name, account.id);
  await db.run('UPDATE invites SET accepted_at = now() WHERE email = ? AND accepted_at IS NULL', account.email);
  const id = token();
  await db.run(
    `INSERT INTO sessions (id_hash, account_id, method, expires_at) VALUES (?, ?, ?, now() + interval '${SESSION_DAYS} days')`,
    hash(id), account.id, method,
  );
  res.append('Set-Cookie', cookie(SESSION_COOKIE, id, SESSION_DAYS * 86400));
  return account;
}

/** The account a request's session cookie belongs to, or null. */
export async function sessionAccount(req) {
  const id = cookies(req)[SESSION_COOKIE];
  if (!id) return null;
  const row = await db.get(`
    SELECT a.*, s.id_hash AS "sessionHash", s.last_seen_at AS "sessionSeen"
    FROM sessions s JOIN accounts a ON a.id = s.account_id
    WHERE s.id_hash = ? AND s.expires_at > now()
  `, hash(id));
  if (!row) return null;
  if (Date.now() - new Date(row.sessionSeen).getTime() > 3_600_000) {
    await db.run('UPDATE sessions SET last_seen_at = now() WHERE id_hash = ?', row.sessionHash);
  }
  return row;
}

/** A few tries per window, per key, in this process. */
function limiter(max, windowMs) {
  const seen = new Map();
  return (key) => {
    const now = Date.now();
    const recent = (seen.get(key) ?? []).filter((at) => now - at < windowMs);
    if (recent.length >= max) { seen.set(key, recent); return false; }
    recent.push(now);
    seen.set(key, recent);
    if (seen.size > 10_000) seen.clear();
    return true;
  };
}

const clientOf = (req) => req.get('cf-connecting-ip') || req.ip;
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Who is asking, on a public site that signs people in itself. Anyone may load
 * the app and the sign-in routes; data needs a session.
 */
export function siteIdentity(config) {
  const home = new URL(config.origin || 'https://invalid.invalid').hostname;
  return async (req, res, next) => {
    // One address: the session cookie and the origin rule belong to it.
    if (req.hostname === `www.${home}`) return res.redirect(301, `${config.origin}${req.originalUrl}`);
    if (req.get(RENDER_HEADER) !== undefined) {
      const account = holdsRenderPass(req) ? await accountById(req.get(RENDER_ACCOUNT_HEADER)) : null;
      if (!account) return res.status(401).json({ error: 'Sign in to Contesora first.', signInRequired: true });
      req.account = account;
      return next();
    }
    // A change must come from a page on this site: the cookie alone does not
    // say who made the request.
    // Apple's answer is a form posted from appleid.apple.com; its state, its
    // own cookie and the signed ID token stand in for the origin there.
    // A runner is not a browser: it carries its own bearer token, which no other
    // site can make a browser send, so the origin rule and sessions are not its.
    if (req.path.startsWith('/api/runner/')) return next();
    if (UNSAFE.has(req.method) && req.get('origin') !== config.origin && req.path !== APPLE_CALLBACK_PATH) {
      return res.status(403).json({ error: 'That request did not come from this site.' });
    }
    const account = await sessionAccount(req).catch(() => null);
    if (account) req.account = account;
    const aboutData = req.path.startsWith('/api/') || req.path.startsWith('/media-files/');
    if (account || !aboutData || req.path === '/api/health' || req.path.startsWith('/api/auth/')
      || req.path === '/api/editions' || req.path.startsWith('/api/editions/')) return next();
    return res.status(401).json({ error: 'Sign in to Contesora first.', signInRequired: true });
  };
}

export function siteAuthRouter(config) {
  const router = Router();
  const perAddress = limiter(5, 15 * 60_000);
  const perClient = limiter(20, 60 * 60_000);
  const verifyTries = limiter(30, 15 * 60_000);
  const googleKeys = config.google ? createRemoteJWKSet(new URL(config.google.jwksUrl)) : null;
  const callback = `${config.origin}/api/auth/google/callback`;

  router.get('/providers', (_req, res) => {
    res.json({ google: Boolean(config.google), github: Boolean(config.github), apple: Boolean(config.apple), email: Boolean(config.email), signup: config.signup });
  });

  router.get('/google/start', async (_req, res) => {
    if (!config.google) return res.status(404).json({ error: 'Google sign-in is not set up here.' });
    const state = token();
    const verifier = token();
    const nonce = token();
    await db.run(
      `INSERT INTO sign_in_flows (state_hash, verifier, nonce, provider, expires_at) VALUES (?, ?, ?, 'google', now() + interval '${FLOW_MINUTES} minutes')`,
      hash(state), verifier, nonce,
    );
    const url = new URL(config.google.authUrl);
    url.search = new URLSearchParams({
      client_id: config.google.clientId,
      redirect_uri: callback,
      response_type: 'code',
      // The address signs you in; the name fills in a new account's name.
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    res.append('Set-Cookie', cookie(FLOW_COOKIE, state, FLOW_MINUTES * 60));
    return res.redirect(302, url.toString());
  });

  router.get('/google/callback', async (req, res) => {
    const back = (outcome) => {
      res.append('Set-Cookie', cookie(FLOW_COOKIE, '', 0));
      return res.redirect(302, `/signin?signin=${outcome}`);
    };
    if (!config.google) return back('failed');
    const state = String(req.query.state ?? '');
    if (!state || cookies(req)[FLOW_COOKIE] !== state) return back('failed');
    const flow = await db.get(
      "DELETE FROM sign_in_flows WHERE state_hash = ? AND expires_at > now() AND provider = 'google' RETURNING verifier, nonce",
      hash(state),
    );
    if (!flow) return back('failed');
    if (req.query.error || !req.query.code) return back('cancelled');
    try {
      const exchanged = await fetch(config.google.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: String(req.query.code),
          client_id: config.google.clientId,
          client_secret: config.google.clientSecret,
          redirect_uri: callback,
          grant_type: 'authorization_code',
          code_verifier: flow.verifier,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const tokens = await exchanged.json();
      if (!exchanged.ok || !tokens.id_token) throw new Error(`token exchange answered ${exchanged.status}`);
      const { payload } = await jwtVerify(tokens.id_token, googleKeys, {
        issuer: config.google.issuers,
        audience: config.google.clientId,
      });
      if (payload.nonce !== flow.nonce) throw new Error('the sign-in did not match the one started here');
      if (payload.email_verified !== true) throw new Error('Google has not verified that address');
      const email = normalize(payload.email);
      if (!(await mayEnter(email, config))) return back('not-invited');
      await startSession(res, email, 'google', cleanName(payload.name));
      res.append('Set-Cookie', cookie(FLOW_COOKIE, '', 0));
      return res.redirect(302, '/');
    } catch (error) {
      console.warn(`sign-in: Google sign-in failed: ${error.message}`);
      return back('failed');
    }
  });

  /**
   * GitHub. Not OpenID Connect, so there is no ID token to verify: the site
   * exchanges the code (with state and PKCE) for a token, asks GitHub for the
   * account's name and its verified email addresses, and uses one of those. An
   * address that may already sign in (the operator's, an invited one, one with
   * an account) is preferred; otherwise the primary one.
   */
  const githubCallback = `${config.origin}/api/auth/github/callback`;

  router.get('/github/start', async (_req, res) => {
    if (!config.github) return res.status(404).json({ error: 'GitHub sign-in is not set up here.' });
    const state = token();
    const verifier = token();
    await db.run(
      `INSERT INTO sign_in_flows (state_hash, verifier, nonce, provider, expires_at) VALUES (?, ?, '', 'github', now() + interval '${FLOW_MINUTES} minutes')`,
      hash(state), verifier,
    );
    const url = new URL(config.github.authUrl);
    url.search = new URLSearchParams({
      client_id: config.github.clientId,
      redirect_uri: githubCallback,
      scope: 'read:user user:email',
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      allow_signup: 'false',
    }).toString();
    res.append('Set-Cookie', cookie(FLOW_COOKIE, state, FLOW_MINUTES * 60));
    return res.redirect(302, url.toString());
  });

  router.get('/github/callback', async (req, res) => {
    const back = (outcome) => {
      res.append('Set-Cookie', cookie(FLOW_COOKIE, '', 0));
      return res.redirect(302, `/signin?signin=${outcome}`);
    };
    if (!config.github) return back('failed');
    const state = String(req.query.state ?? '');
    if (!state || cookies(req)[FLOW_COOKIE] !== state) return back('failed');
    const flow = await db.get(
      "DELETE FROM sign_in_flows WHERE state_hash = ? AND expires_at > now() AND provider = 'github' RETURNING verifier",
      hash(state),
    );
    if (!flow) return back('failed');
    if (req.query.error || !req.query.code) return back('cancelled');
    try {
      const exchanged = await fetch(config.github.tokenUrl, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: config.github.clientId,
          client_secret: config.github.clientSecret,
          code: String(req.query.code),
          redirect_uri: githubCallback,
          code_verifier: flow.verifier,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const tokens = await exchanged.json();
      if (!exchanged.ok || !tokens.access_token) throw new Error(`token exchange answered ${exchanged.status} ${tokens.error ?? ''}`);
      const ask = (path) => fetch(`${config.github.apiUrl}${path}`, {
        headers: {
          authorization: `Bearer ${tokens.access_token}`,
          accept: 'application/vnd.github+json',
          'user-agent': 'Contesora',
        },
        signal: AbortSignal.timeout(15_000),
      }).then(async (r) => { if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${path}`); return r.json(); });
      const [user, emails] = await Promise.all([ask('/user'), ask('/user/emails')]);
      const verified = (Array.isArray(emails) ? emails : [])
        .filter((e) => e?.verified === true && looksLikeEmail(normalize(e.email)))
        .map((e) => ({ email: normalize(e.email), primary: e.primary === true }))
        .sort((a, b) => Number(b.primary) - Number(a.primary));
      if (!verified.length) return back('failed');
      let chosen = null;
      for (const candidate of verified) {
        if (await mayEnter(candidate.email, config)) { chosen = candidate.email; break; }
      }
      if (!chosen) return back('not-invited');
      await startSession(res, chosen, 'github', cleanName(user?.name || user?.login));
      res.append('Set-Cookie', cookie(FLOW_COOKIE, '', 0));
      return res.redirect(302, '/');
    } catch (error) {
      console.warn(`sign-in: GitHub sign-in failed: ${error.message}`);
      return back('failed');
    }
  });

  /**
   * Apple. OpenID Connect with state and nonce (Apple has no PKCE for the
   * web), answered by a form post. The client secret is a short-lived token
   * signed with the Apple key. Apple gives the name only the first time a
   * person signs in, in the posted `user` field, and may give a private relay
   * address when the person hides their email: that address can sign in only
   * if it is the one invited.
   */
  const appleKeys = config.apple ? createRemoteJWKSet(new URL(config.apple.jwksUrl)) : null;
  const appleCallback = `${config.origin}${APPLE_CALLBACK_PATH}`;
  const appleSecret = async () => new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: config.apple.keyId })
    .setIssuer(config.apple.teamId)
    .setSubject(config.apple.clientId)
    .setAudience(config.apple.issuer)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(await importPKCS8(config.apple.privateKey, 'ES256'));

  router.get('/apple/start', async (_req, res) => {
    if (!config.apple) return res.status(404).json({ error: 'Apple sign-in is not set up here.' });
    const state = token();
    const nonce = token();
    await db.run(
      `INSERT INTO sign_in_flows (state_hash, verifier, nonce, provider, expires_at) VALUES (?, '', ?, 'apple', now() + interval '${FLOW_MINUTES} minutes')`,
      hash(state), nonce,
    );
    const url = new URL(config.apple.authUrl);
    url.search = new URLSearchParams({
      client_id: config.apple.clientId,
      redirect_uri: appleCallback,
      response_type: 'code',
      response_mode: 'form_post',
      scope: 'name email',
      state,
      nonce,
    }).toString();
    res.append('Set-Cookie', cookie(APPLE_FLOW_COOKIE, state, FLOW_MINUTES * 60, 'None'));
    return res.redirect(302, url.toString());
  });

  router.post('/apple/callback', express.urlencoded({ extended: false, limit: '16kb' }), async (req, res) => {
    const back = (outcome) => {
      res.append('Set-Cookie', cookie(APPLE_FLOW_COOKIE, '', 0, 'None'));
      return res.redirect(303, `/signin?signin=${outcome}`);
    };
    if (!config.apple) return back('failed');
    const state = String(req.body?.state ?? '');
    if (!state || cookies(req)[APPLE_FLOW_COOKIE] !== state) return back('failed');
    const flow = await db.get(
      "DELETE FROM sign_in_flows WHERE state_hash = ? AND expires_at > now() AND provider = 'apple' RETURNING nonce",
      hash(state),
    );
    if (!flow) return back('failed');
    if (req.body?.error || !req.body?.code) return back('cancelled');
    try {
      const exchanged = await fetch(config.apple.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: config.apple.clientId,
          client_secret: await appleSecret(),
          code: String(req.body.code),
          grant_type: 'authorization_code',
          redirect_uri: appleCallback,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const tokens = await exchanged.json();
      if (!exchanged.ok || !tokens.id_token) throw new Error(`token exchange answered ${exchanged.status} ${tokens.error ?? ''}`);
      const { payload } = await jwtVerify(tokens.id_token, appleKeys, { issuer: config.apple.issuer, audience: config.apple.clientId });
      if (payload.nonce !== flow.nonce) throw new Error('the sign-in did not match the one started here');
      if (!(payload.email_verified === true || payload.email_verified === 'true')) throw new Error('Apple has not verified that address');
      const email = normalize(payload.email);
      if (!looksLikeEmail(email)) throw new Error('Apple gave no address');
      if (!(await mayEnter(email, config))) return back('not-invited');
      let name = '';
      try {
        const user = JSON.parse(String(req.body.user ?? '{}'));
        name = cleanName([user?.name?.firstName, user?.name?.lastName].filter(Boolean).join(' '));
      } catch { name = ''; }
      await startSession(res, email, 'apple', name);
      res.append('Set-Cookie', cookie(APPLE_FLOW_COOKIE, '', 0, 'None'));
      return res.redirect(303, '/');
    } catch (error) {
      console.warn(`sign-in: Apple sign-in failed: ${error.message}`);
      return back('failed');
    }
  });

  router.post('/email', async (req, res) => {
    if (!config.email) return res.status(404).json({ error: 'Email sign-in is not set up here.' });
    const email = normalize(req.body?.email);
    if (!looksLikeEmail(email)) return res.status(400).json({ error: 'That does not look like an email address.' });
    if (!perClient(clientOf(req)) || !perAddress(email)) {
      return res.status(429).json({ error: 'Too many sign-in links asked for. Wait a few minutes and try again.' });
    }
    const said = { sent: true, message: 'If that address can sign in here, a link is on its way. It works once, for fifteen minutes.' };
    if (!(await mayEnter(email, config))) return res.json(said);
    const link = token();
    await db.run(
      `INSERT INTO sign_in_links (token_hash, email, expires_at) VALUES (?, ?, now() + interval '${LINK_MINUTES} minutes')`,
      hash(link), email,
    );
    const url = `${config.origin}/signin?signin=${link}`;
    try {
      await config.email.send({ from: config.email.from, to: email, ...signInEmail(url, config.origin) });
    } catch (error) {
      console.warn(`sign-in: the link email was not sent: ${error.message}`);
      return res.status(502).json({ error: 'The email could not be sent. Try again in a minute.' });
    }
    return res.json(said);
  });

  router.post('/email/verify', async (req, res) => {
    if (!config.email) return res.status(404).json({ error: 'Email sign-in is not set up here.' });
    if (!verifyTries(clientOf(req))) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
    const used = await db.get(
      'UPDATE sign_in_links SET used_at = now() WHERE token_hash = ? AND used_at IS NULL AND expires_at > now() RETURNING email',
      hash(req.body?.token ?? ''),
    );
    const stale = { error: 'That link has expired or was already used. Ask for a new one.' };
    if (!used) return res.status(400).json(stale);
    if (!(await mayEnter(used.email, config))) return res.status(400).json(stale);
    const account = await startSession(res, used.email, 'email');
    return res.json({ signedIn: true, email: account.email });
  });

  router.post('/signout', async (req, res) => {
    const id = cookies(req)[SESSION_COOKIE];
    if (id) await db.run('DELETE FROM sessions WHERE id_hash = ?', hash(id));
    res.append('Set-Cookie', cookie(SESSION_COOKIE, '', 0));
    return res.json({ signedOut: true });
  });

  return router;
}
