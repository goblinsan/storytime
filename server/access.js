import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from './env.js';
import { accountById, ensureAccount } from './accounts.js';

/**
 * Who is asking, on the public site.
 *
 * The public site sits behind Cloudflare Access: people sign in there, with an
 * invite list the operator keeps in Zero Trust, and Cloudflare forwards a
 * signed token naming the address they signed in with. This checks that
 * signature against Cloudflare's published keys for the operator's team and the
 * application's own audience tag, so a token minted for another application, or
 * a header a client made up, is refused. The address becomes the account.
 *
 * The operator profile never mounts this: the operator's instance has no login.
 */

export const JWT_HEADER = 'cf-access-jwt-assertion';

/**
 * Paths the public site answers to anyone: the deploy's health check runs from
 * localhost, before any sign-in, and the privacy policy and terms are public.
 */
export const OPEN_PATHS = new Set(['/api/health', '/privacy', '/terms']);

export function accessConfig() {
  const team = env('ACCESS_TEAM_DOMAIN');
  const audience = env('ACCESS_AUD');
  if (!team || !audience) {
    throw new Error(
      'the public profile needs CONTESORA_ACCESS_TEAM_DOMAIN and CONTESORA_ACCESS_AUD: ' +
        'the Cloudflare Access team domain and the application audience tag',
    );
  }
  const issuer = `https://${team.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  return { issuer, audience, certs: new URL('/cdn-cgi/access/certs', issuer) };
}

/**
 * A function from a token to the identity it proves. `keys` may be a local key
 * set (tests); otherwise the team's published keys are fetched and cached.
 */
export function accessVerifier({ issuer, audience, certs, keys } = accessConfig()) {
  const jwks = keys ?? createRemoteJWKSet(certs);
  return async (token) => {
    const { payload } = await jwtVerify(token, jwks, { issuer, audience });
    const email = String(payload.email ?? '').trim();
    if (!email) throw new Error('the Access token names no email');
    return { email, subject: payload.sub ?? null };
  };
}

/**
 * The server's own browser, rendering a PDF for somebody (server/pdf.js),
 * loads the print view from this process with no Access token. It carries this
 * pass instead: a secret made fresh when the process starts, which never leaves
 * it except to that browser, and only on requests back to this server. The
 * pass names the account that asked, so the render sees exactly what they may.
 */
export const RENDER_HEADER = 'x-contesora-render';
export const RENDER_ACCOUNT_HEADER = 'x-contesora-render-account';
const RENDER_SECRET = randomBytes(32).toString('hex');

export const renderPass = (account) => ({ [RENDER_HEADER]: RENDER_SECRET, [RENDER_ACCOUNT_HEADER]: account.id });

export function holdsRenderPass(req) {
  const given = Buffer.from(String(req.get(RENDER_HEADER) ?? ''));
  const secret = Buffer.from(RENDER_SECRET);
  return given.length === secret.length && timingSafeEqual(given, secret);
}

/**
 * Express middleware: refuses a request with no verifiable Access token, and
 * otherwise puts the account on `req.account`.
 */
export function accessIdentity({ verify } = {}) {
  // Built on first use, so an app can be constructed (the route inventory,
  // tests) without Access configured; the server checks the configuration
  // itself before it listens (server/index.js).
  let verifier = verify;
  return async (req, res, next) => {
    if (OPEN_PATHS.has(req.path) || /^\/(api\/editions|api\/runner|editions|read)(\/|$)/.test(req.path)) return next();
    if (req.get(RENDER_HEADER) !== undefined) {
      const account = holdsRenderPass(req) ? await accountById(req.get(RENDER_ACCOUNT_HEADER)) : null;
      if (!account) return res.status(401).json({ error: 'Sign in to Contesora first.' });
      req.account = account;
      return next();
    }
    const token = req.get(JWT_HEADER);
    if (!token) return res.status(401).json({ error: 'Sign in to Contesora first.' });
    try {
      verifier ??= accessVerifier();
      const identity = await verifier(token);
      req.account = await ensureAccount(identity.email);
      return next();
    } catch {
      return res.status(401).json({ error: 'Your sign-in could not be verified. Sign in again.' });
    }
  };
}
