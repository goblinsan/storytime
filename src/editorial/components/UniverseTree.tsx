import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronDown, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import type { TreeNode, UniverseTree as Tree } from '../api';
import { viewPath } from '../paths';

/**
 * The left navigation of the universe's new view (docs/story-shaping-plan.md):
 * the universe as a tree. Stories first, each with its chapters and tellings,
 * then every part of the universe with its count; places and events nested
 * inside their parents; groups open in place. Choosing anything puts it in view.
 */

const openKey = (universeId: string) => `contesora.view.open.${universeId}`;
const readOpen = (universeId: string): string[] => {
  try { const v = JSON.parse(window.localStorage.getItem(openKey(universeId)) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};

const containsId = (nodes: TreeNode[], id: string): boolean => nodes.some((n) => n.id === id || (n.children ? containsId(n.children, id) : false));
const matches = (node: TreeNode, q: string): boolean => node.name.toLowerCase().includes(q) || (node.children ?? []).some((c) => matches(c, q));

interface Props { tree: Tree; universeId: string; current: { kind: string; id: string } | null }

export default function UniverseTree({ tree, universeId, current }: Props) {
  const [open, setOpenState] = useState<string[]>(() => readOpen(universeId));
  const [find, setFind] = useState('');
  const q = find.trim().toLowerCase();

  // The group or story holding what is in view is open, so the author can see where they are.
  const shown = useMemo(() => {
    const extra: string[] = [];
    if (current) {
      for (const s of tree.stories) {
        if (s.id === current.id || s.chapters.some((c) => c.id === current.id) || s.tellings.some((t) => t.id === current.id)) extra.push(`story:${s.id}`);
      }
      for (const g of tree.groups) if (containsId(g.items, current.id)) extra.push(`group:${g.kind}`);
      const walk = (nodes: TreeNode[], kind: string): boolean => nodes.some((n) => {
        if (n.id === current.id) return true;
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
    <nav className="uv-nav" aria-label={tree.universe.title}>
      <input className="uv-find" type="search" placeholder="Find in this universe" aria-label="Find in this universe" value={find} onChange={(e) => setFind(e.target.value)} />
      <div className="uv-heading">Stories</div>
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
      <div className="uv-heading">The universe</div>
      <ul className="uv-list">
        {tree.groups.map((g) => {
          const k = `group:${g.kind}`;
          const items = q ? g.items.filter((n) => matches(n, q)) : g.items;
          if (q && !items.length) return null;
          return (
            <li key={g.kind}>
              <div className="uv-row">
                <button type="button" className="editorial-button editorial-button--icon uv-fold" aria-expanded={isOpen(k)} aria-label={`${isOpen(k) ? 'Close' : 'Open'} ${g.label}`} onClick={() => toggle(k)} disabled={!g.count}>
                  <FontAwesomeIcon icon={isOpen(k) ? faChevronDown : faChevronRight} />
                </button>
                <span className="uv-group">{g.label}</span>
                <span className="uv-count">{g.count}</span>
              </div>
              {isOpen(k) && <ul className="uv-list">{items.map((n) => node(n, g.kind, 1))}</ul>}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
