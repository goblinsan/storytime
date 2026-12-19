import { Router } from 'express';
import db from '../db.js';

const router = Router();

const AUTONOMY_MODES = new Set(['manual', 'assisted', 'autonomous_explore']);

function asJson(value, fallback) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string' || !value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/**
 * Counts for one universe. Kept as one grouped query per table rather than a
 * count per universe per table, so listing every universe does not fan out into
 * dozens of round trips.
 */
async function canonCounts() {
  const tables = [
    ['characters', 'characters'],
    ['locations', 'locations'],
    ['factions', 'factions'],
    ['timeline_events', 'timelineEvents'],
    ['bestiary', 'bestiaryEntries'],
    ['technologies', 'technologies'],
    ['mystery_signals', 'mysterySignals'],
    ['story_arcs', 'arcs'],
    ['derivative_works', 'works'],
  ];

  const byProject = new Map();
  for (const [table, key] of tables) {
    const rows = await db
      // Whole works only: a work's parts are not more works.
      .all(`SELECT project_id AS id, count(*)::int AS n FROM ${table}${table === 'derivative_works' ? ' WHERE parent_id IS NULL' : ''} GROUP BY project_id`)
      .catch(() => []);
    for (const row of rows) {
      if (!byProject.has(row.id)) byProject.set(row.id, {});
      byProject.get(row.id)[key] = row.n;
    }
  }
  return byProject;
}

const emptyCounts = () => ({
  characters: 0, locations: 0, factions: 0, timelineEvents: 0, bestiaryEntries: 0,
  technologies: 0, mysterySignals: 0, arcs: 0, relationships: 0,
});

function toSummary(story, counts, concerns) {
  // Works are a derivative count, not a canon dimension, so they are lifted out
  // rather than left in canonCounts where every total would double-count them.
  const { works = 0, ...canon } = counts.get(story.id) ?? {};
  return {
    id: story.id,
    title: story.title,
    description: story.description ?? '',
    themeId: story.themeId ?? undefined,
    canonCounts: { ...emptyCounts(), ...canon },
    worksCount: works,
    concernsCount: concerns.get(story.id) ?? 0,
    lastActiveAt: story.updatedAt,
  };
}

/** GET /editorial/dashboard - the cross-universe briefing. */
router.get('/dashboard', async (req, res) => {
  // On the public site the briefing covers the universes the person belongs
  // to; the operator's instance has no account on the request and covers all.
  const mine = (column) => (req.account ? ` AND ${column} IN (SELECT universe_id FROM universe_members WHERE account_id = ?)` : '');
  const who = req.account ? [req.account.id] : [];
  const stories = await db.all(`
    SELECT id, title, description, theme_id AS "themeId",
           persistent_goal AS "persistentGoal", autonomy_mode AS "autonomyMode",
           updated_at AS "updatedAt"
    FROM stories
    WHERE (type = 'universe' OR type IS NULL)${mine('id')}
    ORDER BY updated_at DESC
  `, ...who);

  const counts = await canonCounts();

  const concernRows = await db.all(`
    SELECT project_id AS id, count(*)::int AS n
    FROM reader_annotations
    WHERE kind = 'concern' AND status = 'active'${mine('project_id')}
    GROUP BY project_id
  `, ...who);
  const concerns = new Map(concernRows.map((r) => [r.id, r.n]));

  const universes = stories.map((s) => toSummary(s, counts, concerns));

  const activeConcerns = await db.all(`
    SELECT a.id, a.project_id AS "universeId", s.title AS "universeTitle",
           a.derivative_id AS "workId", a.section_id AS "sectionId",
           a.selected_text AS "selectedText", a.note, a.updated_at AS "updatedAt"
    FROM reader_annotations a
    JOIN stories s ON s.id = a.project_id
    WHERE a.kind = 'concern' AND a.status = 'active'${mine('a.project_id')}
    ORDER BY a.updated_at DESC
    LIMIT 20
  `, ...who);

  const pendingRepairs = await db.all(`
    SELECT r.id, r.project_id AS "universeId", s.title AS "universeTitle",
           r.derivative_id AS "workId", r.section_id AS "sectionId",
           r.rationale, r.status, r.updated_at AS "updatedAt"
    FROM repair_proposals r
    JOIN stories s ON s.id = r.project_id
    WHERE r.status IN ('pending', 'ready')${mine('r.project_id')}
    ORDER BY r.updated_at DESC
    LIMIT 20
  `, ...who);

  const totalCanonEntities = universes.reduce(
    (n, u) => n + Object.values(u.canonCounts).reduce((a, b) => a + (b ?? 0), 0), 0,
  );
  const totalWorks = universes.reduce((n, u) => n + u.worksCount, 0);
  const openConcernsCount = universes.reduce((n, u) => n + u.concernsCount, 0);

  res.json({
    briefing: {
      headline: universes.length === 0
        ? 'No universes yet'
        : `${universes.length} ${universes.length === 1 ? 'universe' : 'universes'} in the codex`,
      summary: universes.length === 0
        ? 'Create the first universe to begin charting its canon.'
        : `${totalCanonEntities.toLocaleString('en-US')} canon entities across ${universes.length} ${universes.length === 1 ? 'universe' : 'universes'}, with ${totalWorks} derivative ${totalWorks === 1 ? 'work' : 'works'}.`,
      totalUniverses: universes.length,
      totalWorks,
      totalCanonEntities,
      openConcernsCount,
      readyRepairsCount: pendingRepairs.filter((r) => r.status === 'ready').length,
    },
    universes,
    activeConcerns,
    recentActivity: [],
    pendingRepairs,
    systemStatus: { status: 'ok', activeGenerationsCount: 0, queuedTasksCount: 0 },
  });
});

/** GET /editorial/universes/:id/direction */
router.get('/universes/:id/direction', async (req, res) => {
  const story = await db.get(`
    SELECT id, title, theme_id AS "themeId", theme_overrides AS "themeOverrides",
           cover_image_url AS "coverImageUrl", persistent_goal AS "persistentGoal",
           temporary_focus AS "temporaryFocus", guardrails, autonomy_mode AS "autonomyMode"
    FROM stories WHERE id = ?
  `, req.params.id);

  if (!story) return res.status(404).json({ error: 'Universe not found' });

  res.json({
    universeId: story.id,
    persistentGoal: story.persistentGoal ?? '',
    temporaryFocus: story.temporaryFocus ?? '',
    guardrails: asJson(story.guardrails, []),
    autonomyMode: story.autonomyMode ?? 'assisted',
    theme: {
      id: story.themeId ?? 'neutral-codex',
      overrides: asJson(story.themeOverrides, {}),
      coverImageUrl: story.coverImageUrl ?? undefined,
    },
  });
});

/** PATCH /editorial/universes/:id/direction */
router.patch('/universes/:id/direction', async (req, res) => {
  const { persistentGoal, temporaryFocus, guardrails, autonomyMode } = req.body ?? {};

  if (autonomyMode !== undefined && !AUTONOMY_MODES.has(autonomyMode)) {
    return res.status(400).json({
      error: `Invalid autonomyMode '${autonomyMode}'. Allowed: ${[...AUTONOMY_MODES].join(', ')}.`,
    });
  }
  if (guardrails !== undefined && !Array.isArray(guardrails)) {
    return res.status(400).json({ error: 'guardrails must be an array of strings.' });
  }

  const existing = await db.get('SELECT id FROM stories WHERE id = ?', req.params.id);
  if (!existing) return res.status(404).json({ error: 'Universe not found' });

  await db.run(`
    UPDATE stories SET
      persistent_goal = COALESCE(?, persistent_goal),
      temporary_focus = COALESCE(?, temporary_focus),
      guardrails = COALESCE(?, guardrails),
      autonomy_mode = COALESCE(?, autonomy_mode),
      updated_at = now()
    WHERE id = ?
  `,
  persistentGoal ?? null,
  temporaryFocus ?? null,
  guardrails === undefined ? null : JSON.stringify(guardrails),
  autonomyMode ?? null,
  req.params.id);

  const updated = await db.get(`
    SELECT persistent_goal AS "persistentGoal", temporary_focus AS "temporaryFocus",
           guardrails, autonomy_mode AS "autonomyMode"
    FROM stories WHERE id = ?
  `, req.params.id);

  res.json({
    universeId: req.params.id,
    persistentGoal: updated.persistentGoal ?? '',
    temporaryFocus: updated.temporaryFocus ?? '',
    guardrails: asJson(updated.guardrails, []),
    autonomyMode: updated.autonomyMode,
  });
});

/** PATCH /editorial/universes/:id/theme */
router.patch('/universes/:id/theme', async (req, res) => {
  const { themeId, overrides, coverImageUrl, previousOverrides } = req.body ?? {};

  if (overrides !== undefined && (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides))) {
    return res.status(400).json({ error: 'overrides must be an object of token values.' });
  }

  // A theme editor reads the universe and its story exceptions together.
  // Refuse a stale snapshot rather than losing another editor's changes.
  const expected = previousOverrides === undefined ? null : JSON.stringify(previousOverrides);
  const updated = await db.get(`
    UPDATE stories SET
      theme_id = COALESCE(?, theme_id),
      theme_overrides = COALESCE(?, theme_overrides),
      cover_image_url = COALESCE(?, cover_image_url),
      updated_at = now()
    WHERE id = ? AND (?::jsonb IS NULL OR theme_overrides = ?::jsonb)
    RETURNING theme_id AS "themeId", theme_overrides AS "themeOverrides",
              cover_image_url AS "coverImageUrl"
  `,
  themeId ?? null,
  overrides === undefined ? null : JSON.stringify(overrides),
  coverImageUrl ?? null,
  req.params.id, expected, expected);

  if (!updated) {
    const existing = await db.get('SELECT id FROM stories WHERE id = ?', req.params.id);
    if (!existing) return res.status(404).json({ error: 'Universe not found' });
    return res.status(409).json({ error: 'Themes changed in another window. Reload before saving.' });
  }

  res.json({
    id: updated.themeId ?? 'neutral-codex',
    overrides: asJson(updated.themeOverrides, {}),
    coverImageUrl: updated.coverImageUrl ?? undefined,
  });
});


/**
 * GET /editorial/universes/:id/activity
 *
 * What moved, newest first, across every record type that can say when it
 * moved. Three tables could not, until migration 024: places, factions and
 * events carried no timestamps at all, which is why the overview's "recently
 * updated" list only ever contained characters. It was not a lazy query.
 *
 * Rows written before that migration have no timestamp and are left out rather
 * than dated `now()`, which would have every record in the universe claim it
 * changed today. A feed that lies on its first render is worse than a short one,
 * so the response says how many records it cannot place in time and the surface
 * can be honest about it.
 */
router.get('/universes/:id/activity', async (req, res) => {
  const projectId = req.params.id;
  const limit = Math.min(Number(req.query.limit) || 12, 50);

  const universe = await db.get('SELECT id FROM stories WHERE id = ?', projectId);
  if (!universe) return res.status(404).json({ error: 'Universe not found' });

  // The lens each kind opens in, so a row on the front door can be a way in
  // rather than a notification. Same mapping the index uses; every kind here
  // has one, unlike the index, which also carries kinds nothing else shows.
  const KINDS = [
    ['character', 'characters', 'name', 'characters'],
    ['place', 'locations', 'name', 'geography'],
    ['faction', 'factions', 'name', 'societies'],
    ['event', 'timeline_events', 'title', 'timeline'],
    ['creature', 'bestiary', 'name', 'bestiary'],
    ['technology', 'technologies', 'name', 'technologies'],
    ['work', 'derivative_works', 'title', 'works'],
  ];

  const rows = [];
  let undated = 0;
  for (const [kind, table, titleColumn, lens] of KINDS) {
    const found = await db.all(`
      SELECT id, ${titleColumn} AS title,
             COALESCE(updated_at, created_at) AS at
      FROM ${table}
      WHERE project_id = ? AND COALESCE(updated_at, created_at) IS NOT NULL
      ORDER BY COALESCE(updated_at, created_at) DESC
      LIMIT ?
    `, projectId, limit).catch(() => []);
    for (const row of found) rows.push({ ...row, kind, lens });

    const missing = await db.get(`
      SELECT count(*)::int AS n FROM ${table}
      WHERE project_id = ? AND COALESCE(updated_at, created_at) IS NULL
    `, projectId).catch(() => null);
    undated += missing?.n ?? 0;
  }

  rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  // How many there are, not just how many fit. Reporting `undated` while
  // silently dropping the tail was honest about one kind of omission and quiet
  // about the larger one: on a full universe this showed 12 of 76 and said so
  // about neither.
  return res.json({
    universeId: projectId,
    undated,
    dated: rows.length,
    rows: rows.slice(0, limit),
  });
});


/**
 * GET /editorial/universes/:id/index
 *
 * Everything in one universe, as a register: what it is, what it is called, a
 * line about it, when it last moved, and whether it is protected.
 *
 * The encyclopedia surface used to build this itself out of the catalog and
 * could not order it, because the catalog carries no timestamps -- so it fell
 * back to the order the categories happen to be declared in, which is why it
 * read as a table of contents rather than a register.
 *
 * Undated rows are returned, and flagged. They predate migration 024 and cannot
 * be placed in time; leaving them out would silently hide a third of a universe
 * from its own index, which is the failure this page already had.
 */
router.get('/universes/:id/index', async (req, res) => {
  const projectId = req.params.id;
  const universe = await db.get('SELECT id FROM stories WHERE id = ?', projectId);
  if (!universe) return res.status(404).json({ error: 'Universe not found' });

  // `lens` is where the row opens. Three of these have none, which is the whole
  // reason this surface needs to exist: nothing else in the app shows them.
  const KINDS = [
    ['character', 'characters', 'name', 'description', 'characters'],
    ['place', 'locations', 'name', 'description', 'geography'],
    ['faction', 'factions', 'name', 'description', 'societies'],
    ['event', 'timeline_events', 'title', 'description', 'timeline'],
    ['creature', 'bestiary', 'name', 'description', 'bestiary'],
    // These three have no lens, which is the whole reason this surface needs to
    // exist: nothing else in the app shows them. Their columns are their own --
    // a technology has principles rather than a description, a signal has a
    // transcript -- and guessing wrong here fails into an empty category that
    // looks exactly like a universe with none.
    ['technology', 'technologies', 'name', 'principles', null],
    ['signal', 'mystery_signals', 'designation', 'transmission_transcript', null],
    ['arc', 'story_arcs', 'title', 'description', null],
  ];

  const rows = [];
  for (const [kind, table, titleColumn, detailColumn, lens] of KINDS) {
    const found = await db.all(`
      SELECT id, ${titleColumn} AS title, ${detailColumn} AS detail,
             COALESCE(updated_at, created_at) AS at,
             is_protected AS "isProtected"
      FROM ${table} WHERE project_id = ?
    `, projectId).catch(() => []);
    for (const row of found) {
      rows.push({
        id: String(row.id),
        kind,
        lens,
        title: row.title ?? '',
        detail: String(row.detail ?? '').replace(/\s+/g, ' ').trim(),
        at: row.at ?? null,
        isProtected: Boolean(row.isProtected),
      });
    }
  }

  // Newest first, and everything that cannot be dated after all of it, in its
  // own order rather than jumbled among the dated ones.
  const dated = rows.filter((r) => r.at).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const undated = rows.filter((r) => !r.at)
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title));

  return res.json({ universeId: projectId, dated, undated });
});

export default router;
