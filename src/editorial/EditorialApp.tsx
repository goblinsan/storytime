import type { ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import EditorialShell from './EditorialShell';
import NotFound from './components/NotFound';
import SurfaceBoundary from './components/SurfaceBoundary';
import LegacyRedirect, { RetiredPrefixRedirect, ToNewView, UniverseTabRedirect } from './LegacyRedirect';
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

/**
 * The old layout's pages under a universe, each at its section's address. The
 * one at the universe's own address (the overview) is listed separately,
 * because a legacy ?tab= link lands there.
 */
const OLD_SECTIONS = [
  ['direction', Direction], ['encyclopedia', Encyclopedia], ['characters', Characters],
  ['geography', Geography], ['timeline', Timeline], ['societies', Societies], ['bestiary', Bestiary],
  ['arcs', Arcs], ['technologies', Technologies], ['works', Works], ['media', Media], ['settings', UniverseSettings],
] as const;

/** The old layout's pages that are about no one universe. */
const OLD_GLOBAL = [
  ['universes', Universes], ['library', Library], ['search', Search], ['compendium', Compendium],
] as const;

/**
 * The editorial route tree, which is the whole site since cutover.
 *
 * Paths are relative to wherever this tree is mounted (see
 * src/editorial/paths.ts and docs/editorial-ux-rebuild.md section 2.2.2).
 * Everything the legacy shell and the pre-cutover /editorial prefix answered
 * to is redirected below rather than left to 404.
 */
export default function EditorialApp({ oldLayout = PUBLIC_BUILD }: {
  /**
   * Whether the old layout's pages are shown. The operator removed them on
   * 2026-12-20 where the new view exists (the operator's own Contesora and
   * Desk): there every one of their addresses goes to its place in the view.
   * The public site keeps them until the new view is served there too
   * (server/app.js mounts its routes only off the public profile).
   */
  oldLayout?: boolean;
}) {
  const location = useLocation();
  const away = (element: ReactNode) => <SurfaceBoundary key={location.pathname}>{element}</SurfaceBoundary>;
  return (
    <Routes>
      {/* Before cutover. Outside the shell, so the redirect is immediate and
          no surface mounts on the way through. */}
      <Route path={`${RETIRED}/*`} element={<SurfaceBoundary key={location.pathname}><RetiredPrefixRedirect /></SurfaceBoundary>} />
      <Route path={RETIRED} element={<SurfaceBoundary key={location.pathname}><RetiredPrefixRedirect /></SurfaceBoundary>} />

      {/* Home is the new view (pages/Home.tsx): outside the shell, so the old layout never shows on the way in. */}
      {!oldLayout && <Route index element={away(<Home />)} />}
      {/* The old layout's addresses, where it is removed: each to its place in the new view, outside the shell. */}
      {!oldLayout && (
        <>
          <Route path="dashboard" element={away(<ToNewView />)} />
          {OLD_GLOBAL.map(([path]) => <Route key={path} path={path} element={away(<ToNewView />)} />)}
          <Route path="universes/:id" element={away(<ToNewView />)} />
          {OLD_SECTIONS.map(([section]) => (
            <Route key={section} path={`universes/:id/${section}`} element={away(<ToNewView section={section} />)} />
          ))}
        </>
      )}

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
        element={<SurfaceBoundary key={location.pathname}><UniverseView /></SurfaceBoundary>}
      />
      <Route
        path="universes/:id/view/:kind/:itemId"
        element={<SurfaceBoundary><UniverseView /></SurfaceBoundary>}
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
        {oldLayout && (
          <>
            <Route index element={<Dashboard />} />
            <Route path="dashboard" element={<Navigate to="/" replace />} />
            {OLD_GLOBAL.map(([path, Page]) => <Route key={path} path={path} element={<Page />} />)}
            <Route path="universes/:id" element={<UniverseTabRedirect><UniverseDashboard /></UniverseTabRedirect>} />
            {OLD_SECTIONS.map(([section, Page]) => <Route key={section} path={`universes/:id/${section}`} element={<Page />} />)}
          </>
        )}
        <Route path="universes/new" element={<UniverseCreate />} />
        <Route path="account" element={<Account />} />
        {/* Signing in happens in the shell; once in, the page has nothing to add. */}
        <Route path="signin" element={<Navigate to="/" replace />} />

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
