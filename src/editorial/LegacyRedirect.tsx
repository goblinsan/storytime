import type { ReactNode } from 'react';
import { Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { legacyTabSection, legacyTargetPath, newViewPath, type LegacyTarget } from './legacyRoutes';
import { dashboardPath, universeSectionPath, withoutRetiredBase } from './paths';

/** Legacy URLs, mapped into the rebuilt information architecture. See section 2.3. */
export default function LegacyRedirect({ target }: { target: LegacyTarget }) {
  const params = useParams();
  const [search] = useSearchParams();
  const id = params.id ?? params.storyId ?? '';
  return <Navigate to={legacyTargetPath(target, id, search.get('tab'))} replace />;
}

/**
 * A URL from before cutover, under the retired /editorial prefix: the same
 * page, at its address now, with its query and anchor kept -- a shared link to
 * paragraph 14 of a chapter still opens on paragraph 14.
 */
export function RetiredPrefixRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`${withoutRetiredBase(pathname)}${search}${hash}`} replace />;
}

/**
 * The legacy shell served /universes/:storyId itself and chose the section with
 * ?tab=. The editorial tree owns that path now, so an old link carrying a tab
 * lands on the lens it named instead of the overview.
 */
export function UniverseTabRedirect({ children }: { children: ReactNode }) {
  const { id = '' } = useParams();
  const [search] = useSearchParams();
  const section = legacyTabSection(search.get('tab'));
  return section && id ? <Navigate to={universeSectionPath(id, section)} replace /> : <>{children}</>;
}

/**
 * An old layout page, where the new view replaces it: the universe's place in
 * the view, or home for the pages that were about no one universe.
 */
export function ToNewView({ section }: { section?: string }) {
  const { id = '' } = useParams();
  const [search] = useSearchParams();
  const tab = section ? null : legacyTabSection(search.get('tab'));
  return <Navigate to={id ? newViewPath(id, section ?? tab) : dashboardPath()} replace />;
}
