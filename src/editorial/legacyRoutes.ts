import {
  dashboardPath, newUniversePath, readerPath, universePath, universeSectionPath, universesPath, viewPath,
} from './paths';
import type { UniverseSection } from './paths';

export type LegacyTarget = 'dashboard' | 'universes' | 'universe' | 'universe-new' | 'reader';

/**
 * The legacy shell addressed a universe's sections with a ?tab= query. Each one
 * maps to the lens that owns that entity kind, so an old bookmark lands on the
 * purpose-built surface rather than a generic page.
 */
const TAB_TO_SECTION: Record<string, UniverseSection> = {
  characters: 'characters',
  cast: 'characters',
  locations: 'geography',
  geography: 'geography',
  map: 'geography',
  world: 'geography',
  timeline: 'timeline',
  history: 'timeline',
  events: 'timeline',
  factions: 'societies',
  societies: 'societies',
  religions: 'societies',
  languages: 'societies',
  bestiary: 'bestiary',
  creatures: 'bestiary',
  works: 'works',
  derivatives: 'works',
  media: 'media',
  settings: 'settings',
  encyclopedia: 'encyclopedia',
};

/** Where a legacy URL goes. Pure, so the mapping is testable without a router. */
export function legacyTargetPath(
  target: LegacyTarget,
  id: string | undefined,
  tab?: string | null,
): string {
  if (target === 'universe-new') return newUniversePath();
  if (target === 'universes') return universesPath();
  if (!id) return dashboardPath();
  if (target === 'dashboard') return dashboardPath();
  if (target === 'reader') return readerPath(id, id);

  const section = TAB_TO_SECTION[(tab ?? '').toLowerCase()];
  return section ? universeSectionPath(id, section) : universePath(id);
}

/** The lens a legacy ?tab= query named, when it named one that still exists. */
export const legacyTabSection = (tab?: string | null): UniverseSection | null =>
  TAB_TO_SECTION[(tab ?? '').toLowerCase()] ?? null;

/**
 * Where an old layout page goes, on every build that has the new view: the
 * operator's instance and Desk ("I'm happy with the new interface and we can
 * remove the Old Layout", 2026-12-20). A section the view shows as a page of
 * its own opens on it; the rest open on the universe as a whole.
 */
const SECTION_IN_VIEW: Partial<Record<UniverseSection, [string, string]>> = {
  characters: ['cast', 'all'],
  timeline: ['timeline', 'all'],
  works: ['works', 'all'],
  arcs: ['works', 'all'],
};

export function newViewPath(universeId: string, section?: string | null): string {
  const inView = section ? SECTION_IN_VIEW[section as UniverseSection] : undefined;
  return inView ? viewPath(universeId, ...inView) : viewPath(universeId);
}
