import { buildEpub } from '../epub.js';
import { pdfAvailable, printUrlFor, renderPdf } from '../pdf.js';
import { editionOf, publishStory, withdrawStory } from '../editions.js';
import { membership } from '../accounts.js';
import { renderPass } from '../access.js';
import { MEDIA_ROUTE, readKept } from '../mediaStore.js';
import { Router } from 'express';
import { panelImageContext } from '../panelImageAgent.js';
import { validatePageDesign } from '../pageDesign.js';
import { EDIT, keepDraft } from '../workDrafts.js';
import { parseList, readPages } from '../workPages.js';
import { randomUUID } from 'crypto';
import db from '../db.js';
import { AUDIENCES, WORK_TYPES } from '../workForms.js';

const router = Router();

// Every form the page offers; what each means to the agent is in workForms.js.
const VALID_TYPES = WORK_TYPES;
const knownAudience = (a) => a === '' || Object.prototype.hasOwnProperty.call(AUDIENCES, a);
const VALID_STATUSES = ['draft', 'in_progress', 'completed', 'accepted', 'in_review', 'archived'];

/**
 * What a panel was told to be. Dialogue is a list of who says what, in order,
 * because two people speak in one panel all the time; sound is a list of
 * noises. Anything else said about them is refused rather than stored as a
 * shape the reader cannot draw.
 */
function panelFrom(body) {
  const said = {};
  for (const key of ['framing', 'description', 'caption']) {
    if (Object.prototype.hasOwnProperty.call(body, key)) said[key] = String(body[key] ?? '');
  }
  if (Object.prototype.hasOwnProperty.call(body, 'dialogue')) {
    if (!Array.isArray(body.dialogue)) return { error: 'dialogue must be a list of { speaker, line }.' };
    said.dialogue = body.dialogue
      .map((d) => ({ speaker: String(d?.speaker ?? '').trim(), line: String(d?.line ?? '').trim() }))
      .filter((d) => d.speaker || d.line);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'sfx')) {
    if (!Array.isArray(body.sfx)) return { error: 'sfx must be a list of sounds.' };
    said.sfx = body.sfx.map((s) => String(s ?? '').trim()).filter(Boolean);
  }
  return said;
}

function safeJson(val, fallback) {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

// List derivative works for a project
router.get('/', async (req, res) => {
  const { projectId, type } = req.query;

  if (!projectId) {
    return res.status(400).json({ error: 'projectId is required' });
  }

  let sql = `
    SELECT id, project_id as "projectId", type, title, description,
           status, content, source_canon_references as "sourceCanonReferences",
           metadata, image_style as "imageStyle", image_style_negative as "imageStyleNegative",
           created_at as "createdAt", updated_at as "updatedAt"
    FROM derivative_works
    WHERE project_id = ?
  `;
  const params = [projectId];

  if (type) {
    sql += ' AND type = ?';
    params.push(type);
  }
  sql += ' ORDER BY updated_at DESC';

  const rows = await db.all(sql, ...params);
  const result = rows.map((r) => ({
    ...r,
    sourceCanonReferences: safeJson(r.sourceCanonReferences, []),
    metadata: safeJson(r.metadata, {}),
  }));

  res.json(result);
});

/**
 * The library as a tree: every work, with which work it is a part of and where
 * it falls in it. Words are counted here so the tree can say how much of a
 * part exists without shipping every chapter's prose to draw one line.
 */
router.get('/surface/index', async (req, res) => {
  const { projectId } = req.query;
  if (!projectId) return res.status(400).json({ error: 'projectId is required' });

  const rows = await db.all(`
    SELECT id, title, type, status, description,
           parent_id AS "parentId", part_number AS "partNumber",
           CASE WHEN coalesce(trim(content), '') = '' THEN 0
                ELSE array_length(regexp_split_to_array(trim(content), '\\s+'), 1) END AS words,
           audience, adapted_from_id AS "adaptedFromId",
           created_at AS "createdAt"
    FROM derivative_works WHERE project_id = ?
    ORDER BY part_number NULLS LAST, created_at
  `, projectId);

  const parts = new Map();
  for (const r of rows) if (r.parentId) parts.set(r.parentId, (parts.get(r.parentId) ?? 0) + 1);
  return res.json({
    works: rows.map((r) => ({ ...r, words: Number(r.words) || 0, partCount: parts.get(r.id) ?? 0 })),
  });
});

/**
 * One work in full: its record, the parts it is made of in order, the work it
 * is a part of, and what it draws on -- the canon it names and the cast it
 * bills -- so the surface can link each to where it lives.
 */
router.get('/surface/:id', async (req, res) => {
  const w = await db.get(`
    SELECT id, project_id AS "projectId", title, type, status, description, content,
           metadata, source_canon_references AS "sourceCanonReferences",
           parent_id AS "parentId", part_number AS "partNumber", updated_at AS "updatedAt",
           arc_id AS "arcId", act_id AS "actId",
           audience, adapted_from_id AS "adaptedFromId",
           image_style AS "imageStyle", image_style_negative AS "imageStyleNegative"
    FROM derivative_works WHERE id = ?
  `, req.params.id);
  if (!w) return res.status(404).json({ error: 'Work not found' });

  // The arc it is built from: its own, or the nearest work it is a part of.
  // A chapter tells an act of the arc its story is built from.
  let arcId = w.arcId ?? null;
  let inherited = false;
  for (let up = w.parentId, steps = 0; !arcId && up && steps < 5; steps += 1) {
    const above = await db.get('SELECT parent_id AS "parentId", arc_id AS "arcId" FROM derivative_works WHERE id = ?', up);
    if (!above) break;
    if (above.arcId) { arcId = above.arcId; inherited = true; }
    up = above.parentId;
  }
  const arc = arcId ? await db.get('SELECT id, title FROM story_arcs WHERE id = ?', arcId) : null;
  const acts = arc
    ? await db.all('SELECT id, act_number AS "actNumber", title FROM arc_acts WHERE arc_id = ? ORDER BY act_number', arc.id)
    : [];
  const act = w.actId
    ? acts.find((a) => a.id === w.actId)
      ?? await db.get('SELECT id, act_number AS "actNumber", title FROM arc_acts WHERE id = ?', w.actId)
    : null;

  const parts = await db.all(`
    SELECT id, title, type, status, description,
           parent_id AS "parentId", part_number AS "partNumber", act_id AS "actId",
           CASE WHEN coalesce(trim(content), '') = '' THEN 0
                ELSE array_length(regexp_split_to_array(trim(content), '\\s+'), 1) END AS words
    FROM derivative_works WHERE parent_id = ?
    ORDER BY part_number NULLS LAST, created_at
  `, w.id);

  const parent = w.parentId
    ? await db.get('SELECT id, title FROM derivative_works WHERE id = ?', w.parentId)
    : null;

  // What it adapts, and what has been made from it: a graphic novel of this
  // story, or the page of it that adapts this chapter.
  const adaptedFrom = w.adaptedFromId
    ? await db.get('SELECT id, title, type FROM derivative_works WHERE id = ?', w.adaptedFromId) ?? null
    : null;
  const adaptations = await db.all(
    'SELECT id, title, type FROM derivative_works WHERE adapted_from_id = ? ORDER BY created_at', w.id,
  );

  const cast = await db.all(`
    SELECT wc.character_id AS id, c.name, wc.billing
    FROM work_characters wc JOIN characters c ON c.id = wc.character_id
    WHERE wc.work_id = ?
    ORDER BY wc.billing NULLS LAST, c.name
  `, w.id).catch(() => []);

  const drafts = await db.all(`
    SELECT id, words, reason, created_at AS "createdAt", left(content, 280) AS opening
    FROM work_drafts WHERE work_id = ? ORDER BY created_at DESC
  `, w.id);

  const content = w.content ?? '';
  return res.json({
    drafts,
    work: {
      ...w,
      content,
      words: content.trim() ? content.trim().split(/\s+/).length : 0,
      metadata: safeJson(w.metadata, {}),
      sourceCanonReferences: safeJson(w.sourceCanonReferences, []),
    },
    parts: parts.map((p) => ({ ...p, words: Number(p.words) || 0 })),
    parent,
    cast,
    arc: arc ? { ...arc, inherited } : null,
    acts,
    act: act ?? null,
    adaptedFrom,
    adaptations,
  });
});

/**
 * A new part of a work, numbered after the last one.
 *
 * It inherits what its work draws on and the work's type -- a chapter of a
 * story is a story -- and writes the parent into the metadata as well as the
 * column, because the pipeline that composed the existing chapters reads it
 * from there.
 */
router.post('/surface/:id/parts', async (req, res) => {
  const { title, description = '', actId = null } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'title is required' });
  }
  const parent = await db.get(`
    SELECT id, project_id AS "projectId", type, source_canon_references AS refs
    FROM derivative_works WHERE id = ?
  `, req.params.id);
  if (!parent) return res.status(404).json({ error: 'Work not found' });

  const last = await db.get(
    'SELECT max(part_number) AS n FROM derivative_works WHERE parent_id = ?', parent.id,
  );
  const partNumber = (Number(last?.n) || 0) + 1;
  const id = randomUUID();
  const now = new Date().toISOString();
  const refs = typeof parent.refs === 'string' ? parent.refs : JSON.stringify(parent.refs ?? []);

  await db.run(`
    INSERT INTO derivative_works
      (id, project_id, type, title, description, status, content,
       source_canon_references, metadata, created_at, updated_at, parent_id, part_number, act_id)
    VALUES (?, ?, ?, ?, ?, 'draft', '', ?, ?, ?, ?, ?, ?, ?)
  `, id, parent.projectId, parent.type, title.trim(), String(description).trim(), refs,
  JSON.stringify({ parentStoryId: parent.id, chapterNumber: partNumber }),
  now, now, parent.id, partNumber, actId || null);

  return res.status(201).json({ id, title: title.trim(), partNumber, parentId: parent.id });
});

/**
 * Partial update, field by field, for the surface that edits one at a time.
 * The PUT below takes a whole work and is what the older client sends.
 */
router.patch('/surface/:id', async (req, res) => {
  const existing = await db.get('SELECT id FROM derivative_works WHERE id = ?', req.params.id);
  if (!existing) return res.status(404).json({ error: 'Work not found' });

  const { title, description, content, status, imageStyle, imageStyleNegative, audience, type } = req.body ?? {};
  if (audience != null && !knownAudience(audience)) {
    return res.status(400).json({ error: `No audience called '${audience}'.` });
  }
  if (type !== undefined && !WORK_TYPES.includes(type)) {
    return res.status(400).json({ error: `No form called '${type}'.` });
  }
  // Why the old prose is being kept, when it is more than an edit: accepting a
  // composed chapter says so, and the list of drafts says it back.
  const because = typeof req.body?.draftReason === 'string' && req.body.draftReason.trim()
    ? req.body.draftReason.trim().slice(0, 120) : EDIT;
  if (content != null) await keepDraft(db, req.params.id, content, because);

  // The arc it is built from, and the act a part tells. Sent at all means
  // asked for, so null clears it; either must be in the work's own universe.
  const linking = (key) => Object.prototype.hasOwnProperty.call(req.body ?? {}, key);
  const universe = (await db.get('SELECT project_id AS "projectId" FROM derivative_works WHERE id = ?', req.params.id))?.projectId;
  if (linking('arcId') && req.body.arcId) {
    const arc = await db.get('SELECT project_id AS "projectId" FROM story_arcs WHERE id = ?', req.body.arcId);
    if (!arc || arc.projectId !== universe) return res.status(400).json({ error: 'That arc is not in this universe.' });
  }
  if (linking('actId') && req.body.actId) {
    const act = await db.get(`
      SELECT arc.project_id AS "projectId" FROM arc_acts a JOIN story_arcs arc ON arc.id = a.arc_id WHERE a.id = ?
    `, req.body.actId);
    if (!act || act.projectId !== universe) return res.status(400).json({ error: 'That act is not in this universe.' });
  }

  // A work's form is the whole story's: a storybook turned into an
  // illustrated novel takes its parts with it, and a part changed changes
  // the story it is part of. Pages, frames and pictures are kept as they
  // are; only how the form is read, composed and printed changes.
  if (type !== undefined) {
    const own = await db.get('SELECT parent_id AS "parentId" FROM derivative_works WHERE id = ?', req.params.id);
    const root = own?.parentId ?? req.params.id;
    await db.run('UPDATE derivative_works SET type = ?, updated_at = ? WHERE id = ? OR parent_id = ?', type, new Date().toISOString(), root, root);
  }

  await db.run(`
    UPDATE derivative_works SET
      title       = COALESCE(?, title),
      description = COALESCE(?, description),
      content     = COALESCE(?, content),
      status      = COALESCE(?, status),
      image_style = COALESCE(?, image_style),
      image_style_negative = COALESCE(?, image_style_negative),
      audience    = COALESCE(?, audience),
      arc_id      = CASE WHEN ?::boolean THEN ? ELSE arc_id END,
      act_id      = CASE WHEN ?::boolean THEN ? ELSE act_id END,
      -- What the author asked of the adaptation: a key inside metadata, so
      -- writing it leaves the rest of what metadata carries where it was.
      metadata    = CASE WHEN ?::boolean
                      THEN jsonb_set(COALESCE(metadata, '{}'::jsonb), '{adaptation}', to_jsonb(?::text))
                      ELSE metadata END,
      updated_at  = ?
    WHERE id = ?
  `, title ?? null, description ?? null, content ?? null, status ?? null,
  // An empty style is a real value -- it is how one is cleared -- so only a
  // style not sent at all leaves the column alone.
  imageStyle == null ? null : String(imageStyle),
  imageStyleNegative == null ? null : String(imageStyleNegative),
  audience ?? null,
  linking('arcId'), linking('arcId') ? (req.body.arcId || null) : null,
  linking('actId'), linking('actId') ? (req.body.actId || null) : null,
  typeof req.body?.adaptation === 'string', typeof req.body?.adaptation === 'string' ? req.body.adaptation.trim() : null,
  new Date().toISOString(), req.params.id);

  // A work moved to another arc takes its parts with it, and a part that says
  // it tells an act of the arc it has left is telling nobody's: it went on
  // being listed under that act, on the other arc's page. So the acts that do
  // not belong to the new arc are let go, all the way down, and a part is
  // placed in an act of its new arc when there is one to place it in.
  if (linking('arcId')) {
    const { changes } = await db.run(`
      WITH RECURSIVE tree AS (
        SELECT id FROM derivative_works WHERE id = ?
        UNION ALL
        SELECT w.id FROM derivative_works w JOIN tree t ON w.parent_id = t.id
      )
      UPDATE derivative_works SET act_id = NULL, updated_at = ?
      WHERE id IN (SELECT id FROM tree)
        AND act_id IS NOT NULL
        AND act_id NOT IN (SELECT id FROM arc_acts WHERE arc_id = ?)
    `, req.params.id, new Date().toISOString(), req.body.arcId || '');
    return res.json({ ok: true, actsReleased: changes });
  }

  return res.json({ ok: true });
});

/**
 * The pages of a part, and the panels on them.
 *
 * Read once, they are adopted from the script the agent wrote (workPages.js);
 * from then on the records are the work and the script column is what they
 * were made from. A storyboard reads the same way: a page is a scene, a panel
 * is a shot, and the framing is the column a shot list is read down.
 */
/**
 * The work as an EPUB: its written parts in order, or itself as one chapter,
 * with the pictures where they fall. One file to send to a reader.
 */
router.get('/surface/:id/epub', async (req, res) => {
  const work = await db.get('SELECT id, title, content FROM derivative_works WHERE id = ?', req.params.id);
  if (!work) return res.status(404).json({ error: 'Work not found' });
  const parts = await db.all(`
    SELECT id, title, content FROM derivative_works
    WHERE parent_id = ? AND part_number IS NOT NULL AND coalesce(trim(content), '') <> ''
    ORDER BY part_number
  `, work.id);
  const chapters = [];
  for (const chapter of (parts.length ? parts : [work])) {
    chapters.push({ id: chapter.id, title: chapter.title, content: chapter.content ?? '', pages: await readPages(db, chapter.id) });
  }
  const pictureFor = async (panelId) => {
    const art = await db.get(`
      SELECT url FROM media_assets WHERE subject_type = 'panel' AND subject_id = ? ORDER BY created_at DESC LIMIT 1
    `, panelId);
    const name = art?.url?.startsWith(`${MEDIA_ROUTE}/`) ? art.url.slice(MEDIA_ROUTE.length + 1) : null;
    if (!name) return null;
    const kept = await readKept(name);
    return kept ? { name, bytes: kept.bytes, contentType: kept.contentType } : null;
  };
  // The work's own cover, when it has designed one, is the book's cover.
  const coverPage = (await readPages(db, work.id)).find((p) => p.design?.role === 'cover');
  const cover = coverPage?.panels?.[0] ? await pictureFor(coverPage.panels[0].id) : null;
  const { bytes, filename } = await buildEpub({ title: work.title, chapters, cover }, pictureFor);
  res.setHeader('Content-Type', 'application/epub+zip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(bytes);
});

/**
 * The print view of a work as a PDF, rendered here so it is the sheets the
 * preview shows: one sheet, one page, no dialog in between. The query is
 * the print view's own choices, passed through.
 */
/** Whether this server can make a PDF at all, so the print view offers it only where it can. */
router.get('/pdf', async (_req, res) => {
  res.json({ available: await pdfAvailable() });
});

router.get('/surface/:id/pdf', async (req, res) => {
  const work = await db.get('SELECT id, title, project_id AS "projectId" FROM derivative_works WHERE id = ?', req.params.id);
  if (!work) return res.status(404).json({ error: 'Work not found' });
  if (!(await pdfAvailable())) {
    return res.status(503).json({ error: 'PDF rendering is not available on this server. Print, and choose "Save as PDF" in the print dialog with margins set to none.' });
  }
  const query = new URLSearchParams(req.query).toString();
  let bytes;
  try {
    // On the public site the render acts as the person who asked (server/access.js).
    bytes = await renderPdf(printUrlFor(work.projectId, work.id, query), req.account ? { headers: renderPass(req.account) } : {});
  } catch (error) {
    return res.status(502).json({ error: `The PDF could not be rendered: ${error.message}` });
  }
  const name = String(work.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'story';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`);
  return res.send(bytes);
});

/**
 * Publishing: a frozen copy of the story this work belongs to, readable by
 * anyone at /read/<slug> (server/editions.js). On the public site only the
 * universe's owner may publish or withdraw it.
 */
async function mayPublish(req, res) {
  if (!req.account) return true;
  const work = await db.get('SELECT project_id AS "projectId" FROM derivative_works WHERE id = ?', req.params.id);
  if (work && (await membership(req.account.id, work.projectId)) === 'owner') return true;
  res.status(403).json({ error: 'Only the owner of this universe can publish its works.' });
  return false;
}

router.get('/:id/edition', async (req, res) => {
  const edition = await editionOf(req.params.id);
  if (!edition) return res.status(404).json({ error: 'Work not found' });
  return res.json(edition);
});

router.post('/:id/edition', async (req, res) => {
  if (!(await mayPublish(req, res))) return undefined;
  const edition = await publishStory(req.params.id, req.account?.id ?? null);
  if (!edition) return res.status(404).json({ error: 'Work not found' });
  return res.status(201).json(edition);
});

router.delete('/:id/edition', async (req, res) => {
  if (!(await mayPublish(req, res))) return undefined;
  const edition = await withdrawStory(req.params.id);
  if (!edition) return res.status(404).json({ error: 'Work not found' });
  return res.json(edition);
});

router.get('/surface/:id/pages', async (req, res) => {
  const work = await db.get('SELECT id FROM derivative_works WHERE id = ?', req.params.id);
  if (!work) return res.status(404).json({ error: 'Work not found' });
  return res.json({ pages: await readPages(db, work.id) });
});

/**
 * Where a plate falls in the prose it interrupts, as a count of the paragraphs
 * before it. Absent leaves it unplaced, which is what every page of a drawn
 * form is; null takes a placement away again.
 */
function anchorIn(body, key = 'afterParagraph') {
  if (!Object.prototype.hasOwnProperty.call(body ?? {}, key)) return { missing: true };
  const said = body[key];
  if (said === null || said === '') return { value: null };
  if (!Number.isInteger(said) || said < 0 || said > 10000) {
    return { error: 'afterParagraph must be a whole number of paragraphs, or null.' };
  }
  return { value: said };
}

/** A new page, after the last one. */
router.post('/surface/:id/pages', async (req, res) => {
  const work = await db.get('SELECT id FROM derivative_works WHERE id = ?', req.params.id);
  if (!work) return res.status(404).json({ error: 'Work not found' });
  const anchor = anchorIn(req.body);
  if (anchor.error) return res.status(400).json({ error: anchor.error });
  const last = await db.get('SELECT max(page_number) AS n FROM work_pages WHERE work_id = ?', work.id);
  const id = randomUUID();
  const now = new Date().toISOString();
  const pageNumber = (Number(last?.n) || 0) + 1;
  await db.run(`
    INSERT INTO work_pages (id, work_id, page_number, note, after_paragraph, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `, id, work.id, pageNumber, String(req.body?.note ?? '').trim(),
  anchor.missing ? null : anchor.value, now, now);
  return res.status(201).json({ id, pageNumber });
});

router.patch('/pages/:pageId', async (req, res) => {
  const page = await db.get('SELECT id FROM work_pages WHERE id = ?', req.params.pageId);
  if (!page) return res.status(404).json({ error: 'Page not found' });
  const { note, pageNumber, design } = req.body ?? {};
  const anchor = anchorIn(req.body);
  if (anchor.error) return res.status(400).json({ error: anchor.error });
  if (design !== undefined) {
    const error = validatePageDesign(design);
    if (error) return res.status(400).json({ error });
    const panels = await db.all('SELECT id FROM work_panels WHERE page_id = ?', page.id);
    const ids = new Set(panels.map((p) => p.id));
    if (Object.keys(design.frames).some((id) => !ids.has(id))) {
      return res.status(400).json({ error: 'The page panels changed. Reload the page before saving its layout.' });
    }
  }
  await db.run(`
    UPDATE work_pages SET
      note = COALESCE(?, note),
      page_number = COALESCE(?, page_number),
      design = COALESCE(?::jsonb, design),
      -- Not COALESCE: null is a placement being taken away, not an absent field.
      after_paragraph = CASE WHEN ? THEN ? ELSE after_paragraph END,
      updated_at = ?
    WHERE id = ?
  `, note ?? null, Number.isInteger(pageNumber) ? pageNumber : null,
  design === undefined ? null : JSON.stringify(design),
  !anchor.missing, anchor.missing ? null : anchor.value,
  new Date().toISOString(), page.id);
  return res.json({ ok: true });
});

/**
 * The order of a work's pages, given in full, renumbered one to n. As with
 * parts: every page named exactly once, or nothing changes.
 */
router.put('/surface/:id/pages/order', async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
  if (!ids || !ids.every((x) => typeof x === 'string')) {
    return res.status(400).json({ error: 'ids must list every page of the work, in order' });
  }
  if (!(await db.get('SELECT id FROM derivative_works WHERE id = ?', req.params.id))) {
    return res.status(404).json({ error: 'Work not found' });
  }
  const pages = await db.all('SELECT id FROM work_pages WHERE work_id = ?', req.params.id);
  const have = new Set(pages.map((p) => p.id));
  const given = new Set(ids);
  if (given.size !== ids.length || given.size !== have.size || ![...given].every((id) => have.has(id))) {
    return res.status(400).json({ error: 'The order must name every page of this work exactly once' });
  }
  const now = new Date().toISOString();
  // No two pages of a work may share a number, so they step aside first and
  // take their new numbers second; both inside one transaction.
  await db.transaction(async (tx) => {
    await tx.run('UPDATE work_pages SET page_number = -page_number WHERE work_id = ?', req.params.id);
    for (const [i, id] of ids.entries()) {
      await tx.run('UPDATE work_pages SET page_number = ?, updated_at = ? WHERE id = ? AND work_id = ?', i + 1, now, id, req.params.id);
    }
  });
  return res.json({ ok: true });
});

router.delete('/pages/:pageId', async (req, res) => {
  const { changes } = await db.run('DELETE FROM work_pages WHERE id = ?', req.params.pageId);
  if (!changes) return res.status(404).json({ error: 'Page not found' });
  return res.json({ ok: true });
});

/** A new panel on a page, after the last one. */
router.post('/pages/:pageId/panels', async (req, res) => {
  const page = await db.get('SELECT id FROM work_pages WHERE id = ?', req.params.pageId);
  if (!page) return res.status(404).json({ error: 'Page not found' });
  const said = panelFrom(req.body ?? {});
  if (said.error) return res.status(400).json({ error: said.error });
  const last = await db.get('SELECT max(panel_number) AS n FROM work_panels WHERE page_id = ?', page.id);
  const number = (Number(last?.n) || 0) + 1;
  const id = randomUUID();
  const now = new Date().toISOString();
  await db.run(`
    INSERT INTO work_panels
      (id, page_id, panel_number, framing, description, caption, dialogue, sfx, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, id, page.id, number, said.framing ?? '', said.description ?? '', said.caption ?? '',
  JSON.stringify(said.dialogue ?? []), JSON.stringify(said.sfx ?? []), now, now);
  return res.status(201).json({ id, panelNumber: number });
});

/** Read the exact default prompt before asking ComfyUI to draw. */
router.get('/panels/:panelId/image-prompt', async (req, res) => {
  if (!req.query.projectId) return res.status(400).json({ error: 'projectId is required.' });
  try {
    const { settings, source, options } = await panelImageContext(db, req.query.projectId, req.params.panelId, req.query.sourceId);
    return res.json({ settings, sourceId: source.id, sourceLabel: source.label, model: source.model,
      sampler: options.sampler ?? 'dpmpp_2m', scheduler: options.scheduler ?? 'karras', batch: options.batch ?? 2 });
  } catch (e) { return res.status(400).json({ error: e.message }); }
});

router.patch('/panels/:panelId', async (req, res) => {
  const panel = await db.get('SELECT id FROM work_panels WHERE id = ?', req.params.panelId);
  if (!panel) return res.status(404).json({ error: 'Panel not found' });
  const said = panelFrom(req.body ?? {});
  if (said.error) return res.status(400).json({ error: said.error });
  const has = (key) => Object.prototype.hasOwnProperty.call(req.body ?? {}, key);
  await db.run(`
    UPDATE work_panels SET
      framing = COALESCE(?, framing),
      description = COALESCE(?, description),
      caption = COALESCE(?, caption),
      dialogue = COALESCE(?, dialogue),
      sfx = COALESCE(?, sfx),
      panel_number = COALESCE(?, panel_number),
      updated_at = ?
    WHERE id = ?
  `, said.framing ?? null, said.description ?? null, said.caption ?? null,
  has('dialogue') ? JSON.stringify(said.dialogue ?? []) : null,
  has('sfx') ? JSON.stringify(said.sfx ?? []) : null,
  Number.isInteger(req.body?.panelNumber) ? req.body.panelNumber : null,
  new Date().toISOString(), panel.id);
  return res.json({ ok: true });
});

router.delete('/panels/:panelId', async (req, res) => {
  const { changes } = await db.run('DELETE FROM work_panels WHERE id = ?', req.params.panelId);
  if (!changes) return res.status(404).json({ error: 'Panel not found' });
  return res.json({ ok: true });
});

/** One earlier draft, in full. */
router.get('/drafts/:draftId', async (req, res) => {
  const draft = await db.get(`
    SELECT id, work_id AS "workId", content, words, reason, created_at AS "createdAt"
    FROM work_drafts WHERE id = ?
  `, req.params.draftId);
  if (!draft) return res.status(404).json({ error: 'Draft not found' });
  return res.json(draft);
});

/**
 * Make an earlier draft the prose again. What it replaces is kept as a draft
 * in turn, so restoring is never the way something gets lost.
 */
router.post('/drafts/:draftId/restore', async (req, res) => {
  const draft = await db.get(
    'SELECT id, work_id AS "workId", content FROM work_drafts WHERE id = ?', req.params.draftId,
  );
  if (!draft) return res.status(404).json({ error: 'Draft not found' });
  await db.transaction(async (tx) => {
    await keepDraft(tx, draft.workId, draft.content, 'Before an earlier draft was restored');
    await tx.run('UPDATE derivative_works SET content = ?, updated_at = ? WHERE id = ?',
      draft.content, new Date().toISOString(), draft.workId);
    await tx.run('DELETE FROM work_drafts WHERE id = ?', draft.id);
  });
  return res.json({ ok: true, workId: draft.workId });
});

/**
 * The order of a work's parts, given in full.
 *
 * Parts are numbered as they are added, so a prologue written last was part
 * six. The new order names every part of the work exactly once, and the parts
 * are renumbered one to n in that order; the number kept in each part's
 * metadata follows, since the migration that gave parts their numbers read it
 * from there. Anything else -- a part of another work, one left out, one named
 * twice -- is refused whole, so a slip can't leave two parts sharing a number.
 */
router.put('/surface/:id/parts/order', async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
  if (!ids || !ids.every((x) => typeof x === 'string')) {
    return res.status(400).json({ error: 'ids must list every part of the work, in order' });
  }
  const parts = await db.all(
    'SELECT id FROM derivative_works WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at', req.params.id,
  );
  if (!(await db.get('SELECT id FROM derivative_works WHERE id = ?', req.params.id))) {
    return res.status(404).json({ error: 'Work not found' });
  }
  const have = new Set(parts.map((p) => p.id));
  const given = new Set(ids);
  if (given.size !== ids.length || given.size !== have.size || ![...given].every((id) => have.has(id))) {
    return res.status(400).json({ error: 'The order must name every part of this work exactly once' });
  }
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    for (const [i, id] of ids.entries()) {
      await tx.run(`
        UPDATE derivative_works
        SET part_number = ?, updated_at = ?,
            metadata = coalesce(metadata::jsonb, '{}'::jsonb) || jsonb_build_object('chapterNumber', ?::int)
        WHERE id = ? AND parent_id = ?
      `, i + 1, now, i + 1, id, req.params.id);
    }
  });
  const ordered = await db.all(`
    SELECT id, title, part_number AS "partNumber" FROM derivative_works
    WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at
  `, req.params.id);
  return res.json({ parts: ordered });
});

/**
 * Several of a work's earlier drafts at once, or all of them. Named by id
 * they are deleted only if they are this work's; unnamed, every draft the
 * work has goes. Nothing else of the work is touched.
 */
router.delete('/surface/:id/drafts', async (req, res) => {
  const existing = await db.get('SELECT id FROM derivative_works WHERE id = ?', req.params.id);
  if (!existing) return res.status(404).json({ error: 'Work not found' });
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === 'string') : null;
  if (ids && !ids.length) return res.json({ deleted: 0 });
  const result = ids
    ? await db.run(`DELETE FROM work_drafts WHERE work_id = ? AND id IN (${ids.map(() => '?').join(', ')})`, req.params.id, ...ids)
    : await db.run('DELETE FROM work_drafts WHERE work_id = ?', req.params.id);
  return res.json({ deleted: result.changes });
});

router.delete('/drafts/:draftId', async (req, res) => {
  const result = await db.run('DELETE FROM work_drafts WHERE id = ?', req.params.draftId);
  if (!result.changes) return res.status(404).json({ error: 'Draft not found' });
  return res.json({ ok: true });
});

// Get a single derivative work
router.get('/:id', async (req, res) => {
  const r = await db.get(`
    SELECT id, project_id as "projectId", type, title, description,
           status, content, source_canon_references as "sourceCanonReferences",
           metadata, image_style as "imageStyle", image_style_negative as "imageStyleNegative",
           created_at as "createdAt", updated_at as "updatedAt"
    FROM derivative_works
    WHERE id = ?
  `, req.params.id);

  if (!r) {
    return res.status(404).json({ error: 'Derivative work not found' });
  }

  res.json({
    ...r,
    sourceCanonReferences: safeJson(r.sourceCanonReferences, []),
    metadata: safeJson(r.metadata, {}),
  });
});

// Create a derivative work
router.post('/', async (req, res) => {
  const {
    projectId,
    type,
    title = '',
    description = '',
    status = 'draft',
    content = '',
    sourceCanonReferences = [],
    metadata = {},
    adaptedFromId = null,
    audience = '',
  } = req.body;

  if (!projectId) {
    return res.status(400).json({ error: 'projectId is required' });
  }

  if (!VALID_TYPES.includes(type)) {
    return res.status(400).json({
      error: `Invalid derivative type '${type}'. Must be one of: ${VALID_TYPES.join(', ')}`,
    });
  }

  if (!knownAudience(audience)) {
    return res.status(400).json({ error: `No audience called '${audience}'.` });
  }

  // An adaptation is made from a work in the same universe, and starts where
  // that work stands: its arc, its cast, what it draws on, and a part for
  // each of its parts, each linked to the part it adapts.
  const source = adaptedFromId
    ? await db.get(`
        SELECT id, project_id AS "projectId", arc_id AS "arcId", source_canon_references AS refs
        FROM derivative_works WHERE id = ?
      `, adaptedFromId)
    : null;
  if (adaptedFromId && (!source || source.projectId !== projectId)) {
    return res.status(400).json({ error: 'The work to adapt is not in this universe.' });
  }
  const refs = source && !(Array.isArray(sourceCanonReferences) && sourceCanonReferences.length)
    ? safeJson(source.refs, [])
    : sourceCanonReferences;

  const id = randomUUID();
  const now = new Date().toISOString();
  let partsMade = 0;

  await db.transaction(async (tx) => {
    await tx.run(`
      INSERT INTO derivative_works (
        id, project_id, type, title, description, status, content,
        source_canon_references, metadata, created_at, updated_at,
        adapted_from_id, audience, arc_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?, ?, ?, ?)
    `,
      id,
      projectId,
      type,
      title,
      description,
      VALID_STATUSES.includes(status) ? status : 'draft',
      content,
      JSON.stringify(refs),
      JSON.stringify(metadata),
      now,
      now,
      source?.id ?? null,
      audience,
      source?.arcId ?? null,
    );
    if (!source) return;

    await tx.run(`
      INSERT INTO work_characters (work_id, character_id, billing, importance)
      SELECT ?, character_id, billing, importance FROM work_characters WHERE work_id = ?
    `, id, source.id);

    const parts = await tx.all(`
      SELECT id, title, description, act_id AS "actId", source_canon_references AS refs
      FROM derivative_works WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at
    `, source.id);
    for (const part of parts) {
      partsMade += 1;
      await tx.run(`
        INSERT INTO derivative_works
          (id, project_id, type, title, description, status, content, source_canon_references, metadata,
           created_at, updated_at, parent_id, part_number, act_id, adapted_from_id, audience)
        VALUES (?, ?, ?, ?, ?, 'draft', '', ?::jsonb, ?::jsonb, ?, ?, ?, ?, ?, ?, ?)
      `, randomUUID(), projectId, type, part.title, part.description ?? '',
      JSON.stringify(safeJson(part.refs, [])),
      JSON.stringify({ parentStoryId: id, chapterNumber: partsMade }),
      now, now, id, partsMade, part.actId ?? null, part.id, audience);
    }
  });

  const created = await db.get(`
    SELECT id, project_id as "projectId", type, title, description,
           status, content, source_canon_references as "sourceCanonReferences",
           metadata, image_style as "imageStyle", image_style_negative as "imageStyleNegative",
           audience, adapted_from_id as "adaptedFromId",
           created_at as "createdAt", updated_at as "updatedAt"
    FROM derivative_works WHERE id = ?
  `, id);

  res.status(201).json({
    ...created,
    partsMade,
    sourceCanonReferences: safeJson(created.sourceCanonReferences, []),
    metadata: safeJson(created.metadata, {}),
  });
});

// Update a derivative work
router.put('/:id', async (req, res) => {
  const {
    title,
    description,
    status,
    content,
    sourceCanonReferences,
    metadata,
    imageStyle,
    imageStyleNegative,
  } = req.body;

  const existing = await db.get('SELECT id FROM derivative_works WHERE id = ?', req.params.id);
  if (!existing) {
    return res.status(404).json({ error: 'Derivative work not found' });
  }

  if (content != null) await keepDraft(db, req.params.id, content);

  const now = new Date().toISOString();

  await db.run(`
    UPDATE derivative_works SET
      title = COALESCE(?, title),
      description = COALESCE(?, description),
      status = COALESCE(?, status),
      content = COALESCE(?, content),
      source_canon_references = COALESCE(?::jsonb, source_canon_references),
      metadata = COALESCE(?::jsonb, metadata),
      image_style = COALESCE(?, image_style),
      image_style_negative = COALESCE(?, image_style_negative),
      updated_at = ?
    WHERE id = ?
  `,
    title,
    description,
    status && VALID_STATUSES.includes(status) ? status : null,
    content,
    sourceCanonReferences ? JSON.stringify(sourceCanonReferences) : null,
    metadata ? JSON.stringify(metadata) : null,
    // Empty string is a real value here -- it is how somebody clears a style --
    // so only undefined leaves the column alone.
    imageStyle === undefined ? null : String(imageStyle),
    imageStyleNegative === undefined ? null : String(imageStyleNegative),
    now,
    req.params.id,
  );

  const updated = await db.get(`
    SELECT id, project_id as "projectId", type, title, description,
           status, content, source_canon_references as "sourceCanonReferences",
           metadata, image_style as "imageStyle", image_style_negative as "imageStyleNegative",
           created_at as "createdAt", updated_at as "updatedAt"
    FROM derivative_works WHERE id = ?
  `, req.params.id);

  res.json({
    ...updated,
    sourceCanonReferences: safeJson(updated.sourceCanonReferences, []),
    metadata: safeJson(updated.metadata, {}),
  });
});

// Delete a derivative work
router.delete('/:id', async (req, res) => {
  const result = await db.run('DELETE FROM derivative_works WHERE id = ?', req.params.id);
  if (result.changes === 0) {
    return res.status(404).json({ error: 'Derivative work not found' });
  }
  res.json({ success: true });
});

// Generate a structured derivative brief from universe canon (Task 817)
router.post('/generate-brief', async (req, res) => {
  const {
    projectId,
    type,
    title,
    focus = '',
    selectedEntityIds = [],
  } = req.body;

  if (!projectId || !type) {
    return res.status(400).json({ error: 'projectId and type are required' });
  }

  if (!VALID_TYPES.includes(type)) {
    return res.status(400).json({
      error: `Invalid derivative type '${type}'. Must be one of: ${VALID_TYPES.join(', ')}`,
    });
  }

  // 1. Gather universe project and canon facts
  const universe = await db.get('SELECT id, title, description FROM stories WHERE id = ?', projectId);
  if (!universe) {
    return res.status(404).json({ error: 'Universe project not found' });
  }

  const [allChars, allLocs, allFacs, allTimeline, allBestiary] = await Promise.all([
    db.all('SELECT id, name, role, motivation, current_location_id as "currentLocationId" FROM characters WHERE project_id = ?', projectId),
    db.all('SELECT id, name, region_type as "regionType", description FROM locations WHERE project_id = ?', projectId),
    db.all('SELECT id, name, description, goals FROM factions WHERE project_id = ?', projectId),
    db.all('SELECT id, date, title, description FROM timeline_events WHERE project_id = ? ORDER BY date ASC, id ASC', projectId),
    db.all('SELECT id, name, category, tactics, hearts, description FROM bestiary WHERE project_id = ?', projectId),
  ]);

  // Filter or prioritize selected entities
  const filterOrAll = (list) => {
    if (!selectedEntityIds.length) return list;
    const filtered = list.filter((item) => selectedEntityIds.includes(item.id));
    return filtered.length > 0 ? filtered : list;
  };

  const scopedChars = filterOrAll(allChars);
  const scopedLocs = filterOrAll(allLocs);
  const scopedFacs = filterOrAll(allFacs);
  const scopedEvents = filterOrAll(allTimeline);
  const scopedBestiary = filterOrAll(allBestiary);

  // Compile source canon references
  const sourceCanonReferences = [
    ...scopedChars.slice(0, 4).map((c) => ({ entityType: 'character', entityId: c.id, name: c.name })),
    ...scopedLocs.slice(0, 3).map((l) => ({ entityType: 'location', entityId: l.id, name: l.name })),
    ...scopedFacs.slice(0, 3).map((f) => ({ entityType: 'faction', entityId: f.id, name: f.name })),
    ...scopedEvents.slice(0, 3).map((e) => ({ entityType: 'timeline_event', entityId: e.id, name: e.title })),
    ...scopedBestiary.slice(0, 2).map((b) => ({ entityType: 'bestiary', entityId: b.id, name: b.name })),
  ];

  const primaryChar = scopedChars[0] || { name: 'A Local Protagonist', role: 'Wanderer' };
  const primaryLoc = scopedLocs[0] || { name: 'The Frontier Basin', regionType: 'region' };
  const primaryFac = scopedFacs[0] || { name: 'The Regional Council', description: 'Local authority' };
  const incitingEvent = scopedEvents[0] || { title: 'The Unsettled Peace', date: 'Recent Era' };

  let generatedTitle = title?.trim() || `${universe.title}: ${type.toUpperCase()}`;
  let briefDescription = '';
  let content = '';
  let metadata = {};

  if (type === 'campaign') {
    briefDescription = `A tabletop campaign brief set in ${primaryLoc.name}, dealing with tensions between ${primaryFac.name} and surrounding threats.`;
    content = `# Campaign Brief: ${generatedTitle}

## Setting & Starting Hub
- **Primary Location**: ${primaryLoc.name} (${primaryLoc.regionType || 'settlement'})
- **Atmospheric Context**: ${universe.description || 'A world of emerging lore and shifting power.'}

## Inciting Incident
- **Event**: ${incitingEvent.title} (${incitingEvent.date || 'Recent Era'})
- **Table Stakes**: Following ${incitingEvent.title}, localized unrest has erupted around ${primaryLoc.name}.

## Dramatis Personae
${scopedChars.slice(0, 3).map((c) => `- **${c.name}** (${c.role || 'NPC'}): ${c.motivation || 'Guards local interests.'}`).join('\n') || '- Local tavern keeper and harbor scout.'}

## Faction Pressures
${scopedFacs.slice(0, 2).map((f) => `- **${f.name}**: ${f.description || 'Vying for control.'}`).join('\n') || '- Local loyalists versus border raiders.'}

## Encounter Threats & In-Universe Ecology
${scopedBestiary.slice(0, 3).map((b) => `- **${b.name}** (${b.category || 'Threat'}): ${b.description || 'Regional entity.'}
  - *In-Universe Origin*: ${b.inUniverseBackstory || 'Indigenous creature shaped by the regional confluence.'}
  - *Motivation & Behavior*: ${b.motivation || 'Defends its territorial perimeter against encroaching travelers.'}`).join('\n') || '- Goblin scout ambush on the northern ridge.'}
`;

    // Create D&D export payload
    metadata.dndExportPayload = {
      jobType: 'draft_campaign_asset_bundle',
      schemaVersion: 1,
      worldBrief: {
        name: generatedTitle,
        summary: briefDescription,
        themes: ['frontier survival', 'faction intrigue'],
        openQuestions: [`Who stands to gain if ${primaryLoc.name} falls?`],
      },
      characters: scopedChars.slice(0, 3).map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role || 'Key NPC',
        summary: c.motivation || 'Active in the district.',
        motivation: c.motivation || 'Maintain local order.',
        locationId: primaryLoc.id,
        factionIds: scopedFacs[0] ? [scopedFacs[0].id] : [],
      })),
      factions: scopedFacs.slice(0, 2).map((f) => ({
        id: f.id,
        name: f.name,
        summary: f.description || 'Faction operating in the area.',
        goal: 'Secure strategic dominance.',
        pressure: 'Resources and trade are restricted.',
      })),
      locations: scopedLocs.slice(0, 2).map((l) => ({
        id: l.id,
        name: l.name,
        summary: l.description || 'Key campaign location.',
        regionType: l.regionType || 'district',
      })),
      timelineEvents: scopedEvents.slice(0, 2).map((e) => ({
        id: e.id,
        date: e.date || 'Era 1',
        title: e.title,
        summary: e.description || 'A turning point.',
      })),
    };
  } else if (type === 'story') {
    briefDescription = `A narrative prose story following ${primaryChar.name} as they navigate the aftermath of ${incitingEvent.title}.`;
    content = `# Story Outline: ${generatedTitle}

## Logline
When ${incitingEvent.title} shatters the uneasy peace in ${primaryLoc.name}, ${primaryChar.name} must confront ${primaryFac.name} before an escalating crisis destroys everything they hold dear.

## Characters
- **Protagonist**: ${primaryChar.name} (${primaryChar.role || 'Protagonist'}) — Driven by: ${primaryChar.motivation || 'Survival and truth'}.
- **Opposition / Rival**: ${scopedChars[1]?.name || 'An unknown operative from ' + primaryFac.name}.

## Act Structure
- **Act I: The Disturbance**: Life in ${primaryLoc.name} is upended when ripples from ${incitingEvent.title} arrive.
- **Act II: Escalation**: ${primaryChar.name} journeys across the frontier, unearthing deeper friction within ${primaryFac.name}.
- **Act III: Climax & Resolution**: A direct confrontation at ${primaryLoc.name} forces a permanent shift in the regional balance.
`;
  } else if (type === 'screenplay') {
    briefDescription = `A visual screenplay brief emphasizing cinematic sequences in ${primaryLoc.name}.`;
    content = `# Screenplay Treatment: ${generatedTitle}

## Setting the Scene
EXT. ${primaryLoc.name.toUpperCase()} - DUSK
The landscape lies shadowed beneath the ridge. Mist clings to the ground as signs of ${incitingEvent.title} become visible.

## Dramatic Core
${primaryChar.name.toUpperCase()} stands on the precipice, watching ${primaryFac.name} enforcers advance.

## Key Scene Beats
1. **Teaser**: Discovery of evidence connected to ${incitingEvent.title}.
2. **First Turning Point**: ${primaryChar.name} is given an impossible ultimatum.
3. **Midpoint**: An ambush in the treacherous terrain of ${primaryLoc.name}.
4. **Climax**: High-stakes face-off resolving the regional power struggle.
`;
  } else if (type === 'game_concept') {
    briefDescription = `An interactive game design brief set in ${universe.title}, emphasizing exploration, survival, and faction influence.`;
    content = `# Game Concept Document: ${generatedTitle}

## High Concept
An immersive exploration RPG set in ${universe.title}. Players establish an outpost in ${primaryLoc.name}, negotiate with ${primaryFac.name}, and survive encounters with regional beasts.

## Core Gameplay Loops
1. **Explore & Scout**: Traverse ${primaryLoc.name} and unearth ancient timeline relics.
2. **Faction Diplomacy**: Gain reputation or provoke conflict with ${scopedFacs.map((f) => f.name).join(' and ') || primaryFac.name}.
3. **Tactical Combat**: Face threats like ${scopedBestiary[0]?.name || 'wild predators'} utilizing environmental advantages.
`;
  } else if (type === 'storyboard') {
    briefDescription = `A sequential storyboard beat sheet capturing key visual frames across ${primaryLoc.name}.`;
    content = `# Storyboard Sequence: ${generatedTitle}

## Frame 1: Establishing Vista
- **Shot**: Wide angle crane shot over ${primaryLoc.name}.
- **Audio / Mood**: Distant wind; ominous quiet following ${incitingEvent.title}.

## Frame 2: Character Introduction
- **Shot**: Medium close-up on ${primaryChar.name}.
- **Action**: Eyes fixed on the horizon, noticing smoke from the north.

## Frame 3: Conflict Eruption
- **Shot**: Dynamic Dutch angle as ${primaryFac.name} banner comes into view.
- **Action**: Confrontation initiates at the border gate.

## Frame 4: Cliffhanger Beat
- **Shot**: Low angle tracking shot of an encroaching threat.
`;
  }

  // 2. Save derivative work
  const derivativeId = randomUUID();
  const now = new Date().toISOString();

  await db.run(`
    INSERT INTO derivative_works (
      id, project_id, type, title, description, status, content,
      source_canon_references, metadata, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'draft', ?, ?::jsonb, ?::jsonb, ?, ?)
  `,
    derivativeId,
    projectId,
    type,
    generatedTitle,
    briefDescription,
    content,
    JSON.stringify(sourceCanonReferences),
    JSON.stringify(metadata),
    now,
    now,
  );

  const created = await db.get(`
    SELECT id, project_id as "projectId", type, title, description,
           status, content, source_canon_references as "sourceCanonReferences",
           metadata, image_style as "imageStyle", image_style_negative as "imageStyleNegative",
           created_at as "createdAt", updated_at as "updatedAt"
    FROM derivative_works WHERE id = ?
  `, derivativeId);

  res.status(201).json({
    ...created,
    sourceCanonReferences: safeJson(created.sourceCanonReferences, []),
    metadata: safeJson(created.metadata, {}),
  });
});

// D&D export format endpoint
router.get('/:id/dnd-export', async (req, res) => {
  const derivative = await db.get(`
    SELECT id, project_id as "projectId", type, title, description, metadata
    FROM derivative_works WHERE id = ?
  `, req.params.id);

  if (!derivative) {
    return res.status(404).json({ error: 'Derivative work not found' });
  }

  if (derivative.type !== 'campaign') {
    return res.status(400).json({ error: 'D&D export is only available for campaign derivatives' });
  }

  const metadata = safeJson(derivative.metadata, {});
  let payload = metadata.dndExportPayload;

  if (!payload) {
    const rawRefs = await db.get(
      'SELECT source_canon_references FROM derivative_works WHERE id = ?',
      derivative.id,
    );
    const refs = safeJson(rawRefs?.source_canon_references, []);
    payload = {
      jobType: 'draft_campaign_asset_bundle',
      schemaVersion: 1,
      worldBrief: {
        name: derivative.title,
        summary: derivative.description,
        themes: ['frontier rescue', 'tactical encounter', 'faction friction'],
        openQuestions: ['What ancient power stirs beneath the forest canopy?'],
      },
      characters: refs.filter((r) => r.entityType === 'character').map((c) => ({
        id: c.entityId,
        name: c.name,
        role: 'Key NPC / Operative',
        summary: 'Active in the campaign district.',
        motivation: 'Pursue mission objectives.',
      })),
      locations: refs.filter((r) => r.entityType === 'location').map((l) => ({
        id: l.entityId,
        name: l.name,
        summary: 'Primary operating area.',
        regionType: 'district',
      })),
      factions: refs.filter((r) => r.entityType === 'faction').map((f) => ({
        id: f.entityId,
        name: f.name,
        summary: 'Faction operating in the area.',
        goal: 'Secure strategic control.',
      })),
      threats: await Promise.all(
        refs.filter((r) => r.entityType === 'bestiary').map(async (b) => {
          const dbRow = await db.get(
            `SELECT name, category, hearts, tactics, description, notes,
                    in_universe_backstory as "inUniverseBackstory",
                    motivation, ecological_niche as "ecologicalNiche",
                    demographic_adaptations as "demographicAdaptations"
             FROM bestiary WHERE id = ? OR name = ?`,
            b.entityId, b.name,
          );
          const adaptations = safeJson(dbRow?.demographicAdaptations, {});
          return {
            id: b.entityId,
            name: dbRow?.name || b.name,
            category: dbRow?.category || 'Combatant',
            hearts: dbRow?.hearts || 3,
            tactics: safeJson(dbRow?.tactics, ['Aggressive ambush', 'Swarm']),
            description: dbRow?.description || 'Regional creature.',
            inUniverseBackstory: dbRow?.inUniverseBackstory || 'Rooted in the regional ecology.',
            motivation: dbRow?.motivation || 'Territorial defense.',
            ecologicalNiche: dbRow?.ecologicalNiche || 'Ecosystem inhabitant.',
            tabletopAdaptation: adaptations.tabletop_rpg || {
              combatRole: 'Ambusher',
              encounterPressure: 'Threatens unescorted flanks.',
            },
          };
        }),
      ),
    };
  }

  res.json({
    id: derivative.id,
    artifactType: 'campaign_bundle',
    status: 'accepted',
    payload,
  });
});

// Editorial Review Dossier endpoint for external AI agents
router.get('/:id/review-dossier', async (req, res) => {
  const derivative = await db.get(`
    SELECT id, project_id as "projectId", type, title, description,
           status, content, source_canon_references as "sourceCanonReferences",
           metadata, image_style as "imageStyle", image_style_negative as "imageStyleNegative",
           created_at as "createdAt", updated_at as "updatedAt"
    FROM derivative_works
    WHERE id = ?
  `, req.params.id);

  if (!derivative) {
    return res.status(404).json({ error: 'Derivative work not found' });
  }

  const projectId = derivative.projectId;
  const story = await db.get('SELECT * FROM stories WHERE id = ?', projectId);
  const metadata = safeJson(derivative.metadata, {});
  const beats = metadata?.structure?.sections || metadata?.acts || [];

  // Gather encyclopedia canon
  const characters = await db.all('SELECT * FROM characters WHERE project_id = ?', projectId);
  const locations = await db.all('SELECT * FROM locations WHERE project_id = ?', projectId);
  const factions = await db.all('SELECT * FROM factions WHERE project_id = ?', projectId);
  const timelineEvents = await db.all('SELECT * FROM timeline_events WHERE project_id = ?', projectId);

  // Filter scoped entities relevant to this chapter
  const contentLower = ((derivative.content || '') + ' ' + (derivative.description || '')).toLowerCase();

  const relevantCharacters = characters.filter((c) => {
    const nameLower = c.name.toLowerCase();
    const parts = nameLower.split(/\s+/);
    return contentLower.includes(nameLower) || parts.some((p) => p.length > 3 && contentLower.includes(p)) || c.importance === 'principal';
  });

  const relevantLocations = locations.filter((l) => {
    return contentLower.includes(l.name.toLowerCase());
  });

  const relevantFactions = factions.filter((f) => {
    return contentLower.includes(f.name.toLowerCase());
  });

  // Assemble dossier markdown
  const markdown = [
    `# Editorial Review Dossier: ${derivative.title}`,
    ``,
    `> **Universe**: ${story?.title || 'Universe'} | **Genre/Tone**: ${story?.description || 'Literary speculative fiction'}`,
    `> **Derivative ID**: \`${derivative.id}\` | **Status**: \`${derivative.status}\` | **Word Count**: ~${derivative.content ? derivative.content.split(/\s+/).length : 0}`,
    `> **Encyclopedia Endpoint**: \`/api/stories/${projectId}/encyclopedia\``,
    ``,
    `---`,
    ``,
    `## 1. Chapter Mission & Narrative Premise`,
    `**Title**: ${derivative.title}`,
    `**Premise/Logline**: ${derivative.description || 'N/A'}`,
    ``,
    `### Scene Beats / Plot Structure`,
    beats.length > 0
      ? beats.map((b, i) => `${i + 1}. **${b.title}**: ${b.summary || ''}`).join('\n')
      : `_No explicit beats partitioned; follow narrative premise._`,
    ``,
    `---`,
    ``,
    `## 2. Current Draft Prose Under Review`,
    ``,
    `\`\`\`markdown`,
    derivative.content || '_No prose drafted yet._',
    `\`\`\``,
    ``,
    `---`,
    ``,
    `## 3. Scoped Universe Encyclopedia (Canon Lore)`,
    ``,
    `### Key Characters & Personas`,
    relevantCharacters.length > 0
      ? relevantCharacters.map((c) => {
          const traits = Array.isArray(c.traits) ? c.traits : safeJson(c.traits, []);
          return `- **${c.name}** [${c.importance?.toUpperCase() || 'SUPPORTING'} / ${c.role || 'Operative'}]\n` +
                 `  - **Motivation**: ${c.motivation || 'N/A'}\n` +
                 `  - **Background**: ${c.background || 'N/A'}\n` +
                 `  - **Traits**: ${traits.join(', ') || 'N/A'}`;
        }).join('\n\n')
      : `_Refer to full encyclopedia for all ${characters.length} characters._`,
    ``,
    `### Locations & Settings`,
    relevantLocations.length > 0
      ? relevantLocations.map((l) => `- **${l.name}**: ${l.description || 'N/A'}`).join('\n')
      : `_Active setting: Deep space outer reach._`,
    ``,
    `### Factions & Political Groups`,
    relevantFactions.length > 0
      ? relevantFactions.map((f) => `- **${f.name}**: ${f.description || f.goals || 'N/A'}`).join('\n')
      : `_Standard universe factions._`,
    ``,
    `### Historical Anchor Points & Timeline Crises`,
    timelineEvents.slice(0, 5).map((e) => `- **Yr ${e.year ?? '?'} - ${e.title}**: ${e.summary || e.description || ''}`).join('\n'),
    ``,
    `---`,
    ``,
    `## 4. Editorial Review Rubric`,
    `When reviewing and refining this prose, verify:`,
    `1. **Canon Fidelity**: Strict adherence to character names, physical cybernetics/implants, faction names, and historical events.`,
    `2. **Sensory & Emotional Depth**: High literary craft, visceral space-fantasy atmosphere, and authentic psychological weight (e.g. war flashbacks).`,
    `3. **Show vs. Tell**: Dramatize scene conflict through dialogue and physical action. Eliminate metadata bullet points or summaries.`,
    `4. **Consistency**: Seamless chapter pacing with natural scene breaks (\`⁂\`).`,
    ``,
    `---`,
    ``,
    `## 5. How to Submit Updates`,
    // Through the gateway's Contesora actions, not this server: the app sits
    // behind the access layer, so a reviewer handed a direct URL to it (as this
    // used to hand out, on a hardcoded hostname) could not reach it at all.
    `Show the author the revision first. Once they approve it, save it with the Contesora \`replaceWorkContent\` action for work \`${derivative.id}\`: it stores the text exactly as given, and keeps the text it replaces as a version that \`restoreWorkVersion\` can put back.`,
    ``,
    `Separate passages with blank lines. Change the plan of the chapter (what happens in it) with \`updateWork\`, never inside the prose.`,
  ].join('\n');

  if (req.query.format === 'raw' || req.query.format === 'text' || req.headers.accept === 'text/plain') {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    return res.send(markdown);
  }

  res.json({
    derivativeId: derivative.id,
    projectId,
    title: derivative.title,
    dossierMarkdown: markdown,
    encyclopediaUrl: `/api/stories/${projectId}/encyclopedia`,
    updateUrl: `/api/derivatives/${derivative.id}`,
  });
});

/**
 * The cast of one work, in billing order.
 *
 * Importance is a property of a character in a work, not of a character: the
 * figure who carries one story stands at the edge of another. The cast surface
 * read a single characters.importance column as though a universe had one
 * running order, so a story about Malakor could not put Malakor first.
 *
 * `importance` on the row overrides the character's own for this work only.
 * Null means "however this character is normally recorded".
 */
router.get('/:id/cast', async (req, res) => {
  const work = await db.get('SELECT id FROM derivative_works WHERE id = ?', req.params.id);
  if (!work) return res.status(404).json({ error: 'Work not found' });

  const rows = await db.all(`
    SELECT
      wc.character_id AS "characterId",
      wc.billing,
      wc.importance AS "workImportance",
      wc.source,
      wc.notes,
      c.name,
      c.role,
      c.importance AS "characterImportance"
    FROM work_characters wc
    JOIN characters c ON c.id = wc.character_id
    WHERE wc.work_id = ?
    ORDER BY wc.billing ASC, c.name ASC
  `, req.params.id);

  res.json(rows);
});

/**
 * Replace the cast of a work in one write.
 *
 * Replace rather than merge: a running order is a whole, and merging leaves a
 * character who was removed from the work still billed in it. Authored links
 * are protected from a derived write, so re-running a scan cannot overwrite a
 * decision somebody made by hand.
 */
router.put('/:id/cast', async (req, res) => {
  const work = await db.get('SELECT id FROM derivative_works WHERE id = ?', req.params.id);
  if (!work) return res.status(404).json({ error: 'Work not found' });

  const { cast, source = 'authored' } = req.body ?? {};
  if (!Array.isArray(cast)) {
    return res.status(400).json({ error: 'cast must be an array of { characterId, billing }.' });
  }
  if (!['authored', 'derived'].includes(source)) {
    return res.status(400).json({ error: `Invalid source '${source}'.` });
  }

  const seen = new Set();
  for (const entry of cast) {
    const id = entry?.characterId;
    if (!id || typeof id !== 'string') {
      return res.status(400).json({ error: 'Every cast entry needs a characterId.' });
    }
    if (seen.has(id)) {
      return res.status(400).json({ error: `Character ${id} is billed twice.` });
    }
    seen.add(id);
    if (entry.importance != null
      && !['principal', 'supporting', 'background'].includes(entry.importance)) {
      return res.status(400).json({ error: `Invalid importance '${entry.importance}'.` });
    }
    if (entry.billing != null && !Number.isInteger(entry.billing)) {
      return res.status(400).json({ error: 'billing must be a whole number.' });
    }
  }

  const existing = await db.all(
    'SELECT character_id AS "characterId" FROM work_characters WHERE work_id = ? AND source = ?',
    req.params.id, 'authored',
  );
  const authored = new Set(existing.map((r) => r.characterId));

  // A derived pass proposes; it does not overrule somebody's decision.
  const writable = source === 'derived'
    ? cast.filter((entry) => !authored.has(entry.characterId))
    : cast;

  await db.run(
    source === 'derived'
      ? 'DELETE FROM work_characters WHERE work_id = ? AND source = ?'
      : 'DELETE FROM work_characters WHERE work_id = ?',
    ...(source === 'derived' ? [req.params.id, 'derived'] : [req.params.id]),
  );

  let billing = 0;
  for (const entry of writable) {
    billing += 1;
    await db.run(`
      INSERT INTO work_characters (work_id, character_id, billing, importance, source, notes)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (work_id, character_id) DO UPDATE SET
        billing = EXCLUDED.billing,
        importance = EXCLUDED.importance,
        source = EXCLUDED.source,
        notes = EXCLUDED.notes,
        updated_at = now()
    `, req.params.id, entry.characterId,
      Number.isInteger(entry.billing) ? entry.billing : billing,
      entry.importance ?? null, source, String(entry.notes ?? ''));
  }

  const rows = await db.all(
    'SELECT character_id AS "characterId", billing, importance, source FROM work_characters WHERE work_id = ? ORDER BY billing ASC',
    req.params.id,
  );
  res.json(rows);
});

export default router;
