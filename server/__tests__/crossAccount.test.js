/**
 * The cross-account matrix for the public site.
 *
 * One person's universe holds a record of every kind that has a route. Then
 * every route in the public inventory is called as a stranger with those real
 * ids, and must never answer with the record (no 2xx, never a 5xx); the same
 * routes called by the owner and by a member are never refused for who they
 * are; with no sign-in, every route but the health check is refused. Reads,
 * writes, deletes and lists are all in the inventory, so all are covered.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const inventory = JSON.parse(readFileSync(path.join(root, 'docs', 'route-inventory', 'public.json'), 'utf8')).routes;

const issuer = 'https://example.cloudflareaccess.com';
const audience = 'aud-for-contesora';
let db;
let publicApp;
let operatorApp;
let sign;
let accounts;
const ids = {};
let universe;

const asOperator = () => operatorApp;

/**
 * A fresh universe of the owner's, with a member, holding a record of every
 * kind. Called again before each account's pass, because some routes destroy
 * what they are given (a map marked not-a-map, a delete) and the next pass
 * must find everything in place.
 */
async function seed() {
  const owner = await accounts.ensureAccount('owner@example.com');
  const member = await accounts.ensureAccount('member@example.com');
  await accounts.ensureAccount('stranger@example.com');
  const { NOTICE } = await import('../privacy.js');
  for (const email of ['owner@example.com', 'member@example.com', 'stranger@example.com']) {
    const account = await accounts.accountByEmail(email);
    await db.run('INSERT INTO consents (account_id, notice_version) VALUES (?, ?) ON CONFLICT DO NOTHING', account.id, NOTICE.version);
  }
  universe = (await request(publicApp).post('/api/stories').set(await headers('owner')).send({ title: 'Owned', type: 'universe' })).body.id;
  expect(universe).toEqual(expect.any(String));
  await accounts.addMember(universe, member.id, 'member');
  expect(await accounts.membership(owner.id, universe)).toBe('owner');

  // One record of every kind, made through the operator's instance (no login).
  const op = asOperator();
  const made = async (url, body) => {
    const res = await request(op).post(url).send(body);
    if (res.status >= 300) throw new Error(`${url}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.id;
  };
  const projectId = universe;
  ids.id = universe; // for the stories router itself
  ids.projectId = universe;
  const character = await made('/api/characters', { projectId, name: 'Wren' });
  const arc = await made('/api/arcs', { projectId, title: 'Arc' });
  const creature = await made('/api/bestiary', { projectId, name: 'Wyrm', category: 'beast' });
  const location = await made('/api/locations', { projectId, name: 'Ashford' });
  const faction = await made('/api/factions', { projectId, name: 'Pact' });
  const event = await made('/api/timeline-events', { projectId, title: 'Fall', date: 'Y1' });
  const technology = await made('/api/technologies', { projectId, name: 'Loom' });
  const signal = await made('/api/mystery-signals', { projectId, designation: 'Veil', frequency: '1420 MHz' });
  const mapPath = await made('/api/paths', { projectId, name: 'Road' });
  const draft = await made('/api/generated-drafts', { projectId, artifactType: 'character_canon_request', payload: { characterId: character, fields: ['motivation'] } });
  const work = await made('/api/derivatives', { projectId, type: 'illustrated_novel', title: 'Work' });
  const page = await made(`/api/derivatives/surface/${work}/pages`, { afterParagraph: 0 });
  const panel = await made(`/api/derivatives/pages/${page}/panels`, { framing: 'Wide', description: 'A pier.' });
  const relationship = await made('/api/relationships', { projectId, sourceEntityId: character, sourceEntityType: 'character', targetEntityId: faction, targetEntityType: 'faction', relationshipType: 'member_of' });
  const asset = await made('/api/media', { projectId, url: '/media-files/x.png', kind: 'reference', title: 'Pic' });
  // Children with no create route of their own, or one that needs a picture store.
  const now = new Date().toISOString();
  const act = randomUUID();
  await db.run('INSERT INTO arc_acts (id, arc_id, act_number, created_at, updated_at) VALUES (?, ?, 1, ?, ?)', act, arc, now, now);
  const range = randomUUID();
  await db.run('INSERT INTO bestiary_ranges (id, bestiary_id, location_id) VALUES (?, ?, ?)', range, creature, location);
  const workDraft = randomUUID();
  await db.run('INSERT INTO work_drafts (id, work_id, content, created_at) VALUES (?, ?, ?, ?)', workDraft, work, 'draft', now);
  const map = randomUUID();
  await db.run('INSERT INTO location_maps (id, project_id, location_id, media_asset_id) VALUES (?, ?, ?, ?)', map, projectId, location, asset);
  const pin = randomUUID();
  await db.run('INSERT INTO location_pins (id, project_id, map_id, location_id, x, y) VALUES (?, ?, ?, ?, 0.5, 0.5)', pin, projectId, map, location);
  const annotation = randomUUID();
  await db.run('INSERT INTO reader_annotations (id, project_id, derivative_id, section_id, start_offset, end_offset, selected_text, text_sha256) VALUES (?, ?, ?, ?, 0, 1, ?, ?)', annotation, projectId, work, 's1', 'x', 'sha');
  const imported = randomUUID();
  await db.run("INSERT INTO assets (id, project_id, filename, original_path, file_type, mime_type, size, data) VALUES (?, ?, 'ref.png', 'import/ref.png', 'image', 'image/png', 3, ?)", imported, projectId, Buffer.from('png'));
  const repair = randomUUID();
  await db.run('INSERT INTO repair_proposals (id, project_id, derivative_id, section_id, start_offset, end_offset, original_text, original_text_sha256, replacement_text) VALUES (?, ?, ?, ?, 0, 1, ?, ?, ?)', repair, projectId, work, 's1', 'x', 'sha', 'y');

  Object.assign(ids, {
    character, arc, creature, location, faction, event, technology, signal, mapPath, draft, work, page, panel,
    relationship, asset, act, range, workDraft, map, pin, annotation, repair, imported,
  });
}


beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  accounts = await import('../accounts.js');
  const { createApp } = await import('../app.js');
  const { accessVerifier } = await import('../access.js');
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256', use: 'sig' };
  sign = (email) => new SignJWT({ email }).setProtectedHeader({ alg: 'RS256', kid: 'k' })
    .setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  publicApp = createApp({ profile: 'public', access: { verify: accessVerifier({ issuer, audience, keys: createLocalJWKSet({ keys: [jwk] }) }) } });
  operatorApp = createApp({ profile: 'operator' });

  await seed();
});

afterAll(async () => {
  await db.run('TRUNCATE stories CASCADE');
  await db.run('DELETE FROM accounts WHERE NOT is_operator');
  await db.close();
});

const headers = async (who) => (who === 'nobody' ? {} : { 'cf-access-jwt-assertion': await sign(`${who}@example.com`) });

/** The id for a parameter, by the router it appears in. */
function fill(line) {
  const [method, template] = line.split(' ');
  const router = template.split('/')[2];
  const byRouter = {
    stories: { id: ids.id, projectId: ids.projectId, eventId: ids.event },
    projects: { id: ids.id, projectId: ids.projectId, eventId: ids.event },
    characters: { id: ids.character },
    arcs: { id: ids.arc, actId: ids.act },
    records: { kind: 'character', id: ids.character },
    bestiary: { id: ids.creature, rangeId: ids.range },
    locations: { id: ids.location },
    factions: { id: ids.faction },
    'timeline-events': { id: ids.event },
    technologies: { id: ids.technology },
    'mystery-signals': { id: ids.signal },
    paths: { id: ids.mapPath },
    'generated-drafts': { id: ids.draft },
    derivatives: { id: ids.work, draftId: ids.workDraft, pageId: ids.page, panelId: ids.panel },
    relationships: { id: ids.relationship },
    editorial: { id: ids.id },
    'reader-review': { workId: ids.work, id: template.includes('/repairs/') ? ids.repair : ids.annotation, sectionId: 's1' },
    media: { id: ids.asset },
    maps: { mapId: ids.map, pinnedId: ids.location, locationId: ids.location, projectId: ids.projectId },
    events: { eventId: ids.event },
    societies: { factionId: ids.faction },
    import: { id: ids.imported },
  };
  const values = byRouter[router] ?? {};
  const url = template.replace(/:(\w+)/g, (_, name) => {
    if (!(name in values)) throw new Error(`no test id for :${name} in ${line}`);
    return values[name];
  });
  return { method: method.toLowerCase(), url };
}

// The account and sign-in routes are about the caller, and published works are public by
// design; each has its own tests.
// Runner routes take a device token, not a session, and a pending Collaborate answer belongs to
// whoever asked: runner.test.js holds the isolation of both.
const apiRoutes = inventory.filter((line) => /^(GET|POST|PUT|PATCH|DELETE) \/api\//.test(line) && !line.endsWith('/api/health') && !/ \/api\/(account|auth|editions|runner|downloads|collaborate\/pending)(\/|$)/.test(line));

async function call(who, line) {
  const { method, url } = fill(line);
  const req = request(publicApp)[method](url).set(await headers(who));
  // A list or a create needs to say which universe; the body is otherwise
  // deliberately thin, so a route may answer 400 for what it lacks.
  if (method === 'get' || method === 'delete') return req.query({ projectId: ids.projectId });
  return req.send({ projectId: ids.projectId });
}

describe('the public site, across accounts', () => {
  it('covers a route of every kind', () => {
    expect(apiRoutes.length).toBeGreaterThan(150);
    for (const line of apiRoutes) fill(line); // every parameter has a test id
  });

  it('never gives a stranger a record, on any route', async () => {
    const leaks = [];
    for (const line of apiRoutes) {
      const res = await call('stranger', line);
      if (res.status < 400 || res.status >= 500) leaks.push(`${line} -> ${res.status}`);
    }
    expect(leaks).toEqual([]);
  }, 60_000);

  it('refuses every route to somebody not signed in', async () => {
    const open = [];
    for (const line of apiRoutes) {
      const res = await call('nobody', line);
      if (res.status !== 401) open.push(`${line} -> ${res.status}`);
    }
    expect(open).toEqual([]);
  }, 60_000);

  it('never refuses the owner or a member for who they are', async () => {
    // Reads first, then updates, then creates and actions, then deletes, so
    // nothing is destroyed before something else reads it.
    const rank = (line) => ({ GET: 0, PUT: 1, PATCH: 1, POST: 2, DELETE: 3 })[line.split(' ')[0]];
    const order = (a, b) => rank(a) - rank(b);
    for (const who of ['member', 'owner']) {
      await seed();
      const refused = [];
      for (const line of [...apiRoutes].sort(order)) {
        if (line.startsWith('DELETE') && who === 'member') continue; // the owner deletes, below
        // A delete takes its children with it, so each starts from a whole universe.
        if (line.startsWith('DELETE')) await seed();
        const res = await call(who, line);
        // Publishing is the owner's alone: a member is refused it by design.
        if (who === 'member' && /\/edition$/.test(line) && !line.startsWith('GET') && res.status === 403) continue;
        if (res.status === 401 || res.status === 403 || (res.status === 404 && res.body?.error?.includes('universe you belong to'))) {
          refused.push(`${line} -> ${res.status} ${res.body?.error ?? ''}`);
        }
      }
      // Shared records are read-only for everyone on the public site.
      expect(refused.filter((r) => !/\/shared -> 403/.test(r))).toEqual([]);
    }
    // Every public route, twice, against the networked test database. On
    // 2026-10-12 it took 320s with no request over 1.5s, and the 2026-09-26
    // release ran just as slowly: the environment, not a hang (finding filed).
  }, 480_000);
});

describe('what the app asks without naming a universe', () => {
  /** Every GET the client makes to a literal path with no universe in it (src/editorial/api.ts). */
  const clientCalls = () => {
    const source = readFileSync(path.join(root, 'src', 'editorial', 'api.ts'), 'utf8');
    return [...new Set([...source.matchAll(/'GET',\s*['`](\/[^'`?$]+)['`]/g)].map((m) => m[1]))];
  };

  it('finds the calls it checks', () => {
    expect(clientCalls()).toEqual(expect.arrayContaining(['/stories', '/editorial/dashboard']));
  });

  it('answers every one of them for a signed-in person', async () => {
    const refused = [];
    // The operator's own list, refused to everyone else by design (siteAuth test covers it),
    // and Contesora Desk's own status, which only the desk profile has (deskProfile test covers it).
    const operatorOnly = new Set(['/account/invites', '/desk/status']);
    for (const call of clientCalls().filter((c) => !operatorOnly.has(c))) {
      const res = await request(publicApp).get(`/api${call}`).set(await headers('owner'));
      if (res.status !== 200) refused.push(`${call} -> ${res.status} ${res.body?.error ?? ''}`);
    }
    expect(refused).toEqual([]);
  });

  it("shows a stranger none of the owner's universes, concerns or repairs on the dashboard", async () => {
    await seed();
    await db.run("UPDATE reader_annotations SET kind = 'concern', status = 'active' WHERE id = ?", ids.annotation);
    await db.run("UPDATE repair_proposals SET status = 'pending' WHERE id = ?", ids.repair);
    const owner = (await request(publicApp).get('/api/editorial/dashboard').set(await headers('owner'))).body;
    expect(owner.universes.map((u) => u.id)).toContain(universe);
    expect(owner.activeConcerns.map((c) => c.id)).toContain(ids.annotation);
    expect(owner.pendingRepairs.map((r) => r.id)).toContain(ids.repair);
    const stranger = (await request(publicApp).get('/api/editorial/dashboard').set(await headers('stranger'))).body;
    expect(stranger.universes).toEqual([]);
    expect(stranger.activeConcerns).toEqual([]);
    expect(stranger.pendingRepairs).toEqual([]);
    expect(stranger.briefing.totalUniverses).toBe(0);
  });
});
