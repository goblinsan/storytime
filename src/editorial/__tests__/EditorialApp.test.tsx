import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import EditorialApp from '../EditorialApp';
import { legacyTabSection, newViewPath } from '../legacyRoutes';
import {
  EDITORIAL_BASE,
  compendiumPath,
  dashboardPath,
  libraryPath,
  newUniversePath,
  readerPath,
  searchPath,
  universePath,
  universeSectionPath,
  universesPath,
  viewPath,
  withoutRetiredBase,
  type UniverseSection,
} from '../paths';

/**
 * Anchors only, not every href in the markup.
 *
 * React 19 hoists a <link rel="preload" href="..."> for an image it renders
 * during SSR, so a sweep for `href=` picks up resource hints as well as
 * navigation. The rule these tests state is about where the app can send
 * somebody, and a preloaded PNG is not a route.
 */
const linkTargets = (markup: string) =>
  [...markup.matchAll(/<a\b[^>]*?href="([^"]+)"/g)].map((m) => m[1]);

const U = 'u-void-requiem';

/**
 * Mount the tree the way src/App.tsx mounts it, so the test exercises the real prefix.
 * The old layout by default: most of this file describes its pages, which the public
 * site still shows. Where the new view exists they are gone (see 'the old layout, removed').
 */
const renderAt = (path: string, { oldLayout = true }: { oldLayout?: boolean } = {}) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={`${EDITORIAL_BASE}/*`} element={<EditorialApp oldLayout={oldLayout} />} />
      </Routes>
    </MemoryRouter>,
  );

/** The old layout's front page, at the root where the old layout is shown. */
const oldFront = dashboardPath();

/**
 * Routes are asserted by the surface each one mounts, not by whatever that
 * surface happens to render: a surface gains loading and error states the moment
 * it becomes real, and the route still has to resolve to it.
 */
const SECTIONS: Array<[UniverseSection, string]> = [
  ['direction', 'direction'],
  ['encyclopedia', 'encyclopedia'],
  ['characters', 'characters'],
  ['geography', 'geography'],
  ['timeline', 'timeline'],
  ['societies', 'societies'],
  ['bestiary', 'bestiary'],
  ['works', 'works'],
  ['media', 'media'],
  ['settings', 'universe-settings'],
];

const GLOBAL: Array<[string, string]> = [
  [oldFront, 'dashboard'],
  [universesPath(), 'universes'],
  [newUniversePath(), 'universe-create'],
  [libraryPath(), 'library'],
  [searchPath(), 'search'],
  [compendiumPath(), 'compendium'],
];

describe('the editorial route tree resolves', () => {
  it.each(GLOBAL)('%s mounts its surface', (path, surface) => {
    const markup = renderAt(path);
    expect(markup).toContain(`data-surface="${surface}"`);
    expect(markup).not.toContain('No such page');
  });

  it('the universe overview mounts its surface', () => {
    const markup = renderAt(universePath(U));
    expect(markup).toContain('data-surface="universe-dashboard"');
    expect(markup).not.toContain('No such page');
  });

  it.each(SECTIONS)('the %s section mounts its surface', (section, surface) => {
    const markup = renderAt(universeSectionPath(U, section));
    expect(markup).toContain(`data-surface="${surface}"`);
    expect(markup).not.toContain('No such page');
  });

  it('the reader mounts its surface', () => {
    const markup = renderAt(readerPath(U, 'work-1'));
    expect(markup).toContain('data-surface="reader"');
    expect(markup).not.toContain('No such page');
  });

  it('gives every route a distinct surface', () => {
    const seen = new Set<string>();
    const paths = [
      ...GLOBAL.map(([p]) => p),
      universePath(U),
      ...SECTIONS.map(([s]) => universeSectionPath(U, s)),
      readerPath(U, 'work-1'),
    ];
    for (const path of paths) {
      const surface = renderAt(path).match(/data-surface="([^"]+)"/)?.[1];
      expect(surface, path).toBeDefined();
      expect(seen.has(surface!), `${path} reuses surface ${surface}`).toBe(false);
      seen.add(surface!);
    }
    expect(seen.size).toBe(paths.length);
  });

  it('an unknown editorial path renders not-found, inside the shell', () => {
    const markup = renderAt(`${EDITORIAL_BASE}/universes/${U}/nonsense`);
    expect(markup).toContain('No such page');
    expect(markup).toContain('editorial-shell');
  });
});

describe('home', () => {
  it('is the new view where it exists, not the old layout: the root opens outside the shell', () => {
    // The operator's own Contesora and Desk (every build but the public site's): opening the app goes to the
    // new view of a universe, by way of pages/Home.tsx.
    const markup = renderAt(dashboardPath(), { oldLayout: false });
    expect(markup).toContain('Opening Contesora');
    expect(markup).not.toContain('editorial-shell__sidebar');
    expect(markup).not.toContain('data-surface="dashboard"');
  });
});

describe('the old layout, removed', () => {
  // The operator, 2026-12-20: "I'm happy with the new interface and we can remove the Old Layout".
  const OLD = [
    '/dashboard', universesPath(), libraryPath(), searchPath(), compendiumPath(),
    universePath(U), ...SECTIONS.map(([s]) => universeSectionPath(U, s)), universeSectionPath(U, 'arcs'),
    universeSectionPath(U, 'technologies'),
  ];

  it.each(OLD)('%s shows none of its pages and no shell where the new view exists', (path) => {
    const markup = renderAt(path, { oldLayout: false });
    expect(markup, path).not.toContain('data-surface=');
    expect(markup, path).not.toContain('editorial-shell');
  });

  it('keeps making a universe, the reader and the view itself', () => {
    expect(renderAt(newUniversePath(), { oldLayout: false })).toContain('data-surface="universe-create"');
    expect(renderAt(readerPath(U, 'work-1'), { oldLayout: false })).toContain('data-surface="reader"');
  });

  it('sends each section to its place in the view, and the rest to the universe as a whole', () => {
    expect(newViewPath(U, 'characters')).toBe(viewPath(U, 'cast', 'all'));
    expect(newViewPath(U, 'timeline')).toBe(viewPath(U, 'timeline', 'all'));
    expect(newViewPath(U, 'works')).toBe(viewPath(U, 'works', 'all'));
    expect(newViewPath(U, 'arcs')).toBe(viewPath(U, 'works', 'all'));
    expect(newViewPath(U, 'geography')).toBe(viewPath(U));
    expect(newViewPath(U)).toBe(viewPath(U));
  });

  it('keeps every old page where the old layout is still shown (the public site)', () => {
    expect(renderAt(universeSectionPath(U, 'characters'))).toContain('data-surface="characters"');
    expect(renderAt(oldFront)).toContain('data-surface="dashboard"');
  });
});

describe('the shell frames every surface', () => {
  it('renders the sidebar, top bar and content region around a surface', () => {
    const markup = renderAt(oldFront);
    expect(markup).toContain('editorial-app editorial-shell');
    expect(markup).toContain('editorial-shell__sidebar');
    expect(markup).toContain('editorial-topbar');
    expect(markup).toContain('editorial-shell__content');
    expect(markup).toContain('aria-label="Editorial Navigation"');
  });

  it('renders every surface inside an editorial-app root', () => {
    // tokens.css declares every --editorial-* token on .editorial-app. A surface
    // outside it falls back to raw UA styling -- which is what happened when the
    // reader was moved out of the shell to get its full-viewport layout.
    const paths = [
      ...GLOBAL.map(([p]) => p),
      universePath(U),
      ...SECTIONS.map(([s]) => universeSectionPath(U, s)),
      readerPath(U, 'work-1'),
    ];
    for (const path of paths) {
      expect(renderAt(path), path).toMatch(/class="[^"]*\beditorial-app\b/);
    }
  });

  it('applies theme variables to the shell root', () => {
    expect(renderAt(oldFront)).toContain('--theme-canvas');
  });

  it('shows the universe section of the sidebar only inside a universe', () => {
    expect(renderAt(universePath(U))).toContain('Active Universe');
    expect(renderAt(oldFront)).not.toContain('Active Universe');
  });

  it('does not treat universes/new as a universe', () => {
    // It matches the universes/:id pattern, so without a guard the shell shows
    // the navigation for a universe called "new".
    const markup = renderAt(newUniversePath());
    expect(markup).toContain('data-surface="universe-create"');
    expect(markup).not.toContain('Active Universe');
  });
});

describe('the tree is finished', () => {
  it('has no placeholder surface left', () => {
    // 1012's own acceptance: a tree with holes in it is not a finished tree.
    const paths = [
      ...GLOBAL.map(([p]) => p),
      universePath(U),
      ...SECTIONS.map(([s]) => universeSectionPath(U, s)),
      readerPath(U, 'work-1'),
    ];
    for (const path of paths) {
      expect(renderAt(path), path).not.toContain('data-placeholder="true"');
      expect(renderAt(path), path).not.toContain('Not built yet');
    }
  });

});

describe('the tree owns no literal prefix', () => {
  it('every rendered link sits under the mount point', () => {
    const markup = renderAt(universePath(U));
    const hrefs = linkTargets(markup);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      expect(href === EDITORIAL_BASE || href.startsWith(`${EDITORIAL_BASE}/`), href).toBe(true);
    }
  });

  it('owns /universes/:id now that cutover has happened', () => {
    // Before cutover this asserted the opposite: the tree had to stay off
    // /universes because the legacy CreateProject page served it.
    expect(renderAt(universePath(U))).toContain('data-surface="universe-dashboard"');
    expect(universePath(U)).toBe(`/universes/${U}`);
  });
});

/**
 * Where the site's old addresses go.
 *
 * A <Navigate> acts in an effect, which a static render never runs, so the
 * redirects themselves are proven in a browser. What is tested here is every
 * decision they make, which is all of their logic.
 */
describe('addresses from before cutover', () => {
  it('sends anything under the retired /editorial prefix to the same page without it', () => {
    expect(withoutRetiredBase('/editorial')).toBe(dashboardPath());
    expect(withoutRetiredBase('/editorial/')).toBe(dashboardPath());
    expect(withoutRetiredBase(`/editorial/universes/${U}/works`)).toBe(universeSectionPath(U, 'works'));
    expect(withoutRetiredBase(`/editorial/universes/${U}/read/w-1`)).toBe(readerPath(U, 'w-1'));
    // Only the prefix itself: a path that merely starts with the word is untouched.
    expect(withoutRetiredBase('/editorials')).toBe('/editorials');
    expect(withoutRetiredBase(universePath(U))).toBe(universePath(U));
  });

  it('maps the tab a legacy universe link named onto its lens, and ignores one that is gone', () => {
    expect(legacyTabSection('characters')).toBe('characters');
    expect(legacyTabSection('Derivatives')).toBe('works');
    expect(legacyTabSection('nonsense')).toBeNull();
    expect(legacyTabSection(null)).toBeNull();
  });

  it('renders no surface on the way through a redirect', () => {
    for (const path of ['/editorial', `/editorial/universes/${U}`, '/stories', '/projects', '/tools', '/drafts']) {
      expect(renderAt(path), path).not.toContain('data-surface=');
    }
  });
});
