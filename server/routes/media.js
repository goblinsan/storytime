import { dimensionsOf } from '../imageSize.js';
import express, { Router } from 'express';
import { randomUUID } from 'crypto';
import db from '../db.js';
import { keepBytes, keepImage } from '../mediaStore.js';

const router = Router();

const KINDS = new Set(['reference', 'generated', 'panel', 'cover', 'map']);
// 'universe' is the setting itself: a picture of everything rather than of
// something in it. Its subject_id is the project's own id, so the catalogue
// can be asked the same question about it as about anything else.
const SUBJECT_TYPES = new Set(['character', 'location', 'item', 'faction_crest',
  'creature', 'universe', 'event', 'technology', 'panel']);

function asJson(value, fallback) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string' || !value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

const shape = (row) => ({
  id: row.id,
  universeId: row.projectId,
  url: row.url,
  kind: row.kind,
  title: row.title ?? '',
  caption: row.caption ?? '',
  // The picture's own shape, when it was read as it was kept.
  width: row.width ?? null,
  height: row.height ?? null,
  subject: row.subjectType ? { type: row.subjectType, id: row.subjectId } : null,
  observableTraits: asJson(row.observableTraits, []),
  inferredTraits: asJson(row.inferredTraits, []),
  uncertainties: asJson(row.uncertainties, []),
  visualDescription: row.visualDescription ?? '',
  descriptionStatus: row.descriptionStatus,
  dashboardTaskId: row.dashboardTaskId ?? null,
  // The work whose style it was drawn in, when it was drawn for one.
  work: row.workId ? { id: row.workId, title: row.workTitle ?? null } : null,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const SELECT = `
  SELECT id, project_id AS "projectId", url, kind, title, caption, width, height,
         subject_type AS "subjectType", subject_id AS "subjectId",
         observable_traits AS "observableTraits", inferred_traits AS "inferredTraits",
         uncertainties, visual_description AS "visualDescription",
         description_status AS "descriptionStatus", dashboard_task_id AS "dashboardTaskId",
         work_id AS "workId",
         created_at AS "createdAt", updated_at AS "updatedAt"
  FROM media_assets
`;

/** GET /media?projectId=... */
/**
 * What a picture is OF, by name.
 *
 * An asset records its subject as a type and an id, which is enough to file it
 * and not enough to caption it: the library showed "Location reference" on
 * seven tiles because it knew each was a location and not which. Names are
 * looked up in one read per kind of subject rather than one per picture.
 */
const SUBJECT_NAMES = {
  character: ['characters', 'name'],
  location: ['locations', 'name'],
  faction_crest: ['factions', 'name'],
  creature: ['bestiary', 'name'],
  event: ['timeline_events', 'title'],
  technology: ['technologies', 'name'],
  // A panel has no name of its own: it is the nth frame of a page, and that
  // is what a caption under it should say.
  panel: ['work_panels', 'description'],
  universe: ['stories', 'title'],
};

async function attachSubjectNames(assets) {
  const byType = new Map();
  for (const a of assets) {
    if (!a.subject?.id || !SUBJECT_NAMES[a.subject.type]) continue;
    if (!byType.has(a.subject.type)) byType.set(a.subject.type, new Set());
    byType.get(a.subject.type).add(String(a.subject.id));
  }
  for (const [type, ids] of byType) {
    const [table, column] = SUBJECT_NAMES[type];
    const list = [...ids];
    const rows = await db.all(
      `SELECT id, ${column} AS name FROM ${table} WHERE id IN (${list.map(() => '?').join(',')})`,
      ...list,
    ).catch(() => []);
    const names = new Map(rows.map((r) => [String(r.id), r.name]));
    for (const a of assets) {
      if (a.subject?.type === type) a.subject.name = names.get(String(a.subject.id)) ?? null;
    }
  }
  return assets;
}

/** The title of the work each picture was drawn for, in one read. */
async function attachWorkTitles(assets) {
  const ids = [...new Set(assets.map((a) => a.work?.id).filter(Boolean))];
  if (!ids.length) return assets;
  const rows = await db.all(
    `SELECT id, title FROM derivative_works WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids,
  );
  const titles = new Map(rows.map((r) => [r.id, r.title]));
  for (const a of assets) if (a.work) a.work.title = titles.get(a.work.id) ?? null;
  return assets;
}

/**
 * Which work a picture is drawn for.
 *
 * Said outright, it must be a work in the same universe; null says none.
 * Unsaid, it is found from the proposal the picture came from: every picture
 * handler records the work whose style it drew in, and keeping a preview hands
 * over that preview's URL. A picture uploaded by hand matches no proposal and
 * belongs to no work.
 */
async function workFor(projectId, workId, url) {
  if (workId === null || workId === '') return { id: null };
  if (workId !== undefined) {
    const w = await db.get('SELECT id FROM derivative_works WHERE id = ? AND project_id = ?', workId, projectId);
    return w ? { id: w.id } : { error: 'That work is not in this universe.' };
  }
  const found = await db.get(`
    SELECT payload->'proposed'->>'workId' AS "workId" FROM generated_drafts
    WHERE project_id = ? AND payload->'proposed'->>'workId' IS NOT NULL
      AND position(? in (payload->'proposed'->'images')::text) > 0
    ORDER BY updated_at DESC LIMIT 1
  `, projectId, url);
  if (!found?.workId) return { id: null };
  const w = await db.get('SELECT id FROM derivative_works WHERE id = ? AND project_id = ?', found.workId, projectId);
  return { id: w?.id ?? null };
}

router.get('/', async (req, res) => {
  const { projectId, kind } = req.query;
  if (!projectId) return res.status(400).json({ error: 'projectId is required' });

  const params = [projectId];
  let sql = `${SELECT} WHERE project_id = ?`;
  if (kind) {
    sql += ' AND kind = ?';
    params.push(kind);
  }
  sql += ' ORDER BY updated_at DESC';

  const rows = await db.all(sql, ...params);
  res.json(await attachWorkTitles(await attachSubjectNames(rows.map(shape))));
});

/**
 * POST /media - catalog an asset.
 *
 * `adopt: true` says the URL is somewhere temporary and the picture should be
 * copied onto storage before it is written down. That is what accepting a
 * generated preview does: the URL it arrives with points into a render
 * machine's output folder, which is cleared, and whose filenames start again
 * from one when it is. Cataloguing that URL records a promise nobody kept.
 *
 * Adoption is asked for rather than assumed, because most assets cataloged
 * here already live somewhere permanent and re-hosting them would be wrong.
 */
/**
 * POST /media/upload
 *
 * A picture the author already has.
 *
 * Everything else on this surface arrives by asking a model for one, which is
 * no use at all when you have the image and simply want it in the record. The
 * bytes come up as the request body rather than as multipart, because that
 * needs no parser and no dependency: the browser can send a File directly, and
 * the content type is the one the file already declares.
 *
 * The storage rules are the ones every other kept picture obeys, because they
 * are the same function: named by content hash, refused if the volume is not
 * mounted, never written to the app host's own disk.
 */
router.post('/upload', express.raw({ type: 'image/*', limit: '32mb' }), async (req, res) => {
  const { projectId, subjectType, subjectId, kind = 'reference', title } = req.query;
  const contentType = (req.headers['content-type'] ?? '').split(';')[0].trim();

  if (!projectId) return res.status(400).json({ error: 'projectId is required.' });
  if (!contentType.startsWith('image/')) {
    return res.status(415).json({ error: `Send an image; this was ${contentType || 'untyped'}.` });
  }
  if (!KINDS.has(String(kind))) {
    return res.status(400).json({ error: `Invalid kind '${kind}'. Allowed: ${[...KINDS].join(', ')}.` });
  }
  if (subjectType && !SUBJECT_TYPES.has(String(subjectType))) {
    return res.status(400).json({ error: `Invalid subject type '${subjectType}'.` });
  }
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ error: 'No image data arrived.' });
  }

  const universe = await db.get('SELECT id FROM stories WHERE id = ?', projectId);
  if (!universe) return res.status(404).json({ error: 'Universe not found' });

  let panelWorkId = null;
  if (subjectType === 'panel') {
    const panel = await db.get(`SELECT w.id FROM work_panels p
      JOIN work_pages g ON g.id = p.page_id JOIN derivative_works w ON w.id = g.work_id
      WHERE p.id = ? AND w.project_id = ?`, subjectId ?? '', projectId);
    if (!panel) return res.status(400).json({ error: 'That panel is not in this universe.' });
    panelWorkId = panel.id;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(contentType)) {
      return res.status(415).json({ error: 'Use a PNG, JPEG, WebP, or GIF image for panel artwork.' });
    }
  }

  let kept;

  let size = null;
  try {
    kept = await keepBytes(req.body, contentType);
    size = dimensionsOf(req.body);
  } catch (error) {
    return res.status(400).json({ error: `Could not store that image: ${error.message}` });
  }
  // An upload has nowhere else to live: unlike a generated preview there is no
  // URL to fall back on, so a missing volume has to be refused rather than
  // recorded as a picture pointing at nothing.
  if (!kept.stored) return res.status(503).json({ error: kept.detail });

  const id = randomUUID();
  try {
    await db.run(`
      INSERT INTO media_assets (id, project_id, url, kind, title, subject_type, subject_id, work_id, width, height)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, id, projectId, kept.url, String(kind), title ? String(title) : '',
    subjectType ? String(subjectType) : null, subjectId ? String(subjectId) : null, panelWorkId,
    size?.width ?? null, size?.height ?? null);
  } catch (error) {
    return res.status(500).json({
      error: `The picture was stored but could not be catalogued: ${error.message}`,
      stored: true,
      url: kept.url,
    });
  }

  const row = await db.get(`${SELECT} WHERE id = ?`, id);
  return res.status(201).json({ ...shape(row), stored: kept.stored, storage: kept.detail });
});

router.post('/', async (req, res) => {
  const {
    projectId, url, kind = 'reference', title = null, caption = null, subject = null,
    adopt = false, workId,
  } = req.body ?? {};

  if (!projectId || typeof url !== 'string' || !url.trim()) {
    return res.status(400).json({ error: 'projectId and url are required.' });
  }
  if (!KINDS.has(kind)) {
    return res.status(400).json({ error: `Invalid kind '${kind}'. Allowed: ${[...KINDS].join(', ')}.` });
  }
  if (subject && !SUBJECT_TYPES.has(subject.type)) {
    return res.status(400).json({ error: `Invalid subject type '${subject?.type}'.` });
  }

  const universe = await db.get('SELECT id FROM stories WHERE id = ?', projectId);
  if (!universe) return res.status(404).json({ error: 'Universe not found' });
  const work = await workFor(projectId, workId, url.trim());
  if (work.error) return res.status(400).json({ error: work.error });

  // Copy first, then write the row, so a cataloged asset always points at
  // something that is really there. The other order leaves a row pointing at a
  // file that was never written when the copy fails.
  let kept = { stored: false, url: url.trim(), detail: '' };
  if (adopt) {
    try {
      kept = await keepImage(url.trim());
    } catch (error) {
      return res.status(502).json({ error: `Could not copy that image to storage: ${error.message}` });
    }
  }

  const id = randomUUID();
  try {
    await db.run(`
      INSERT INTO media_assets (id, project_id, url, kind, title, caption, subject_type, subject_id, work_id, width, height)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, id, projectId, kept.url, kind, title, caption,
    subject?.type ?? null, subject?.id ?? null, work.id, kept.width ?? null, kept.height ?? null);
  } catch (error) {
    // The copy has already happened by now, so say so rather than implying
    // nothing occurred. The file is not deleted: it is named by its content
    // hash, so it may be the same bytes another row already points at, and a
    // later keep of this same picture will reuse it rather than write again.
    return res.status(500).json({
      error: `The picture was copied to storage but could not be catalogued: ${error.message}`,
      stored: kept.stored,
      url: kept.url,
    });
  }

  const row = await db.get(`${SELECT} WHERE id = ?`, id);
  // `stored` and `storage` are about this request, not about the row, so they
  // sit beside the asset rather than inside it: a reader should be able to tell
  // that a copy happened -- or that it could not -- without inferring it from
  // the shape of a URL.
  const [asset] = await attachWorkTitles([shape(row)]);
  res.status(201).json({ ...asset, stored: kept.stored, storage: kept.detail });
});

/**
 * POST /media/:id/describe - request a visual description.
 *
 * Records the request and the dashboard task that will fulfil it. It does not
 * write a description: that arrives from a visual_description_from_image job
 * whose output the consistency gate has already validated.
 */
router.post('/:id/describe', async (req, res) => {
  const asset = await db.get('SELECT id, description_status FROM media_assets WHERE id = ?', req.params.id);
  if (!asset) return res.status(404).json({ error: 'Asset not found' });

  await db.run(`
    UPDATE media_assets
    SET description_status = 'requested', dashboard_task_id = ?, updated_at = now()
    WHERE id = ?
  `, req.body?.dashboardTaskId ?? null, req.params.id);

  res.status(202).json(shape(await db.get(`${SELECT} WHERE id = ?`, req.params.id)));
});

/** PATCH /media/:id - record a completed description, or accept one. */
router.patch('/:id', async (req, res) => {
  const {
    observableTraits, inferredTraits, uncertainties, visualDescription, descriptionStatus, caption,
    workId,
  } = req.body ?? {};

  if (descriptionStatus !== undefined
    && !['none', 'requested', 'ready', 'accepted'].includes(descriptionStatus)) {
    return res.status(400).json({ error: `Invalid descriptionStatus '${descriptionStatus}'.` });
  }
  for (const [name, value] of [
    ['observableTraits', observableTraits],
    ['inferredTraits', inferredTraits],
    ['uncertainties', uncertainties],
  ]) {
    if (value !== undefined && !Array.isArray(value)) {
      return res.status(400).json({ error: `${name} must be an array of strings.` });
    }
  }

  // The one invariant this table exists to hold: a trait cannot be both seen
  // and guessed, because the whole point is that a reader can tell them apart.
  const seen = (observableTraits ?? []).map((t) => String(t).trim().toLowerCase());
  const guessed = (inferredTraits ?? []).map((t) => String(t).trim().toLowerCase());
  const overlap = seen.filter((t) => guessed.includes(t));
  if (overlap.length > 0) {
    return res.status(400).json({
      error: `A trait cannot be both observable and inferred: ${[...new Set(overlap)].join(', ')}.`,
    });
  }

  const asset = await db.get('SELECT id, project_id AS "projectId" FROM media_assets WHERE id = ?', req.params.id);
  if (!asset) return res.status(404).json({ error: 'Asset not found' });
  // Sent at all means asked for: a work to move it to, or null for none.
  const retag = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'workId');
  const work = retag ? await workFor(asset.projectId, workId ?? null, '') : { id: null };
  if (work.error) return res.status(400).json({ error: work.error });

  await db.run(`
    UPDATE media_assets SET
      observable_traits = COALESCE(?, observable_traits),
      inferred_traits = COALESCE(?, inferred_traits),
      uncertainties = COALESCE(?, uncertainties),
      visual_description = COALESCE(?, visual_description),
      description_status = COALESCE(?, description_status),
      caption = COALESCE(?, caption),
      work_id = CASE WHEN ?::boolean THEN ? ELSE work_id END,
      updated_at = now()
    WHERE id = ?
  `,
  observableTraits === undefined ? null : JSON.stringify(observableTraits),
  inferredTraits === undefined ? null : JSON.stringify(inferredTraits),
  uncertainties === undefined ? null : JSON.stringify(uncertainties),
  visualDescription ?? null,
  descriptionStatus ?? null,
  caption ?? null,
  retag, work.id,
  req.params.id);

  res.json(shape(await db.get(`${SELECT} WHERE id = ?`, req.params.id)));
});

/** DELETE /media/:id */
router.delete('/:id', async (req, res) => {
  const { changes } = await db.run('DELETE FROM media_assets WHERE id = ?', req.params.id);
  if (!changes) return res.status(404).json({ error: 'Asset not found' });
  res.status(204).end();
});

export default router;
