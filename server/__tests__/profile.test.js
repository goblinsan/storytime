/**
 * The deployment profile is the seam between the operator's own instance and
 * the site other people use. These hold it:
 *
 * - the operator profile is today's server: its route inventory equals the
 *   checked-in list, so a route cannot be lost or gated by mistake;
 * - the public profile answers only a subset of it, with the operator-only
 *   routers gone and no /storytime alias;
 * - nothing set means operator, and a misspelt profile refuses to start.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

process.env.CONTESORA_DATABASE_URL ||= process.env.CONTESORA_TEST_DATABASE_URL
  || process.env.STORYTIME_TEST_DATABASE_URL || 'postgres://unused/profile-test';

const { createApp } = await import('../app.js');
const { routeInventory } = await import('../routeInventory.js');
const { currentProfile, PROFILES } = await import('../profile.js');
const db = await import('../db.js');
afterAll(() => db.close());

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const committed = (profile) => JSON.parse(readFileSync(path.join(root, 'docs', 'route-inventory', `${profile}.json`), 'utf8'));
// The app fallback is a regexp that differs per profile by design.
const fallback = (line) => line.startsWith('GET /^');

const saved = { profile: process.env.CONTESORA_PROFILE, legacy: process.env.STORYTIME_PROFILE };
afterEach(() => {
  if (saved.profile === undefined) delete process.env.CONTESORA_PROFILE; else process.env.CONTESORA_PROFILE = saved.profile;
  if (saved.legacy === undefined) delete process.env.STORYTIME_PROFILE; else process.env.STORYTIME_PROFILE = saved.legacy;
});

describe('the deployment profile', () => {
  it('is operator when nothing sets it', () => {
    delete process.env.CONTESORA_PROFILE;
    delete process.env.STORYTIME_PROFILE;
    expect(currentProfile()).toBe('operator');
    expect(createApp().locals.profile).toBe('operator');
  });

  it('refuses a profile it does not know', () => {
    process.env.CONTESORA_PROFILE = 'staging';
    expect(() => currentProfile()).toThrow(/CONTESORA_PROFILE must be one of operator, public, desk/);
  });

  it.each(PROFILES)('%s answers exactly the checked-in inventory', (profile) => {
    const live = routeInventory(createApp({ profile }));
    expect(live, `docs/route-inventory/${profile}.json is stale; run npm run routes:inventory and commit it`)
      .toEqual(committed(profile).routes);
  });

  it('desk answers what the operator does at the root, without the /storytime alias or the storage node\'s reference art', () => {
    const operator = routeInventory(createApp({ profile: 'operator' })).filter((line) => !fallback(line));
    const desk = routeInventory(createApp({ profile: 'desk', desk: { token: 't'.repeat(40) } })).filter((line) => !fallback(line));
    const atRoot = operator.filter((line) => !line.includes('/storytime') && line !== 'STATIC /reference');
    // Plus Desk's own status: its agent, and requests waiting for one.
    const lookup = ['GET /api/desk/lookup/universes', 'GET /api/desk/lookup/search', 'GET /api/desk/lookup/record/:kind/:id',
      'GET /api/desk/lookup/index/:universe', 'GET /api/desk/lookup/work/:id'];
    const deskOnly = ['GET /api/desk/status', 'USE /api/desk', 'USE /api/desk/lookup', ...lookup];
    expect(desk.filter((line) => !deskOnly.includes(line))).toEqual(atRoot);
    expect(deskOnly.filter((line) => desk.includes(line) && line.startsWith('GET'))).toEqual(['GET /api/desk/status', ...lookup]);
    expect(desk.filter((line) => line.includes('/storytime'))).toEqual([]);
  });

  it('operator has every route the code mounts, under both bases, plus the print alias', () => {
    const routes = routeInventory(createApp({ profile: 'operator' }));
    expect(routes).toContain('GET /api/stories');
    expect(routes).toContain('GET /storytime/api/stories');
    expect(routes).toContain('GET /api/import/scan');
    expect(routes).toContain('POST /api/composer/chapter');
    expect(routes).toContain('POST /api/image-sources/:id/check');
    expect(routes).toContain('STATIC /storytime');
    expect(routes).toContain('USE /storytime/media-files');
    expect(routes.length).toBeGreaterThan(300);
  });

  it('public answers a subset of operator: no operator-only router, no /storytime alias', () => {
    const operator = new Set(routeInventory(createApp({ profile: 'operator' })));
    const routes = routeInventory(createApp({ profile: 'public' }));
    // The one thing only the public site has: the signed-in person's own account, and signing in.
    const accountRoutes = [
      'DELETE /api/account', 'DELETE /api/account/invites/:email', 'DELETE /api/account/runners/:id',
      'GET /api/account', 'GET /api/account/invites', 'GET /api/account/runners', 'GET /api/account/runners/status',
      'GET /api/auth/apple/start', 'GET /api/auth/github/callback', 'GET /api/auth/github/start',
      'GET /api/auth/google/callback', 'GET /api/auth/google/start', 'GET /api/auth/providers',
      'GET /privacy', 'GET /terms', 'PATCH /api/account',
      'POST /api/account/consent', 'POST /api/account/invites', 'POST /api/account/runners/approve',
      'POST /api/auth/apple/callback', 'POST /api/auth/email', 'POST /api/auth/email/verify',
      'POST /api/auth/signout',
    ];
    // And the author's own agent, reached through their runner (docs/agent-runner.md).
    const runnerRoutes = [
      'GET /api/collaborate/pending/:id', 'GET /api/downloads/desk', 'GET /api/downloads/desk.json', 'GET /api/runner/wait', 'POST /api/runner/bye', 'POST /api/runner/hello', 'POST /api/runner/jobs/:id/answer',
      'POST /api/runner/jobs/:id/claim', 'POST /api/runner/jobs/:id/decline', 'POST /api/runner/jobs/:id/fail', 'POST /api/runner/jobs/:id/heartbeat',
      'POST /api/runner/pair', 'POST /api/runner/pair/poll', 'USE /api/runner',
    ];
    const strangers = routes.filter((line) => !fallback(line) && !operator.has(line));
    expect(strangers.sort(), 'the public profile answers nothing the operator does not, but the account').toEqual([...accountRoutes, ...runnerRoutes].sort());
    // The scanner's one read route stays, for pictures it brought in.
    expect(routes.filter((line) => /\/(import|composer|image-sources)(\/|$)/.test(line))).toEqual(['GET /api/import/:id']);
    expect(routes.filter((line) => line.includes('/storytime'))).toEqual([]);
    expect(routes).toContain('GET /api/stories');
    expect(routes).toContain('USE /media-files');
    expect(routes.filter((line) => line.includes('/reference'))).toEqual([]);
  });

  it('says which profile answered on the health endpoint', async () => {
    const request = (await import('supertest')).default;
    const response = await request(createApp({ profile: 'public' })).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body.profile).toBe('public');
  });
});
