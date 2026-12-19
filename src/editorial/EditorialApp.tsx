import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import EditorialShell from './EditorialShell';
import NotFound from './components/NotFound';
import SurfaceBoundary from './components/SurfaceBoundary';
import LegacyRedirect, { RetiredPrefixRedirect, UniverseTabRedirect } from './LegacyRedirect';
import { RETIRED_EDITORIAL_BASE } from './paths';
import { PUBLIC_BUILD } from './account';

/** The retired prefix as a route segment: relative, like every path in this tree. */
const RETIRED = RETIRED_EDITORIAL_BASE.replace(/^\//, '');
import Dashboard from './pages/Dashboard';
import Home from './pages/Home';
import Universes from './pages/Universes';
import Library from './pages/Library';
import Search from './pages/Search';
import Compendium from './pages/Compendium';
import UniverseCreate from './pages/UniverseCreate';
import UniverseDashboard from './pages/UniverseDashboard';
import Direction from './pages/Direction';
import Encyclopedia from './pages/Encyclopedia';
import Characters from './pages/Characters';
import Geography from './pages/Geography';
import Timeline from './pages/Timeline';
import Societies from './pages/Societies';
import Bestiary from './pages/Bestiary';
import Arcs from './pages/Arcs';
import Technologies from './pages/Technologies';
import Works from './pages/Works';
import Media from './pages/Media';
import UniverseSettings from './pages/UniverseSettings';
import Reader from './pages/Reader';
import Print from './pages/Print';
import UniverseView from './pages/UniverseView';
import InspirationGallery from './pages/InspirationGallery';
import Board from './pages/Board';
import Account from './pages/Account';
import PublicReader from './pages/PublicReader';
import { lazy, Suspense } from 'react';

const Preview = import.meta.env.DEV ? lazy(() => import('./looks/Preview')) : null;
function UniverseSurface() {
  return Preview ? <Suspense fallback={null}><Preview><UniverseView /></Preview></Suspense> : <UniverseView />;
}

/**
 * Where the new view exists, it is home: the operator's own Contesora and Desk
 * have it, and the public site does not yet (server/app.js mounts its routes
 * only off the public profile), so there the old front page stays at the root.
 */
const NEW_VIEW_IS_HOME = !PUBLIC_BUILD;

/**
 * The editorial route tree, which is the whole site since cutover.
 *
 * Paths are relative to wherever this tree is mounted (see
 * src/editorial/paths.ts and docs/editorial-ux-rebuild.md section 2.2.2).
 * Everything the legacy shell and the pre-cutover /editorial prefix answered
 * to is redirected below rather than left to 404.
 */
export default function EditorialApp() {
  const location = useLocation();
  return (
    <Routes>
      {/* Before cutover. Outside the shell, so the redirect is immediate and
          no surface mounts on the way through. */}
      <Route path={`${RETIRED}/*`} element={<SurfaceBoundary key={location.pathname}><RetiredPrefixRedirect /></SurfaceBoundary>} />
      <Route path={RETIRED} element={<SurfaceBoundary key={location.pathname}><RetiredPrefixRedirect /></SurfaceBoundary>} />

      {/* Home is the new view (pages/Home.tsx): outside the shell, so the old layout never shows on the way in. */}
      {NEW_VIEW_IS_HOME && <Route index element={<SurfaceBoundary key={location.pathname}><Home /></SurfaceBoundary>} />}

      {/* A published work, for anyone, signed in or not: outside the shell,
          which is where signing in is asked for. */}
      <Route
        path="read/:slug"
        element={<SurfaceBoundary key={location.pathname}><PublicReader /></SurfaceBoundary>}
      />

      {/* The reader is full-viewport with its own minimal header, so it sits
          outside the shell rather than inside the content region. */}
      <Route
        path="universes/:id/read/:workId"
        element={<SurfaceBoundary key={location.pathname}><Reader /></SurfaceBoundary>}
      />
      {/* The same chapter, or its whole story, set out for paper. */}
      <Route
        path="universes/:id/read/:workId/print"
        element={<SurfaceBoundary key={location.pathname}><Print /></SurfaceBoundary>}
      />

      {/* Pages and panels, for the forms that are drawn rather than read in a
          line. Full-viewport for the same reason the reader is. */}
      <Route
        path="universes/:id/board/:workId"
        element={<SurfaceBoundary key={location.pathname}><Board /></SurfaceBoundary>}
      />

      {/* The universe's new view: its own frame (the universe as a tree, what is
          in view, one conversation), so it sits outside the shell. */}
      <Route
        path="universes/:id/view"
        element={<SurfaceBoundary key={location.pathname}><UniverseSurface /></SurfaceBoundary>}
      />
      <Route
        path="universes/:id/view/:kind/:itemId"
        element={<SurfaceBoundary><UniverseSurface /></SurfaceBoundary>}
      />
      {/* Inspiration: the universe's pictures as a gallery, each drifting slowly; full-window, like a picture viewer. */}
      <Route
        path="universes/:id/inspiration"
        element={<SurfaceBoundary><InspirationGallery /></SurfaceBoundary>}
      />
      <Route
        path="universes/:id/inspiration/:pictureId"
        element={<SurfaceBoundary><InspirationGallery /></SurfaceBoundary>}
      />

      <Route element={<SurfaceBoundary key={location.pathname}><EditorialShell /></SurfaceBoundary>}>
        {!NEW_VIEW_IS_HOME && <Route index element={<Dashboard />} />}
        {/* The old layout's front page, at an address of its own while the old layout is kept to look over. */}
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="universes" element={<Universes />} />
        <Route path="universes/new" element={<UniverseCreate />} />
        <Route path="library" element={<Library />} />
        <Route path="account" element={<Account />} />
        {/* Signing in happens in the shell; once in, the page has nothing to add. */}
        <Route path="signin" element={<Navigate to="/" replace />} />
        <Route path="search" element={<Search />} />
        <Route path="compendium" element={<Compendium />} />

        <Route path="universes/:id" element={<UniverseTabRedirect><UniverseDashboard /></UniverseTabRedirect>} />
        <Route path="universes/:id/direction" element={<Direction />} />
        <Route path="universes/:id/encyclopedia" element={<Encyclopedia />} />
        <Route path="universes/:id/characters" element={<Characters />} />
        <Route path="universes/:id/geography" element={<Geography />} />
        <Route path="universes/:id/timeline" element={<Timeline />} />
        <Route path="universes/:id/societies" element={<Societies />} />
        <Route path="universes/:id/bestiary" element={<Bestiary />} />
        <Route path="universes/:id/arcs" element={<Arcs />} />
        <Route path="universes/:id/technologies" element={<Technologies />} />
        <Route path="universes/:id/works" element={<Works />} />
        <Route path="universes/:id/media" element={<Media />} />
        <Route path="universes/:id/settings" element={<UniverseSettings />} />

        {/* Legacy URLs, kept working across cutover. See section 2.3. */}
        <Route path="stories" element={<LegacyRedirect target="dashboard" />} />
        <Route path="stories/:id" element={<LegacyRedirect target="universe" />} />
        <Route path="projects" element={<LegacyRedirect target="universes" />} />
        <Route path="projects/:id" element={<LegacyRedirect target="universe" />} />
        <Route path="create" element={<LegacyRedirect target="universe-new" />} />
        <Route path="create/:id" element={<LegacyRedirect target="universe" />} />
        <Route path="reader/:id" element={<LegacyRedirect target="reader" />} />
        {/* Tools was a launcher grid into the legacy tab views, which the lens
            navigation replaces; drafts are reviewed under Direction now. */}
        <Route path="tools" element={<LegacyRedirect target="dashboard" />} />
        <Route path="drafts" element={<LegacyRedirect target="dashboard" />} />
        <Route path="drafts/:id" element={<LegacyRedirect target="dashboard" />} />

        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
