import express from 'express';
import cors from 'cors';
import path from 'path';
import { referenceRouter } from './reference.js';
import { mediaFilesRouter } from './mediaStore.js';
import { fileURLToPath } from 'url';
import storiesRouter from './routes/stories.js';
import charactersRouter from './routes/characters.js';
import arcsRouter from './routes/arcs.js';
import recordsRouter from './routes/records.js';
import collaborateRouter from './routes/collaborate.js';
import bestiaryRouter from './routes/bestiary.js';
import importRouter, { readImported } from './routes/import.js';
import locationsRouter from './routes/locations.js';
import terrainRouter from './routes/terrain.js';
import pathsRouter from './routes/paths.js';
import generatedDraftsRouter from './routes/generatedDrafts.js';
import derivativesRouter from './routes/derivatives.js';
import relationshipsRouter from './routes/relationships.js';
import factionsRouter from './routes/factions.js';
import timelineEventsRouter from './routes/timelineEvents.js';
import technologiesRouter from './routes/technologies.js';
import mysterySignalsRouter from './routes/mysterySignals.js';
import composerRouter from './routes/composer.js';
import editorialWorkspaceRouter from './routes/editorialWorkspace.js';
import readerReviewRouter from './routes/readerReview.js';
import imageSourcesRouter from './routes/imageSources.js';
import mediaRouter from './routes/media.js';
import mapsRouter from './routes/maps.js';
import eventsRouter from './routes/events.js';
import societiesRouter from './routes/societies.js';
import universeViewRouter from './routes/universeView.js';
import { currentProfile } from './profile.js';
import { accessIdentity } from './access.js';
import { authMode, siteAuthConfig, siteAuthRouter, siteIdentity } from './siteAuth.js';
import { membersOnlyPictures, scopeToUniverse } from './scope.js';
import accountRouter, { requireConsent } from './routes/account.js';
import { landingHtml, legalRouter } from './legal.js';
import { editionPictures, editionsApi } from './editions.js';
import { accountRunnersRouter, runnerRouter } from './runner.js';
import { conversationPendingRouter } from './conversationRelay.js';
import { deskDownloadRouter } from './deskRelease.js';
import { deskGuard } from './deskGuard.js';
import { deskStatusRouter } from './deskStatus.js';
import { deskLookupRouter } from './deskLookup.js';
import db from './db.js';
import { env } from './env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * The routers only the operator's own instance mounts. Each reaches into the
 * machine the server runs on or into the operator's tools: the import scanner
 * reads a directory on disk, the composer runs exploration cycles and dashboard
 * calls, image sources fetch arbitrary URLs. None of that is another person's
 * to have on a shared site, so the public profile leaves the whole router out
 * rather than answering 403 route by route.
 */
const OPERATOR_ONLY = new Set(['import', 'composer', 'image-sources']);

/**
 * Builds the app for a profile (see server/profile.js). The default export is
 * the app for the profile this process was started with; tests build the
 * other one to compare.
 */
/**
 * `access` (public profile only) is the identity check's options, so a test can
 * hand it a verifier with its own keys; see server/access.js. `desk` (desk
 * profile only) is { token }, the launch token; see server/deskGuard.js.
 */
export function createApp({ profile = currentProfile(), access, auth, desk } = {}) {
  const app = express();
  app.locals.profile = profile;
  const isPublic = profile === 'public';
  const isDesk = profile === 'desk';
  // The /storytime alias exists for the operator's deployment behind its proxy;
  // the public site and Desk serve from the root only.
  const bases = profile === 'operator' ? ['', '/storytime'] : [''];
  // How the public site knows who is asking: Cloudflare Access in front of it
  // (the default), or its own sign-in (CONTESORA_AUTH=site). See server/siteAuth.js.
  const signIn = auth?.mode ?? authMode();
  const siteConfig = isPublic ? siteAuthConfig(auth ?? {}) : null;
  app.locals.signIn = isPublic ? signIn : null;
  // The scanner stays operator-only, but pictures it brought in are shown
  // from its read route, so the public site keeps that one.
  const importedFiles = express.Router();
  importedFiles.get('/:id', readImported);
  const mount = (prefix, name, router) => {
    if (isPublic && name === 'import') router = importedFiles;
    else if (isPublic && OPERATOR_ONLY.has(name)) return;
    // On the public site, every request is checked against the universes it
    // names before the router sees it (server/scope.js).
    if (isPublic) app.use(`${prefix}/${name}`, scopeToUniverse(name, router), router);
    else app.use(`${prefix}/${name}`, router);
  };

  // Desk's server answers Desk alone, before anything else (server/deskGuard.js).
  if (isDesk) app.use(deskGuard(desk ?? {}));
  // The public site and Desk are only ever called by their own pages, so they
  // answer no other origin; the operator's instance keeps its open CORS for local tools.
  if (profile === 'operator') app.use(cors());
  app.use(express.json({ limit: '50mb' }));
  // On the public site every request says who is asking, or is refused.
  if (isPublic) app.use(signIn === 'site' ? siteIdentity(siteConfig) : accessIdentity(access));
  // ...and has read the privacy notice, before any of their data is touched.
  if (isPublic) app.use(requireConsent);

  function mountApi(prefix) {
    mount(prefix, 'stories', storiesRouter);
    mount(prefix, 'projects', storiesRouter);
    mount(prefix, 'characters', charactersRouter);
    mount(prefix, 'arcs', arcsRouter);
    mount(prefix, 'records', recordsRouter);
    mount(prefix, 'collaborate', collaborateRouter);
    mount(prefix, 'bestiary', bestiaryRouter);
    mount(prefix, 'locations', locationsRouter);
    mount(prefix, 'factions', factionsRouter);
    mount(prefix, 'timeline-events', timelineEventsRouter);
    mount(prefix, 'technologies', technologiesRouter);
    mount(prefix, 'mystery-signals', mysterySignalsRouter);
    mount(prefix, 'terrain', terrainRouter);
    mount(prefix, 'paths', pathsRouter);
    mount(prefix, 'import', importRouter);
    mount(prefix, 'generated-drafts', generatedDraftsRouter);
    mount(prefix, 'derivatives', derivativesRouter);
    mount(prefix, 'relationships', relationshipsRouter);
    mount(prefix, 'composer', composerRouter);
    mount(prefix, 'editorial', editorialWorkspaceRouter);
    mount(prefix, 'reader-review', readerReviewRouter);
    mount(prefix, 'image-sources', imageSourcesRouter);
    mount(prefix, 'media', mediaRouter);
    mount(prefix, 'maps', mapsRouter);
    mount(prefix, 'events', eventsRouter);
    mount(prefix, 'societies', societiesRouter);
    // The universe's new view: the tree, what is in view, and the one conversation
    // (docs/story-shaping-plan.md, step 1).
    if (!isPublic) mount(prefix, 'universe-view', universeViewRouter);
    // The signed-in person's own account and privacy notice (public site only).
    // Published works, readable by anyone (server/editions.js).
    app.use(`${prefix}/editions`, editionsApi());
    // The agent runner (docs/agent-runner.md): its own token, its own routes;
    // and, signed in, the author's list of paired runners.
    if (isPublic) app.use(`${prefix}/runner`, runnerRouter());
    // Desk's own status: its agent, and requests waiting for one (desk profile only).
    if (isDesk) app.use(`${prefix}/desk`, deskStatusRouter());
    // Reading the universe, for the author's agent (server/mcpUniverse.js).
    if (isDesk) app.use(`${prefix}/desk/lookup`, deskLookupRouter());
    // Contesora Desk, for a signed-in author to download.
    if (isPublic) app.use(`${prefix}/downloads`, deskDownloadRouter());
    // A Collaborate answer from the asker's runner, collected by the page that asked.
    if (isPublic) app.use(`${prefix}/collaborate/pending`, conversationPendingRouter());
    if (isPublic) app.use(`${prefix}/account/runners`, accountRunnersRouter());
    if (isPublic) app.use(`${prefix}/account`, accountRouter);
    // Signing in, out and the ways to do it. Under Access these answer that
    // nothing is set up, since Access does the signing in.
    if (isPublic) app.use(`${prefix}/auth`, siteAuthRouter(signIn === 'site' ? siteConfig : { ...siteConfig, google: null, email: null }));
    app.get(`${prefix}/health`, (_req, res) => {
      res.json({ status: 'ok', profile, timestamp: new Date().toISOString() });
    });
  }

  // API routes. The /storytime prefix supports the built public-preview bundle
  // when the app is opened directly through its private container port. The
  // public site is served at the root of its own hostname and has no alias.
  for (const base of bases) mountApi(`${base}/api`);

  // Reference art. See server/reference.js: in deployment this streams from a
  // read-only file service on the storage node, so no project image is ever
  // written to the disk of the machine hosting the app.
  // Reference art is the operator's own files on the storage node; nothing
  // another person owns points at it, so the public site does not serve it.
  // In Desk it is served only when the author has pointed it somewhere.
  const referenceSet = Boolean(env('REFERENCE_ORIGIN') || env('REFERENCE_DIR'));
  if (profile === 'operator' || (isDesk && referenceSet)) for (const base of bases) app.use(`${base}/reference`, referenceRouter());

  // Pictures that were kept. Written by POST /api/media when a preview is
  // accepted, and read back from the storage volume -- never from this machine's
  // own disk. See server/mediaStore.js.
  // On the public site a picture is served only to members of a universe
  // that catalogues it (server/scope.js), and never to a shared cache.
  if (isPublic) app.use('/media-files', membersOnlyPictures, mediaFilesRouter({ privateCache: true, direct: true }));
  else for (const base of bases) app.use(`${base}/media-files`, mediaFilesRouter());

  // The privacy policy and terms, readable without signing in.
  if (isPublic) app.use(legalRouter());
  // With the site's own sign-in, the front page is public: somebody not
  // signed in reads what Contesora is and finds the way in (/signin); a
  // signed-in person gets the app.
  if (isPublic && signIn === 'site') {
    app.get('/', async (req, res, next) => {
      if (req.account) return next();
      const published = await db.all(`
        SELECT slug, title FROM editions WHERE withdrawn_at IS NULL ORDER BY published_at DESC LIMIT 24
      `).catch(() => []);
      return res.type('html').send(landingHtml(published));
    });
  }
  // A published work's pictures, and only those (server/editions.js).
  for (const base of bases) app.use(`${base}/editions`, editionPictures());

  const distDir = path.join(__dirname, '..', 'dist');
  app.use(express.static(distDir));
  if (profile === 'operator') {
    // The built client is served under its own base too, so the server can
    // render the print view from itself (server/pdf.js) the way the public
    // proxy presents it, with the prefix the bundle's asset paths carry.
    app.use('/storytime', express.static(distDir));
  }
  const served = profile !== 'operator'
    ? /^(?!\/(api|reference|media-files)).*/
    : /^(?!\/(api|reference|media-files|storytime\/(api|reference|media-files))).*/;
  app.get(served, (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });

  return app;
}

const app = createApp();

export default app;
