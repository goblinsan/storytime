/**
 * The public site's front door: a request carries a Cloudflare Access token
 * signed for this application, or it is refused. With one, the address on the
 * token is the account, and the universe list is that account's.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

const issuer = 'https://example.cloudflareaccess.com';
const audience = 'aud-for-contesora';
let db;
let app;
let sign;
let accounts;

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  accounts = await import('../accounts.js');
  const { createApp } = await import('../app.js');
  const { accessVerifier } = await import('../access.js');

  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
  const keys = createLocalJWKSet({ keys: [jwk] });
  sign = (claims, { aud = audience, iss = issuer } = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer(iss)
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
  app = createApp({ profile: 'public', access: { verify: accessVerifier({ issuer, audience, keys }) } });
  // Everyone here has read the privacy notice; the gate has its own tests.
  const { NOTICE } = await import('../privacy.js');
  for (const email of ['wren@example.com', 'tam@example.com', 'render-owner@example.com']) {
    const account = await accounts.ensureAccount(email);
    await db.run('INSERT INTO consents (account_id, notice_version) VALUES (?, ?) ON CONFLICT DO NOTHING', account.id, NOTICE.version);
  }
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  await db.close();
});

const as = async (email, options) => ({ 'cf-access-jwt-assertion': await sign({ email }, options) });

describe('the public site', () => {
  it('answers its health check to anyone, for the deploy', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body.profile).toBe('public');
  });

  it('shows the privacy policy and terms without a token', async () => {
    expect((await request(app).get('/privacy')).status).toBe(200);
    expect((await request(app).get('/terms')).status).toBe(200);
  });

  it('refuses a request with no token', async () => {
    const response = await request(app).get('/api/stories');
    expect(response.status).toBe(401);
    expect(response.body.error).toMatch(/sign in/i);
  });

  it('refuses a token for another application, or from another team, or made up', async () => {
    for (const headers of [
      await as('wren@example.com', { aud: 'some-other-app' }),
      await as('wren@example.com', { iss: 'https://other.cloudflareaccess.com' }),
      { 'cf-access-jwt-assertion': 'not.a.token' },
    ]) {
      const response = await request(app).get('/api/stories').set(headers);
      expect(response.status).toBe(401);
    }
  });

  it('refuses a token that names nobody', async () => {
    const response = await request(app).get('/api/stories').set({ 'cf-access-jwt-assertion': await sign({}) });
    expect(response.status).toBe(401);
  });

  it('makes the address on a good token an account, and a universe made with it is theirs', async () => {
    const wren = await as('Wren@example.com');
    const created = await request(app).post('/api/stories').set(wren).send({ title: 'Mine', type: 'universe' });
    expect(created.status).toBe(201);
    const account = await accounts.accountByEmail('wren@example.com');
    expect(account).toBeTruthy();
    expect(await accounts.membership(account.id, created.body.id)).toBe('owner');
  });

  it('lists only the universes the account belongs to', async () => {
    const wren = await as('wren@example.com');
    const tam = await as('tam@example.com');
    const wrens = (await request(app).post('/api/stories').set(wren).send({ title: 'W', type: 'universe' })).body.id;
    const tams = (await request(app).post('/api/stories').set(tam).send({ title: 'T', type: 'universe' })).body.id;
    const orphan = randomUUID();
    await db.run("INSERT INTO stories (id, title, type) VALUES (?, 'Nobody', 'universe')", orphan);

    const seen = (await request(app).get('/api/stories').set(wren)).body.map((s) => s.id);
    expect(seen).toContain(wrens);
    expect(seen).not.toContain(tams);
    expect(seen).not.toContain(orphan);

    const tamSees = (await request(app).get('/api/stories').set(tam)).body.map((s) => s.id);
    expect(tamSees).toEqual(expect.arrayContaining([tams]));
    expect(tamSees).not.toContain(wrens);
  });

  it('the operator profile still lists everything with no token at all', async () => {
    const { createApp } = await import('../app.js');
    const operator = createApp({ profile: 'operator' });
    const response = await request(operator).get('/api/stories');
    expect(response.status).toBe(200);
    expect(response.body.length).toBeGreaterThanOrEqual(3);
  });
});

describe('the PDF renderer on the public site', () => {
  it('acts as the account that asked, with the pass the process made', async () => {
    const { renderPass } = await import('../access.js');
    const owner = await accounts.ensureAccount('render-owner@example.com');
    const theirs = (await request(app).post('/api/stories').set(await as('render-owner@example.com')).send({ title: 'R', type: 'universe' })).body.id;
    const seen = await request(app).get('/api/stories').set(renderPass(owner));
    expect(seen.status).toBe(200);
    expect(seen.body.map((s) => s.id)).toEqual([theirs]);
  });

  it('refuses a made-up pass, and a real pass naming no account', async () => {
    const { renderPass, RENDER_HEADER, RENDER_ACCOUNT_HEADER } = await import('../access.js');
    const owner = await accounts.ensureAccount('render-owner@example.com');
    const forged = { [RENDER_HEADER]: 'a'.repeat(64), [RENDER_ACCOUNT_HEADER]: owner.id };
    expect((await request(app).get('/api/stories').set(forged)).status).toBe(401);
    const nobody = { ...renderPass(owner), [RENDER_ACCOUNT_HEADER]: 'no-such-account' };
    expect((await request(app).get('/api/stories').set(nobody)).status).toBe(401);
  });
});
