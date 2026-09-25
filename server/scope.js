import db from './db.js';
import { membership } from './accounts.js';
import { recordTable } from './recordDeletion.js';

/**
 * The universe a request is about, and whether the account may touch it.
 *
 * On the public site every request names, somewhere, the records it works on:
 * a record id in the path, a `projectId` in the query or body. Each of those
 * has a universe, and the account must be a member of every universe a
 * request names, or the request is answered as if the record did not exist.
 * A request that names no universe at all is refused, unless the route is one
 * of the few that are about the account rather than a universe.
 *
 * This runs in front of each router, on the public profile only. It matches
 * the request against the router's own routes to read the path parameters
 * before the router does, so the route modules need no knowledge of accounts.
 * The operator's instance never mounts it.
 */

/** How a record of each table reaches its universe. */
const UNIVERSE_OF = {
  stories: 'SELECT id AS universe FROM stories WHERE id = ?',
  characters: 'SELECT project_id AS universe FROM characters WHERE id = ?',
  locations: 'SELECT project_id AS universe FROM locations WHERE id = ?',
  factions: 'SELECT project_id AS universe FROM factions WHERE id = ?',
  timeline_events: 'SELECT project_id AS universe FROM timeline_events WHERE id = ?',
  technologies: 'SELECT project_id AS universe FROM technologies WHERE id = ?',
  mystery_signals: 'SELECT project_id AS universe FROM mystery_signals WHERE id = ?',
  bestiary: 'SELECT project_id AS universe FROM bestiary WHERE id = ?',
  bestiary_ranges: 'SELECT b.project_id AS universe FROM bestiary_ranges r JOIN bestiary b ON b.id = r.bestiary_id WHERE r.id = ?',
  story_arcs: 'SELECT project_id AS universe FROM story_arcs WHERE id = ?',
  arc_acts: 'SELECT a.project_id AS universe FROM arc_acts x JOIN story_arcs a ON a.id = x.arc_id WHERE x.id = ?',
  map_paths: 'SELECT project_id AS universe FROM map_paths WHERE id = ?',
  generated_drafts: 'SELECT project_id AS universe FROM generated_drafts WHERE id = ?',
  canon_relationships: 'SELECT project_id AS universe FROM canon_relationships WHERE id = ?',
  derivative_works: 'SELECT project_id AS universe FROM derivative_works WHERE id = ?',
  work_drafts: 'SELECT w.project_id AS universe FROM work_drafts d JOIN derivative_works w ON w.id = d.work_id WHERE d.id = ?',
  work_pages: 'SELECT w.project_id AS universe FROM work_pages p JOIN derivative_works w ON w.id = p.work_id WHERE p.id = ?',
  work_panels: 'SELECT w.project_id AS universe FROM work_panels n JOIN work_pages p ON p.id = n.page_id JOIN derivative_works w ON w.id = p.work_id WHERE n.id = ?',
  media_assets: 'SELECT project_id AS universe FROM media_assets WHERE id = ?',
  location_maps: 'SELECT project_id AS universe FROM location_maps WHERE id = ?',
  reader_annotations: 'SELECT project_id AS universe FROM reader_annotations WHERE id = ?',
  repair_proposals: 'SELECT project_id AS universe FROM repair_proposals WHERE id = ?',
  assets: 'SELECT project_id AS universe FROM assets WHERE id = ?',
};

/**
 * Which table each router's path parameters name. A value may be a function of
 * the matched parameters and the path, for a router that uses one name for two
 * kinds of record.
 */
const PARAMS = {
  stories: { id: 'stories', projectId: 'stories', eventId: 'timeline_events' },
  projects: { id: 'stories', projectId: 'stories', eventId: 'timeline_events' },
  characters: { id: 'characters' },
  arcs: { id: 'story_arcs', actId: 'arc_acts' },
  records: { id: (params) => recordTable(params.kind) },
  bestiary: { id: 'bestiary', rangeId: 'bestiary_ranges' },
  locations: { id: 'locations' },
  factions: { id: 'factions' },
  'timeline-events': { id: 'timeline_events' },
  technologies: { id: 'technologies' },
  'mystery-signals': { id: 'mystery_signals' },
  paths: { id: 'map_paths' },
  'generated-drafts': { id: 'generated_drafts' },
  derivatives: { id: 'derivative_works', draftId: 'work_drafts', pageId: 'work_pages', panelId: 'work_panels' },
  relationships: { id: 'canon_relationships' },
  editorial: { id: 'stories' },
  'reader-review': {
    workId: 'derivative_works',
    id: (_params, path) => (path.startsWith('/repairs/') ? 'repair_proposals' : 'reader_annotations'),
  },
  media: { id: 'media_assets' },
  maps: { mapId: 'location_maps', pinnedId: 'locations', locationId: 'locations', projectId: 'stories' },
  events: { eventId: 'timeline_events' },
  societies: { factionId: 'factions' },
  import: { id: 'assets' },
};

/**
 * Routers whose requests name their records in the body, as a kind and an id:
 * Collaborate talks about one record, and writes several newly made ones.
 */
const BODY_RECORDS = {
  collaborate: (body) => (Array.isArray(body?.records) ? body.records : [body])
    .filter((r) => r && r.id !== undefined && r.id !== null)
    .map((r) => ({ kind: r.kind === 'part' ? 'work' : r.kind, id: r.id })),
};

/** Routes about the account, not a universe: answered with no universe named. */
const ABOUT_THE_ACCOUNT = new Set([
  'stories GET /',
  'stories POST /',
  'projects GET /',
  'projects POST /',
  'characters GET /shared',
  'bestiary GET /shared',
  'derivatives GET /pdf',
  // Filtered to the account's universes inside the route.
  'editorial GET /dashboard',
]);

/** Shared records are the product's, read-only for everyone on the public site. */
const SHARED_WRITES = new Set(['characters POST /shared', 'bestiary POST /shared']);

const NOT_FOUND = { error: 'There is no such record in a universe you belong to.' };

/** The route a router would run for this request, and the parameters it reads, before the router runs. */
export function matchRoute(router, method, path) {
  for (const layer of router.stack) {
    if (!layer.route || !layer.match(path)) continue;
    if (!layer.route._handles_method(method)) continue;
    return { path: layer.route.path, params: { ...layer.params } };
  }
  return null;
}

async function universeOf(table, id) {
  const sql = UNIVERSE_OF[table];
  if (!sql) throw new Error(`no way to find the universe of a ${table} record`);
  const row = await db.get(sql, String(id));
  return row?.universe ?? null;
}

/** The universes a request names: from its path parameters, and from a projectId in query or body. */
export async function universesNamed(name, matched, req) {
  const spec = PARAMS[name] ?? {};
  const named = new Set();
  for (const [param, value] of Object.entries(matched.params)) {
    const table = typeof spec[param] === 'function' ? spec[param](matched.params, req.path) : spec[param];
    if (!table) continue;
    const universe = await universeOf(table, value);
    if (!universe) return null;
    named.add(universe);
  }
  for (const { kind, id } of BODY_RECORDS[name]?.(req.body) ?? []) {
    const table = recordTable(kind);
    if (!table) return null;
    const universe = await universeOf(table, id);
    if (!universe) return null;
    named.add(universe);
  }
  const project = req.query?.projectId ?? req.body?.projectId ?? req.query?.universeId ?? req.body?.universeId;
  if (project !== undefined && project !== null && project !== '') {
    const universe = await universeOf('stories', project);
    if (!universe) return null;
    named.add(universe);
  }
  return named;
}

/**
 * Middleware for one router on the public site. With no account on the
 * request there is nothing to scope (the identity check has already refused
 * it); with one, the request passes only if the account belongs to every
 * universe it names.
 */
export function scopeToUniverse(name, router) {
  return async (req, res, next) => {
    if (!req.account) return next();
    const matched = matchRoute(router, req.method, req.path);
    if (!matched) return next();
    const route = `${name} ${req.method.toUpperCase()} ${matched.path}`;
    if (SHARED_WRITES.has(route)) {
      return res.status(403).json({ error: 'Shared records are read-only here.' });
    }
    let named;
    try {
      named = await universesNamed(name, matched, req);
    } catch (error) {
      console.error(`scope: ${route}: ${error.message}`);
      return res.status(500).json({ error: 'Could not work out which universe this is about.' });
    }
    if (named === null) return res.status(404).json(NOT_FOUND);
    if (named.size === 0) {
      if (ABOUT_THE_ACCOUNT.has(route)) return next();
      return res.status(400).json({ error: 'Say which universe this is for: projectId is required.' });
    }
    for (const universe of named) {
      const role = await membership(req.account.id, universe);
      if (!role) return res.status(404).json(NOT_FOUND);
    }
    req.universes = [...named];
    return next();
  };
}

export const scopedTables = () => Object.keys(UNIVERSE_OF);

/**
 * Kept pictures on the public site are for members of a universe that
 * catalogues them. Every kept picture has a media_assets row carrying its
 * /media-files/ address (an upload, a link kept, a map), so that row is the
 * test. A picture nobody the account shares a universe with has catalogued
 * answers as if it did not exist.
 */
export async function membersOnlyPictures(req, res, next) {
  if (!req.account) return res.status(401).json({ error: 'Sign in to Contesora first.' });
  const address = `/media-files/${req.path.replace(/^\/+/, '')}`;
  const row = await db.get(`
    SELECT 1 AS ok FROM media_assets m
    JOIN universe_members u ON u.universe_id = m.project_id AND u.account_id = ?
    WHERE m.url = ?
    LIMIT 1
  `, req.account.id, address);
  if (!row) return res.status(404).json({ error: 'Not found.' });
  return next();
}
