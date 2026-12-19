/**
 * The one place the editorial route prefix is written down.
 *
 * The legacy app still owns `/universes/:storyId` in src/App.tsx, so the
 * editorial tree cannot take the root until legacy retirement. Every route,
 * link and redirect is built from the builders below; cutover sets
 * EDITORIAL_BASE to '' and the whole tree moves in one edit.
 *
 * See docs/editorial-ux-rebuild.md section 2.2.2. No other file under
 * src/editorial/ may contain the literal string '/editorial'.
 */

/**
 * Cutover, 12 September 2026: the editorial tree owns the root. Before cutover
 * this was '/editorial' so the rebuild could be reachable while the legacy shell
 * still served '/'. Everything is built from the builders below, so flipping
 * this constant is the whole move. (A first cutover on 6 September was reverted
 * the same day because the rebuild was not yet good enough to replace the app.)
 */
export const EDITORIAL_BASE = '';

/**
 * Where the tree lived before cutover. Months of bookmarks, shared reader
 * links and a custom GPT's saved links point under it, so the router takes
 * anything beneath it and sends it to the same place without the prefix.
 */
export const RETIRED_EDITORIAL_BASE = '/editorial';

/** The current address of a URL written under the retired prefix. */
export const withoutRetiredBase = (pathname: string): string => {
  if (pathname !== RETIRED_EDITORIAL_BASE && !pathname.startsWith(`${RETIRED_EDITORIAL_BASE}/`)) return pathname;
  const rest = pathname.slice(RETIRED_EDITORIAL_BASE.length);
  // Both builders are declared below; this only runs once the module has loaded.
  return rest && rest !== '/' ? join(EDITORIAL_BASE, rest) : dashboardPath();
};

export type UniverseSection =
  | 'direction'
  | 'encyclopedia'
  | 'characters'
  | 'geography'
  | 'timeline'
  | 'societies'
  | 'bestiary'
  | 'arcs'
  | 'technologies'
  | 'works'
  | 'media'
  | 'view'
  | 'settings';

const join = (...segments: string[]): string => {
  const path = segments.filter(Boolean).join('/');
  return path.startsWith('/') ? path : `/${path}`;
};

/**
 * Route pattern for anything scoped to one universe, for useMatch. Built here
 * rather than in a component so the prefix still lives in exactly one file, and
 * unencoded because ':id' is a pattern segment, not a value.
 */
export const UNIVERSE_ROUTE_PATTERN = join(EDITORIAL_BASE, 'universes', ':id');

/**
 * Segments that sit where a universe id would but are not one. `universes/new`
 * matches the `universes/:id` pattern, which otherwise makes the shell believe
 * it is inside a universe called "new" and render its navigation.
 */
const RESERVED_UNIVERSE_SEGMENTS = new Set(['new']);

export const isUniverseId = (value: string | undefined | null): value is string =>
  Boolean(value) && !RESERVED_UNIVERSE_SEGMENTS.has(String(value));

export const dashboardPath = (): string => EDITORIAL_BASE || '/';

/**
 * The front page of the old layout. Where the new view is home (EditorialApp),
 * the root goes there, so the old front page keeps an address of its own for
 * as long as the old layout is kept to look over.
 */
export const oldLayoutPath = (): string => join(EDITORIAL_BASE, 'dashboard');

export const universesPath = (): string => join(EDITORIAL_BASE, 'universes');

/** The signed-in person's account, on the public site. */
export const accountPath = (): string => join(EDITORIAL_BASE, 'account');

export const libraryPath = (): string => join(EDITORIAL_BASE, 'library');

export const searchPath = (): string => join(EDITORIAL_BASE, 'search');

export const compendiumPath = (): string => join(EDITORIAL_BASE, 'compendium');

export const newUniversePath = (): string => join(EDITORIAL_BASE, 'universes', 'new');

export const universePath = (universeId: string): string =>
  join(EDITORIAL_BASE, 'universes', encodeURIComponent(universeId));

export const universeSectionPath = (universeId: string, section: UniverseSection): string =>
  join(universePath(universeId), section);

/** The universe's new view, with something in view or nothing (docs/story-shaping-plan.md). */
export const viewPath = (universeId: string, kind?: string, itemId?: string): string =>
  kind && itemId
    ? join(universePath(universeId), 'view', encodeURIComponent(kind), encodeURIComponent(itemId))
    : join(universePath(universeId), 'view');

/** The universe's pictures as a gallery, at one of them when it is named. */
export const inspirationPath = (universeId: string, pictureId?: string): string =>
  pictureId ? join(universePath(universeId), 'inspiration', encodeURIComponent(pictureId)) : join(universePath(universeId), 'inspiration');

export const readerPath = (universeId: string, workId: string): string =>
  join(universePath(universeId), 'read', encodeURIComponent(workId));

/** Where a chapter, or the story it is part of, is set out for paper. */
export const printPath = (universeId: string, workId: string, query = ''): string =>
  `${join(readerPath(universeId, workId), 'print')}${query ? `?${query}` : ''}`;

/** Where a chapter is read as pages and panels rather than as prose. */
export const boardPath = (universeId: string, workId: string): string =>
  join(universePath(universeId), 'board', encodeURIComponent(workId));
