/**
 * Signing in to the public site itself (CONTESORA_AUTH=site): sessions, an
 * emailed link, Google with state, nonce and PKCE (against a fake Google that
 * signs real tokens), the invite list, rate limits and the origin rule.
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { SignJWT, exportJWK, exportPKCS8, generateKeyPair } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

const ORIGIN = 'https://contesora.test';
const ISSUER = 'https://accounts.google.test';
const CLIENT = 'client-id.apps.test';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

let db;
let app;
let accounts;
let NOTICE;
let privateKey;
let google;
const outbox = [];
// What the fake Google will say about whoever signs in next.
let nextSignIn = { email: 'wren@example.com', email_verified: true };
const codes = new Map();
const ghCodes = new Map();
const appleCodes = new Map();
let appleClientKey;
const ghTokens = new Map();

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  await db.run('DELETE FROM invites');
  accounts = await import('../accounts.js');
  ({ NOTICE } = await import('../privacy.js'));
  appleClientKey = await generateKeyPair('ES256', { extractable: true });
  const applePem = await exportPKCS8(appleClientKey.privateKey);
  const keys = await generateKeyPair('RS256');
  privateKey = keys.privateKey;
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'g1', alg: 'RS256', use: 'sig' };
  google = http.createServer((req, res) => {
    if (req.url.startsWith('/certs')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ keys: [jwk] })); return; }
    if (req.url.startsWith('/apple/keys')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ keys: [jwk] })); return; }
    if (req.url.startsWith('/apple/token')) {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        const form = new URLSearchParams(body);
        const flow = appleCodes.get(form.get('code'));
        let secretOk = false;
        try {
          const { jwtVerify: verify } = await import('jose');
          const { payload, protectedHeader } = await verify(form.get('client_secret'), appleClientKey.publicKey, { issuer: 'TEAM123', audience: 'https://apple.test' });
          secretOk = payload.sub === 'com.contesora.test' && protectedHeader.kid === 'KEY123' && protectedHeader.alg === 'ES256';
        } catch { secretOk = false; }
        res.writeHead(200, { 'content-type': 'application/json' });
        if (!flow || !secretOk || form.get('client_id') !== 'com.contesora.test') { res.end(JSON.stringify({ error: 'invalid_client' })); return; }
        const idToken = await new SignJWT({ ...flow.claims, nonce: flow.nonce })
          .setProtectedHeader({ alg: 'RS256', kid: 'g1' }).setIssuer('https://apple.test').setAudience('com.contesora.test')
          .setIssuedAt().setExpirationTime('5m').sign(privateKey);
        res.end(JSON.stringify({ id_token: idToken, access_token: 'unused' }));
      });
      return;
    }
    if (req.url.startsWith('/gh/token')) {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        const form = new URLSearchParams(body);
        const flow = ghCodes.get(form.get('code'));
        const challenge = flow && (await import('node:crypto')).createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        res.writeHead(200, { 'content-type': 'application/json' });
        if (!flow || challenge !== flow.challenge || form.get('client_secret') !== 'gh-shh') { res.end(JSON.stringify({ error: 'bad_verification_code' })); return; }
        const access = `gh-token-${Math.random()}`;
        ghTokens.set(access, flow.account);
        res.end(JSON.stringify({ access_token: access, token_type: 'bearer' }));
      });
      return;
    }
    if (req.url.startsWith('/gh/api/')) {
      const account = ghTokens.get(String(req.headers.authorization ?? '').replace('Bearer ', ''));
      if (!account) { res.writeHead(401); res.end('{}'); return; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.url.endsWith('/user/emails') ? account.emails : { login: account.login, name: account.name ?? null }));
      return;
    }
    if (req.url.startsWith('/token')) {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        const form = new URLSearchParams(body);
        const flow = codes.get(form.get('code'));
        const challenge = flow && (await import('node:crypto')).createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (!flow || challenge !== flow.challenge || form.get('client_secret') !== 'shh') { res.writeHead(400); res.end('{}'); return; }
        const idToken = await new SignJWT({ ...flow.claims, nonce: flow.nonce })
          .setProtectedHeader({ alg: 'RS256', kid: 'g1' }).setIssuer(ISSUER).setAudience(CLIENT)
          .setIssuedAt().setExpirationTime('5m').sign(privateKey);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id_token: idToken }));
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((resolve) => google.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${google.address().port}`;
  const { createApp } = await import('../app.js');
  app = createApp({
    profile: 'public',
    auth: {
      mode: 'site',
      origin: ORIGIN,
      google: { clientId: CLIENT, clientSecret: 'shh', tokenUrl: `${base}/token`, jwksUrl: `${base}/certs`, issuers: [ISSUER] },
      github: { clientId: 'gh-client', clientSecret: 'gh-shh', authUrl: 'https://github.test/login/oauth/authorize', tokenUrl: `${base}/gh/token`, apiUrl: `${base}/gh/api` },
      apple: { teamId: 'TEAM123', clientId: 'com.contesora.test', keyId: 'KEY123', privateKey: applePem, authUrl: 'https://apple.test/auth/authorize', tokenUrl: `${base}/apple/token`, jwksUrl: `${base}/apple/keys`, issuer: 'https://apple.test' },
      sendEmail: async (message) => { outbox.push(message); },
    },
  });
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  await db.run('DELETE FROM invites');
  await db.close();
  await new Promise((resolve) => google.close(resolve));
});

beforeEach(() => { outbox.length = 0; });

const cookieFrom = (res, name = '__Host-contesora_session') => {
  const line = (res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${name}=`));
  return line ? line.split(';')[0] : null;
};
const post = (url) => request(app).post(url).set('origin', ORIGIN);
const invite = (email) => db.run('INSERT INTO invites (email) VALUES (?) ON CONFLICT DO NOTHING', email);
const accept = async (cookie) => post('/api/account/consent').set('cookie', cookie).send({ version: NOTICE.version });

async function signInByEmail(email) {
  await post('/api/auth/email').send({ email });
  const link = outbox.at(-1).text.match(/\?signin=([\w-]+)/)[1];
  const done = await post('/api/auth/email/verify').send({ token: link });
  return { done, cookie: cookieFrom(done), link };
}

describe('without a session', () => {
  it('loads the sign-in routes and refuses every data route', async () => {
    expect((await request(app).get('/api/health')).status).toBe(200);
    expect((await request(app).get('/api/auth/providers')).body).toEqual({ google: true, github: true, apple: true, email: true, signup: 'invite' });
    const inventory = JSON.parse(readFileSync(path.join(root, 'docs', 'route-inventory', 'public.json'), 'utf8')).routes;
    const open = [];
    // Published works are public by design (editions.test.js).
    for (const line of inventory.filter((l) => /^GET \/api\//.test(l) && !/\/api\/(health|auth|editions)/.test(l))) {
      const res = await request(app).get(line.split(' ')[1].replace(/:(\w+)/g, 'x'));
      if (res.status !== 401) open.push(`${line} -> ${res.status}`);
    }
    expect(open).toEqual([]);
    expect((await request(app).get('/media-files/abcdef0123456789.png')).body.signInRequired).toBe(true);
  });

  it('shows somebody not signed in a front page that says what Contesora is and how it uses Google', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('A writing studio for building story worlds');
    expect(res.text).toContain('href="/signin"');
    expect(res.text).toContain('href="/privacy"');
    expect(res.text).toContain('href="/terms"');
    expect(res.text).toMatch(/Google, GitHub or Apple sign-in only to know who you are/);
  });

  it('shows the privacy policy and terms to anyone, the policy being the notice people accept', async () => {
    const { NOTICE } = await import('../privacy.js');
    const privacy = await request(app).get('/privacy');
    expect(privacy.status).toBe(200);
    expect(privacy.headers['content-type']).toMatch(/text\/html/);
    for (const section of NOTICE.sections) expect(privacy.text).toContain(section.heading);
    expect(privacy.text).toContain(`version ${NOTICE.version}`);
    const terms = await request(app).get('/terms');
    expect(terms.status).toBe(200);
    expect(terms.text).toContain('Terms of service');
  });

  it('asks Google for the email address and the name', async () => {
    const start = await request(app).get('/api/auth/google/start');
    expect(new URL(start.headers.location).searchParams.get('scope')).toBe('openid email profile');
  });

  it('sends www to the one address the sign-in belongs to', async () => {
    const res = await request(app).get('/universes?x=1').set('host', 'www.contesora.test');
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe(`${ORIGIN}/universes?x=1`);
  });

  it('refuses a change that did not come from the site, whoever sends it', async () => {
    expect((await request(app).post('/api/auth/email').set('origin', 'https://elsewhere.test').send({ email: 'a@b.co' })).status).toBe(403);
    expect((await request(app).post('/api/auth/email').send({ email: 'a@b.co' })).status).toBe(403);
  });
});

describe('an emailed link', () => {
  it('says the same thing for an address that may not sign in, and sends nothing', async () => {
    const res = await post('/api/auth/email').send({ email: 'stranger@example.com' });
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/If that address can sign in here/);
    expect(outbox).toHaveLength(0);
  });

  it('signs an invited address in once, with a session cookie that works and holds only a hash', async () => {
    await invite('tam@example.com');
    const { done, cookie, link } = await signInByEmail('Tam@Example.com');
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ signedIn: true, email: 'tam@example.com' });
    expect(done.headers['set-cookie'].join(';')).toMatch(/HttpOnly/);
    expect(done.headers['set-cookie'].join(';')).toMatch(/Secure/);
    expect(done.headers['set-cookie'].join(';')).toMatch(/SameSite=Lax/);
    expect(outbox[0].to).toBe('tam@example.com');
    const me = await request(app).get('/api/account').set('cookie', cookie);
    expect(me.body).toMatchObject({ email: 'tam@example.com', signIn: 'site', consented: false });
    const raw = decodeURIComponent(cookie.split('=')[1]);
    expect(await db.get('SELECT 1 FROM sessions WHERE id_hash = ?', raw)).toBeNull();
    expect((await db.get('SELECT accepted_at FROM invites WHERE email = ?', 'tam@example.com')).accepted_at).toBeTruthy();
    // Single use.
    expect((await post('/api/auth/email/verify').send({ token: link })).status).toBe(400);
  });

  it('refuses an expired link', async () => {
    await invite('late@example.com');
    await post('/api/auth/email').send({ email: 'late@example.com' });
    const link = outbox.at(-1).text.match(/\?signin=([\w-]+)/)[1];
    await db.run("UPDATE sign_in_links SET expires_at = now() - interval '1 minute' WHERE email = 'late@example.com'");
    expect((await post('/api/auth/email/verify').send({ token: link })).status).toBe(400);
  });

  it('limits how often one address can ask', async () => {
    const statuses = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await post('/api/auth/email').send({ email: 'busy@example.com' })).status);
    expect(statuses.slice(0, 5).every((s) => s === 200)).toBe(true);
    expect(statuses[5]).toBe(429);
  });
});

async function throughGoogleAs(claims) {
  const start = await request(app).get('/api/auth/google/start');
  const to = new URL(start.headers.location);
  const code = `code-${Math.random()}`;
  codes.set(code, { claims, nonce: to.searchParams.get('nonce'), challenge: to.searchParams.get('code_challenge') });
  return request(app).get('/api/auth/google/callback')
    .query({ state: to.searchParams.get('state'), code })
    .set('cookie', cookieFrom(start, '__Host-contesora_flow'));
}

describe('Google', () => {
  async function throughGoogle(claims, { tamper } = {}) {
    const start = await request(app).get('/api/auth/google/start');
    expect(start.status).toBe(302);
    const to = new URL(start.headers.location);
    const flowCookie = cookieFrom(start, '__Host-contesora_flow');
    const code = `code-${Math.random()}`;
    codes.set(code, { claims, nonce: to.searchParams.get('nonce'), challenge: to.searchParams.get('code_challenge') });
    const state = tamper === 'state' ? 'not-the-state' : to.searchParams.get('state');
    const back = await request(app).get('/api/auth/google/callback').query({ state, code }).set('cookie', flowCookie);
    return { start: to, back };
  }

  it('asks Google with state, nonce and a code challenge, and signs a known account in', async () => {
    await invite('wren@example.com');
    const { start, back } = await throughGoogle({ email: 'wren@example.com', email_verified: true });
    expect(start.searchParams.get('client_id')).toBe(CLIENT);
    expect(start.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/google/callback`);
    expect(start.searchParams.get('code_challenge_method')).toBe('S256');
    expect(back.status).toBe(302);
    expect(back.headers.location).toBe('/');
    const cookie = cookieFrom(back);
    expect((await request(app).get('/api/account').set('cookie', cookie)).body.email).toBe('wren@example.com');
  });

  it('turns away an address that is not invited, and one Google has not verified', async () => {
    expect((await throughGoogle({ email: 'nobody@example.com', email_verified: true })).back.headers.location).toBe('/signin?signin=not-invited');
    await invite('unverified@example.com');
    expect((await throughGoogle({ email: 'unverified@example.com', email_verified: false })).back.headers.location).toBe('/signin?signin=failed');
  });

  it('refuses a callback whose state does not match the browser that started it', async () => {
    const { back } = await throughGoogle({ email: 'wren@example.com', email_verified: true }, { tamper: 'state' });
    expect(back.headers.location).toBe('/signin?signin=failed');
    expect(cookieFrom(back)).toBeNull();
  });
});

describe('a session', () => {
  it('ends on sign-out, and with the account', async () => {
    await invite('brief@example.com');
    const { cookie } = await signInByEmail('brief@example.com');
    await accept(cookie);
    expect((await request(app).get('/api/stories').set('cookie', cookie)).status).toBe(200);
    expect((await post('/api/auth/signout').set('cookie', cookie)).status).toBe(200);
    expect((await request(app).get('/api/stories').set('cookie', cookie)).status).toBe(401);

    const again = await signInByEmail('brief@example.com');
    expect((await request(app).delete('/api/account').set('origin', ORIGIN).set('cookie', again.cookie).send({ confirm: 'brief@example.com' })).status).toBe(200);
    expect(await db.get("SELECT 1 FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE a.email = 'brief@example.com'")).toBeNull();
    expect((await request(app).get('/api/stories').set('cookie', again.cookie)).status).toBe(401);
  });
});

describe('the invite list', () => {
  it("is the operator's to keep, and lets the invited in", async () => {
    const operator = await accounts.nameOperator('operator@example.com');
    const { cookie } = await signInByEmail('operator@example.com');
    expect(operator.is_operator).toBe(true);
    expect((await post('/api/account/invites').set('cookie', cookie).send({ email: 'Friend@Example.com' })).status).toBe(201);
    expect((await request(app).get('/api/account/invites').set('cookie', cookie)).body.map((i) => i.email)).toContain('friend@example.com');
    const friend = await signInByEmail('friend@example.com');
    expect(friend.done.status).toBe(200);
    expect((await post('/api/account/invites').set('cookie', friend.cookie).send({ email: 'x@example.com' })).status).toBe(403);
  });
});

describe('a name', () => {
  it("comes from Google for a new account, and never overwrites one the person set", async () => {
    await invite('named@example.com');
    const first = await throughGoogleAs({ email: 'named@example.com', email_verified: true, name: '  Ada   Lovelace ' });
    const cookie = cookieFrom(first);
    expect((await request(app).get('/api/account').set('cookie', cookie)).body.displayName).toBe('Ada Lovelace');
    expect((await request(app).patch('/api/account').set('origin', ORIGIN).set('cookie', cookie).send({ displayName: 'Ada' })).body).toEqual({ displayName: 'Ada' });
    await throughGoogleAs({ email: 'named@example.com', email_verified: true, name: 'Augusta Ada King' });
    expect((await request(app).get('/api/account').set('cookie', cookie)).body.displayName).toBe('Ada');
  });

  it('is asked for with the notice when the sign-in brought none, and must be a name', async () => {
    await invite('linked@example.com');
    const { cookie } = await signInByEmail('linked@example.com');
    expect((await request(app).get('/api/account').set('cookie', cookie)).body.displayName).toBe('');
    const blank = await post('/api/account/consent').set('cookie', cookie).send({ version: NOTICE.version, displayName: '   ' });
    expect(blank.status).toBe(400);
    const ok = await post('/api/account/consent').set('cookie', cookie).send({ version: NOTICE.version, displayName: 'Tam\u0007 Linked' });
    expect(ok.status).toBe(200);
    expect((await request(app).get('/api/account').set('cookie', cookie)).body).toMatchObject({ displayName: 'Tam Linked', consented: true });
    const long = await request(app).patch('/api/account').set('origin', ORIGIN).set('cookie', cookie).send({ displayName: 'x'.repeat(200) });
    expect(long.body.displayName).toHaveLength(80);
  });
});

describe('the front page for somebody signed in', () => {
  it('is the app, not the public page', async () => {
    await invite('home@example.com');
    const { cookie } = await signInByEmail('home@example.com');
    const res = await request(app).get('/').set('cookie', cookie);
    expect(res.text ?? '').not.toContain('A writing studio for building story worlds');
  });

  it('sends a sign-in email that says who sent it and why, with the address in plain sight and a text twin', async () => {
    await invite('mail@example.com');
    await post('/api/auth/email').send({ email: 'mail@example.com' });
    const mail = outbox.at(-1);
    const url = mail.text.match(/https:\/\/\S+\?signin=[\w-]+/)[0];
    expect(mail.subject).toBe('Sign in to Contesora');
    expect(mail.text).toContain('Someone asked to sign in to Contesora (contesora.test)');
    expect(mail.text).toContain('do not forward');
    expect(mail.html.split(url).length - 1).toBe(3);
    expect(mail.html).not.toMatch(/<img/);
  });

  it('sends the emailed link to the sign-in page', async () => {
    await invite('where@example.com');
    await post('/api/auth/email').send({ email: 'where@example.com' });
    expect(outbox.at(-1).text).toContain(`${ORIGIN}/signin?signin=`);
  });
});

describe('GitHub', () => {
  async function throughGitHub(account, { from = 'github' } = {}) {
    const start = await request(app).get(`/api/auth/${from}/start`);
    const to = new URL(start.headers.location);
    const code = `gh-code-${Math.random()}`;
    ghCodes.set(code, { account, challenge: to.searchParams.get('code_challenge') });
    const back = await request(app).get('/api/auth/github/callback')
      .query({ state: to.searchParams.get('state'), code })
      .set('cookie', cookieFrom(start, '__Host-contesora_flow'));
    return { to, back };
  }

  it('asks GitHub with state and a code challenge, for the name and the email addresses', async () => {
    const start = await request(app).get('/api/auth/github/start');
    const to = new URL(start.headers.location);
    expect(to.host).toBe('github.test');
    expect(to.searchParams.get('client_id')).toBe('gh-client');
    expect(to.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/github/callback`);
    expect(to.searchParams.get('scope')).toBe('read:user user:email');
    expect(to.searchParams.get('code_challenge_method')).toBe('S256');
    expect(to.searchParams.get('state')).toBeTruthy();
  });

  it('signs in with the verified address that may enter, even when it is not the primary one', async () => {
    await invite('gh-yahoo@example.com');
    const { back } = await throughGitHub({
      login: 'octo',
      name: 'Octo Cat',
      emails: [
        { email: 'gh-gmail@example.com', primary: true, verified: true },
        { email: 'GH-Yahoo@example.com', primary: false, verified: true },
      ],
    });
    expect(back.headers.location).toBe('/');
    const me = (await request(app).get('/api/account').set('cookie', cookieFrom(back))).body;
    expect(me).toMatchObject({ email: 'gh-yahoo@example.com', displayName: 'Octo Cat' });
  });

  it('uses the login when GitHub has no name, and ignores unverified addresses', async () => {
    await invite('gh-login@example.com');
    const { back } = await throughGitHub({ login: 'plainlogin', emails: [{ email: 'gh-login@example.com', primary: true, verified: true }] });
    expect((await request(app).get('/api/account').set('cookie', cookieFrom(back))).body.displayName).toBe('plainlogin');
    await invite('gh-unverified@example.com');
    const unverified = await throughGitHub({ login: 'x', emails: [
      { email: 'gh-unverified@example.com', primary: false, verified: false },
      { email: 'gh-other@example.com', primary: true, verified: true },
    ] });
    expect(unverified.back.headers.location).toBe('/signin?signin=not-invited');
    const none = await throughGitHub({ login: 'y', emails: [{ email: 'gh-unverified@example.com', primary: true, verified: false }] });
    expect(none.back.headers.location).toBe('/signin?signin=failed');
  });

  it('will not finish a sign-in that was started with Google', async () => {
    await invite('gh-cross@example.com');
    const { back } = await throughGitHub({ login: 'z', emails: [{ email: 'gh-cross@example.com', primary: true, verified: true }] }, { from: 'google' });
    expect(back.headers.location).toBe('/signin?signin=failed');
  });
});

describe('Apple', () => {
  async function throughApple(claims, { user, from = 'apple', origin = 'https://appleid.apple.com' } = {}) {
    const start = await request(app).get(`/api/auth/${from}/start`);
    const to = new URL(start.headers.location);
    const code = `apple-code-${Math.random()}`;
    appleCodes.set(code, { claims, nonce: to.searchParams.get('nonce') });
    const flowCookie = cookieFrom(start, from === 'apple' ? '__Host-contesora_apple_flow' : '__Host-contesora_flow');
    const back = await request(app).post('/api/auth/apple/callback')
      .set('origin', origin)
      .set('cookie', flowCookie ?? '')
      .type('form')
      .send({ state: to.searchParams.get('state'), code, ...(user ? { user: JSON.stringify(user) } : {}) });
    return { to, start, back };
  }

  it('asks Apple for a form post with state and nonce, and ties it to the browser with a cookie that survives the post', async () => {
    const start = await request(app).get('/api/auth/apple/start');
    const to = new URL(start.headers.location);
    expect(to.host).toBe('apple.test');
    expect(to.searchParams.get('response_mode')).toBe('form_post');
    expect(to.searchParams.get('scope')).toBe('name email');
    expect(to.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/apple/callback`);
    expect(to.searchParams.get('nonce')).toBeTruthy();
    expect(start.headers['set-cookie'].join(';')).toMatch(/__Host-contesora_apple_flow=[^;]+;.*SameSite=None/);
  });

  it('signs in from Apple\'s cross-site post, with a client secret signed by the Apple key, and takes the first-time name', async () => {
    await invite('apple@example.com');
    const { back } = await throughApple({ email: 'Apple@Example.com', email_verified: 'true' }, { user: { name: { firstName: 'Ada', lastName: 'Apple' } } });
    expect(back.status).toBe(303);
    expect(back.headers.location).toBe('/');
    const me = (await request(app).get('/api/account').set('cookie', cookieFrom(back))).body;
    expect(me).toMatchObject({ email: 'apple@example.com', displayName: 'Ada Apple' });
  });

  it('turns away an uninvited or unverified address, and a post that did not start here', async () => {
    expect((await throughApple({ email: 'relay123@privaterelay.appleid.com', email_verified: true })).back.headers.location).toBe('/signin?signin=not-invited');
    await invite('apple-unverified@example.com');
    expect((await throughApple({ email: 'apple-unverified@example.com', email_verified: false })).back.headers.location).toBe('/signin?signin=failed');
    const started = await request(app).get('/api/auth/apple/start');
    const state = new URL(started.headers.location).searchParams.get('state');
    const noCookie = await request(app).post('/api/auth/apple/callback').set('origin', 'https://appleid.apple.com').type('form').send({ state, code: 'x' });
    expect(noCookie.headers.location).toBe('/signin?signin=failed');
  });

  it('still refuses any other cross-site post', async () => {
    const res = await request(app).post('/api/auth/signout').set('origin', 'https://appleid.apple.com');
    expect(res.status).toBe(403);
  });
});

