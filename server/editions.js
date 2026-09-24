import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import db from './db.js';
import { env } from './env.js';
import { readPages } from './workPages.js';
import { isPlated } from './workForms.js';
import { readKept } from './mediaStore.js';
import { r2Enabled, r2Has, r2SignedUrl } from './r2.js';

/**
 * Published works.
 *
 * Publishing a story makes a frozen copy of it: its parts in reading order,
 * their words, their pages as designed, and the pictures those pages show. The
 * copy is what readers see at /read/<slug>, without signing in; drafts and
 * later edits stay private until the author publishes again, which replaces
 * the copy under the same address. Nothing else from the universe goes into
 * it. Withdrawing it answers 410 to readers.
 *
 * Kept pictures are private (server/scope.js), so a copy's pictures are served
 * from its own route, /editions/<id>/pictures/<name>, and only the ones it uses.
 */

export const EDITION_FORMAT = 'contesora.edition';
const KEPT = /\/media-files\/([0-9a-f]{16}\.(?:png|jpg|webp|gif))/g;

const slugify = (title) => String(title ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'work';

async function freeSlug(title, workId) {
  const base = slugify(title);
  for (let n = 1; n < 500; n += 1) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const taken = await db.get('SELECT work_id FROM editions WHERE slug = ?', slug);
    if (!taken || taken.work_id === workId) return slug;
  }
  return `${base}-${randomUUID().slice(0, 8)}`;
}

/** The story a work belongs to: itself, or the top of its parts. */
export async function storyOf(workId) {
  let work = await db.get('SELECT id, parent_id AS "parentId" FROM derivative_works WHERE id = ?', workId);
  for (let depth = 0; work?.parentId && depth < 20; depth += 1) {
    work = await db.get('SELECT id, parent_id AS "parentId" FROM derivative_works WHERE id = ?', work.parentId);
  }
  return work?.id ?? null;
}

/** The story's parts in reading order: its leaves, depth first; a story with none is its own only part. */
async function partsInOrder(rootId) {
  const children = async (id) => db.all(`
    SELECT id, title, type, content FROM derivative_works
    WHERE parent_id = ? ORDER BY part_number NULLS LAST, created_at
  `, id);
  const leaves = [];
  const walk = async (work) => {
    const kids = await children(work.id);
    if (!kids.length) { leaves.push(work); return; }
    for (const kid of kids) await walk(kid);
  };
  const root = await db.get('SELECT id, title, type, content FROM derivative_works WHERE id = ?', rootId);
  if (!root) return { root: null, parts: [] };
  const kids = await children(root.id);
  if (!kids.length) return { root, parts: [root] };
  for (const kid of kids) await walk(kid);
  return { root, parts: leaves };
}

/** A page as readers see it: the design and the frames, without the author's notes. */
const forReaders = (page) => ({
  id: page.id,
  pageNumber: page.pageNumber,
  design: page.design ?? null,
  afterParagraph: page.afterParagraph ?? null,
  note: '',
  panels: (page.panels ?? []).map((panel) => ({
    id: panel.id,
    panelNumber: panel.panelNumber,
    framing: panel.framing ?? '',
    description: panel.description ?? '',
    caption: panel.caption ?? '',
    dialogue: panel.dialogue ?? [],
    sfx: panel.sfx ?? [],
  })),
});

/**
 * The frozen copy of a story. Picture addresses inside it are rewritten to the
 * copy's own picture route, and the names it may serve are returned beside it.
 */
export async function snapshotStory(rootId, editionId) {
  const { root, parts } = await partsInOrder(rootId);
  if (!root) return null;
  const plated = (type) => isPlated(type) || type === 'childrens_book';
  const gathered = [];
  for (const part of parts) {
    const pages = plated(part.type) || plated(root.type) ? (await readPages(db, part.id)).map(forReaders) : [];
    gathered.push({ id: part.id, title: part.title, type: part.type, content: part.content ?? '', pages });
  }
  const ownPages = parts.some((p) => p.id === root.id) || !plated(root.type) ? [] : (await readPages(db, root.id)).map(forReaders);
  const cover = [...ownPages, ...gathered.flatMap((p) => p.pages)].find((p) => p.design?.role === 'cover') ?? null;

  const panelIds = [...gathered.flatMap((p) => p.pages), ...(cover ? [cover] : [])].flatMap((p) => p.panels.map((x) => x.id));
  const pictures = {};
  for (const panelId of new Set(panelIds)) {
    const art = await db.get(`
      SELECT url, width, height FROM media_assets
      WHERE subject_type = 'panel' AND subject_id = ?
      ORDER BY updated_at DESC LIMIT 1
    `, panelId);
    if (art?.url) pictures[panelId] = { url: art.url, width: art.width ?? null, height: art.height ?? null };
  }

  const document = {
    format: EDITION_FORMAT,
    version: 1,
    title: root.title,
    type: root.type,
    cover,
    parts: gathered,
    pictures,
  };
  // Every kept picture the copy mentions -- a frame's art, a drop cap, a
  // backdrop, a text box's picture -- is served from the copy's own route.
  const text = JSON.stringify(document);
  const names = [...new Set([...text.matchAll(KEPT)].map((m) => m[1]))];
  const rewritten = JSON.parse(text.replace(KEPT, (_whole, name) => `/editions/${editionId}/pictures/${name}`));
  return { root, snapshot: rewritten, pictures: names };
}

/** Publishes the story a work belongs to, or publishes it again. */
export async function publishStory(workId, accountId = null) {
  const rootId = await storyOf(workId);
  if (!rootId) return null;
  const existing = await db.get('SELECT id, slug FROM editions WHERE work_id = ?', rootId);
  const id = existing?.id ?? randomUUID();
  const made = await snapshotStory(rootId, id);
  const project = await db.get('SELECT project_id AS "projectId" FROM derivative_works WHERE id = ?', rootId);
  if (existing) {
    await db.run(`
      UPDATE editions SET title = ?, type = ?, snapshot = ?, pictures = ?, published_by = ?,
        published_at = now(), withdrawn_at = NULL
      WHERE id = ?
    `, made.root.title, made.root.type, JSON.stringify(made.snapshot), made.pictures, accountId, id);
  } else {
    const slug = await freeSlug(made.root.title, rootId);
    await db.run(`
      INSERT INTO editions (id, work_id, universe_id, slug, title, type, snapshot, pictures, published_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, id, rootId, project.projectId, slug, made.root.title, made.root.type, JSON.stringify(made.snapshot), made.pictures, accountId);
  }
  return editionOf(workId);
}

/** The published copy of the story a work belongs to, as its author sees it. */
export async function editionOf(workId) {
  const rootId = await storyOf(workId);
  if (!rootId) return null;
  const row = await db.get(`
    SELECT id, slug, title, published_at AS "publishedAt", first_published_at AS "firstPublishedAt",
           withdrawn_at AS "withdrawnAt", cardinality(pictures) AS pictures
    FROM editions WHERE work_id = ?
  `, rootId);
  if (!row) return { storyId: rootId, published: false };
  // Where readers find it: the public site, whichever instance published it.
  const site = (env('SITE_ORIGIN') ?? env('PUBLIC_SITE_ORIGIN') ?? 'https://contesora.com').replace(/\/+$/, '');
  return { storyId: rootId, published: !row.withdrawnAt, ...row, path: `/read/${row.slug}`, url: `${site}/read/${row.slug}` };
}

export async function withdrawStory(workId) {
  const rootId = await storyOf(workId);
  if (!rootId) return null;
  await db.run('UPDATE editions SET withdrawn_at = now() WHERE work_id = ? AND withdrawn_at IS NULL', rootId);
  return editionOf(workId);
}

/** What anyone may ask for: the list of published works, one of them, and its pictures. */
export function editionsApi() {
  const router = Router();
  router.get('/', async (_req, res) => {
    res.json(await db.all(`
      SELECT slug, title, type, published_at AS "publishedAt" FROM editions
      WHERE withdrawn_at IS NULL ORDER BY published_at DESC
    `));
  });
  router.get('/:slug', async (req, res) => {
    const row = await db.get(`
      SELECT id, slug, title, type, snapshot, published_at AS "publishedAt", withdrawn_at AS "withdrawnAt"
      FROM editions WHERE slug = ?
    `, req.params.slug);
    if (!row) return res.status(404).json({ error: 'There is no published work at this address.' });
    if (row.withdrawnAt) return res.status(410).json({ error: 'This work is no longer published.' });
    res.setHeader('Cache-Control', 'public, max-age=60');
    return res.json({ slug: row.slug, title: row.title, type: row.type, publishedAt: row.publishedAt, ...row.snapshot });
  });
  return router;
}

export function editionPictures() {
  const router = Router();
  router.get('/:id/pictures/:name', async (req, res) => {
    const { id, name } = req.params;
    const row = await db.get('SELECT withdrawn_at AS "withdrawnAt" FROM editions WHERE id = ? AND ? = ANY(pictures)', id, name);
    if (!row) return res.status(404).json({ error: 'Not found.' });
    if (row.withdrawnAt) return res.status(410).json({ error: 'This work is no longer published.' });
    // Drawn by an <img>: straight from R2, through a signed link.
    if (r2Enabled() && req.get('sec-fetch-dest') === 'image' && (await r2Has(name).catch(() => false))) {
      res.setHeader('Cache-Control', 'public, max-age=3000');
      return res.redirect(302, await r2SignedUrl(name, { seconds: 3600 }));
    }
    const kept = await readKept(name);
    if (!kept) return res.status(404).json({ error: 'Not found.' });
    res.setHeader('Content-Type', kept.contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.end(kept.bytes);
  });
  return router;
}

