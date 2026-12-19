import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faBookOpen, faChevronDown, faChevronLeft, faChevronRight, faGear, faHourglassHalf, faImage, faLocationDot,
  faMagnifyingGlass, faMap, faPaw, faPeopleGroup, faUser, type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import type { TreeNode, UniverseTree as Tree } from '../api';
import { viewPath } from '../paths';

/**
 * The left navigation of the universe's new view (docs/story-shaping-plan.md):
 * the universe as a tree. Stories first, each with its chapters and tellings,
 * then every part of the universe with its count; places and events nested
 * inside their parents; groups open in place. Choosing anything puts it in view.
 * It folds to a rail of icons: the same icons that mark each part in the open
 * tree, named on hover and on keyboard focus, still marking where the thing in
 * view lives. An icon opens the tree at its part, with the keyboard there. The
 * one button that folds and opens it stays in the same place in both.
 */

const RAIL = 'contesora.view.nav';
const readRail = () => { try { return window.localStorage.getItem(RAIL) === 'icons'; } catch { return false; } };
const ICONS: Record<string, IconDefinition> = {
  character: faUser, place: faLocationDot, map: faMap, event: faHourglassHalf, society: faPeopleGroup,
  creature: faPaw, technology: faGear, picture: faImage,
};

const openKey = (universeId: string) => `contesora.view.open.${universeId}`;
const readOpen = (universeId: string): string[] => {
  try { const v = JSON.parse(window.localStorage.getItem(openKey(universeId)) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};

const containsId = (nodes: TreeNode[], id: string): boolean => nodes.some((n) => n.id === id || (n.children ? containsId(n.children, id) : false));
const matches = (node: TreeNode, q: string): boolean => node.name.toLowerCase().includes(q) || (node.children ?? []).some((c) => matches(c, q));

interface Props { tree: Tree; universeId: string; current: { kind: string; id: string } | null }

/** One icon on the rail, with its name shown on hover and on keyboard focus. */
function RailButton({ icon, label, onClick, here = false, disabled = false }: {
  icon: IconDefinition; label: string; onClick: () => void; here?: boolean; disabled?: boolean;
}) {
  return (
    <button type="button" className="editorial-button editorial-button--icon uv-rail__button" aria-label={label}
      aria-current={here ? 'location' : undefined} disabled={disabled} onClick={onClick}>
      <FontAwesomeIcon icon={icon} aria-hidden="true" />
      <span className="uv-rail__label" aria-hidden="true">{label}</span>
    </button>
  );
}

export default function UniverseTree({ tree, universeId, current }: Props) {
  const [open, setOpenState] = useState<string[]>(() => readOpen(universeId));
  const [find, setFind] = useState('');
  const [rail, setRailState] = useState(readRail);
  const goTo = useRef<string | null>(null);
  const findBox = useRef<HTMLInputElement>(null);
  const q = find.trim().toLowerCase();
  const setRail = (icons: boolean) => {
    setRailState(icons);
    try { window.localStorage.setItem(RAIL, icons ? 'icons' : 'full'); } catch { /* not kept */ }
  };

  // The group or story holding what is in view is open, so the author can see where they are.
  const shown = useMemo(() => {
    const extra: string[] = [];
    if (current) {
      for (const s of tree.stories) {
        if (s.id === current.id || s.chapters.some((c) => c.id === current.id) || s.tellings.some((t) => t.id === current.id)) extra.push(`story:${s.id}`);
      }
      for (const g of tree.groups) if (containsId(g.items, current.id)) extra.push(`group:${g.kind}`);
      const walk = (nodes: TreeNode[], kind: string): boolean => nodes.some((n) => {
        // What is in view shows what is inside it, as a story shows its chapters: the name is enough, no arrow to find.
        if (n.id === current.id) { if (n.children?.length) extra.push(`node:${n.id}`); return true; }
        if (n.children && walk(n.children, kind)) { extra.push(`node:${n.id}`); return true; }
        return false;
      });
      for (const g of tree.groups) walk(g.items, g.kind);
    }
    return new Set([...open, ...extra]);
  }, [open, current, tree]);

  const toggle = (k: string) => {
    const next = shown.has(k) ? open.filter((x) => x !== k) : [...open, k];
    setOpenState(next);
    try { window.localStorage.setItem(openKey(universeId), JSON.stringify(next)); } catch { /* not kept */ }
  };
  const isOpen = (k: string) => Boolean(q) || shown.has(k);
  const here = (kind: string, id: string) => current?.kind === kind && current.id === id;

  // Where what is in view lives, so the rail can show it too.
  const holding = !current ? null
    : tree.stories.some((s) => s.id === current.id || s.chapters.some((c) => c.id === current.id) || s.tellings.some((t) => t.id === current.id)) ? 'stories'
      : tree.groups.find((g) => containsId(g.items, current.id))?.kind ?? null;

  // An icon on the rail opens the tree at its part.
  const expandTo = (target: string) => {
    if (target !== 'find' && target !== 'stories' && !shown.has(`group:${target}`)) toggle(`group:${target}`);
    goTo.current = target;
    setRail(false);
  };
  useEffect(() => {
    const target = goTo.current;
    if (rail || !target) return;
    goTo.current = null;
    if (target === 'find') { findBox.current?.focus(); return; }
    const part = document.getElementById(`uv-part-${target}`);
    part?.scrollIntoView({ block: 'start' });
    part?.querySelector<HTMLElement>(target === 'stories' ? 'a' : '.uv-grouprow')?.focus();
  }, [rail]);

  const node = (n: TreeNode, kind: string, depth: number) => {
    if (q && !matches(n, q)) return null;
    const k = `node:${n.id}`;
    return (
      <li key={n.id}>
        <div className="uv-row" style={{ paddingLeft: `calc(${depth} * var(--editorial-space-4))` }}>
          {n.children?.length ? (
            <button type="button" className="editorial-button editorial-button--icon uv-fold" aria-expanded={isOpen(k)} aria-label={`${isOpen(k) ? 'Close' : 'Open'} ${n.name}`} onClick={() => toggle(k)}>
              <FontAwesomeIcon icon={isOpen(k) ? faChevronDown : faChevronRight} />
            </button>
          ) : <span className="uv-fold-space" />}
          <Link className="uv-node" to={viewPath(universeId, kind, n.id)} aria-current={here(kind, n.id) ? 'page' : undefined} title={n.detail ?? undefined}>{n.name}</Link>
        </div>
        {n.children?.length && isOpen(k) ? <ul className="uv-list">{n.children.map((c) => node(c, kind, depth + 1))}</ul> : null}
      </li>
    );
  };

  return (
    <nav className={rail ? 'uv-nav uv-nav--rail' : 'uv-nav'} aria-label={tree.universe.title}>
      <div className="uv-nav__top">
        {/* The same button folds and opens the tree, in the same place, so the keyboard stays on it. */}
        <button type="button" className={rail ? 'editorial-button editorial-button--icon uv-nav__toggle uv-rail__button' : 'editorial-button editorial-button--icon uv-nav__toggle'}
          aria-label={rail ? 'Show names' : 'Fold to icons'} aria-expanded={!rail} onClick={() => setRail(!rail)}>
          <FontAwesomeIcon icon={rail ? faChevronRight : faChevronLeft} aria-hidden="true" />
          {rail && <span className="uv-rail__label" aria-hidden="true">Show names</span>}
        </button>
        {rail
          ? <RailButton icon={faMagnifyingGlass} label="Find in this universe" onClick={() => expandTo('find')} />
          : <input ref={findBox} className="uv-find" type="search" placeholder="Find in this universe" aria-label="Find in this universe" value={find} onChange={(e) => setFind(e.target.value)} />}
      </div>
      {rail ? (
        <>
          <div className="uv-rail__run">
            <RailButton icon={faBookOpen} label={`Stories · ${tree.stories.length}`} here={holding === 'stories'} onClick={() => expandTo('stories')} />
          </div>
          <div className="uv-rail__run">
            {tree.groups.map((g) => (
              <RailButton key={g.kind} icon={ICONS[g.kind] ?? faBookOpen} label={`${g.label} · ${g.count}`} here={holding === g.kind} disabled={!g.count} onClick={() => expandTo(g.kind)} />
            ))}
          </div>
        </>
      ) : (
        <>
          <div id="uv-part-stories">
            <div className="uv-heading"><FontAwesomeIcon className="uv-heading__icon" icon={faBookOpen} aria-hidden="true" />Stories</div>
            <ul className="uv-list">
              {tree.stories.filter((s) => !q || s.title.toLowerCase().includes(q) || s.chapters.some((c) => c.title.toLowerCase().includes(q))).map((s) => {
                const k = `story:${s.id}`;
                return (
                  <li key={s.id}>
                    <div className="uv-row">
                      {s.chapters.length || s.tellings.length ? (
                        <button type="button" className="editorial-button editorial-button--icon uv-fold" aria-expanded={isOpen(k)} aria-label={`${isOpen(k) ? 'Close' : 'Open'} ${s.title}`} onClick={() => toggle(k)}>
                          <FontAwesomeIcon icon={isOpen(k) ? faChevronDown : faChevronRight} />
                        </button>
                      ) : <span className="uv-fold-space" />}
                      <Link className="uv-node uv-node--story" to={viewPath(universeId, 'story', s.id)} aria-current={here('story', s.id) ? 'page' : undefined}>{s.title}</Link>
                    </div>
                    {isOpen(k) && (
                      <ul className="uv-list">
                        {s.chapters.map((c) => (
                          <li key={c.id}><div className="uv-row uv-row--in"><span className="uv-fold-space" />
                            <Link className="uv-node" to={viewPath(universeId, 'chapter', c.id)} aria-current={here('chapter', c.id) ? 'page' : undefined}>{c.title}</Link></div></li>
                        ))}
                        {s.tellings.map((t) => (
                          <li key={t.id}><div className="uv-row uv-row--in"><span className="uv-fold-space" />
                            <Link className="uv-node uv-node--telling" to={viewPath(universeId, 'story', t.id)} aria-current={here('story', t.id) ? 'page' : undefined}>{t.title}</Link></div></li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="uv-heading">The universe</div>
          <ul className="uv-list">
            {tree.groups.map((g) => {
              const k = `group:${g.kind}`;
              const items = q ? g.items.filter((n) => matches(n, q)) : g.items;
              if (q && !items.length) return null;
              return (
                <li key={g.kind} id={`uv-part-${g.kind}`}>
                  {/* The whole row is the button ("not some easily missible target arrow"): its name and its count open and close it. */}
                  <button type="button" className="editorial-button editorial-button--row uv-grouprow" aria-expanded={isOpen(k)} onClick={() => toggle(k)} disabled={!g.count}>
                    <FontAwesomeIcon className="uv-grouprow__fold" icon={isOpen(k) ? faChevronDown : faChevronRight} aria-hidden="true" />
                    <span className="uv-group"><FontAwesomeIcon className="uv-group__icon" icon={ICONS[g.kind] ?? faBookOpen} aria-hidden="true" />{g.label}</span>
                    <span className="uv-count">{g.count}</span>
                  </button>
                  {isOpen(k) && <ul className="uv-list">{items.map((n) => node(n, g.kind, 1))}</ul>}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </nav>
  );
}
