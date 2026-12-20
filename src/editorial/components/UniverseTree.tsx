import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faBookOpen, faChevronDown, faChevronLeft, faChevronRight, faGear, faHourglassHalf, faImage, faLandmark, faLocationDot,
  faMagnifyingGlass, faMap, faPaw, faPeopleGroup, faPlaceOfWorship, faPlus, faUser, type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import type { TreeGroup, TreeNode, UniverseTree as Tree } from '../api';
import { viewPath } from '../paths';
import { SHELVES } from '../viewWords';
import { tellingName } from '../workFormats';
import type { WorkAsk } from './NewWork';
import type { Making, MakingKind } from './ViewNew';

/**
 * The left navigation of the universe's new view (docs/story-shaping-plan.md):
 * the universe as a tree. Stories first, each with its chapters and tellings
 * (a telling named by its form: "Graphic novel"), and a way to start a story
 * or a telling; the heading opens every work by form. Then
 * every part of the universe with its count; places and events nested
 * inside their parents; groups open in place. Choosing anything puts it in view.
 * It folds to a rail of icons: the same icons that mark each part in the open
 * tree, named on hover and on keyboard focus, still marking where the thing in
 * view lives. An icon opens the tree at its part, with the keyboard there. The
 * one button that folds and opens it stays in the same place in both.
 *
 * Characters are not listed whole ("not some laundry list of all the people
 * named in the universe"): first whoever belongs to what is in view (the people
 * around a character, the people in a chapter, a story, a place or an event),
 * then the main characters, then everyone, a row away. The list changes as what
 * is in view changes. Finding by name still looks through everyone.
 *
 * A part opens where the author is, once, when they get there; after that it
 * closes and opens only as they say.
 *
 * The parts sit under two headings: the universe's own (characters, places and
 * the creatures found in them, the timeline, pictures) and Culture ("Societies,
 * Religions, Politics, and Technologies ... could all be grouped in a category
 * for the left nav"). Technologies are shelved: vehicles, medicine, weapons,
 * and the rest. Religions and Politics open on a page of their own.
 */

const RAIL = 'contesora.view.nav';
const readRail = () => { try { return window.localStorage.getItem(RAIL) === 'icons'; } catch { return false; } };
const ICONS: Record<string, IconDefinition> = {
  character: faUser, place: faLocationDot, map: faMap, event: faHourglassHalf, society: faPeopleGroup,
  creature: faPaw, technology: faGear, picture: faImage, religion: faPlaceOfWorship, politics: faLandmark,
};
/** The headings the parts sit under, in order. */
const SECTIONS: Array<{ key: 'universe' | 'culture'; label: string }> = [
  { key: 'universe', label: 'The universe' },
  { key: 'culture', label: 'Culture' },
];

const openKey = (universeId: string) => `contesora.view.open.${universeId}`;
const readOpen = (universeId: string): string[] => {
  try { const v = JSON.parse(window.localStorage.getItem(openKey(universeId)) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};

/** One thing in a part of the tree, by id, at any depth; null when it is not there. */
const findIn = (nodes: TreeNode[], id: string): TreeNode | null => {
  for (const n of nodes) {
    if (n.id === id) return n;
    const below = n.children ? findIn(n.children, id) : null;
    if (below) return below;
  }
  return null;
};
const findNode = (groups: TreeGroup[], kind: string, id: string): { id: string; name: string } | null => {
  const found = findIn(groups.find((g) => g.kind === kind)?.items ?? [], id);
  return found ? { id: found.id, name: found.name } : null;
};
const containsId = (nodes: TreeNode[], id: string): boolean => nodes.some((n) => n.id === id || (n.children ? containsId(n.children, id) : false));
const matches = (node: TreeNode, q: string): boolean => node.name.toLowerCase().includes(q) || (node.children ?? []).some((c) => matches(c, q));

/** Who belongs to what is in view, and what to call them as a group ("Around Lyra", "In this chapter"). */
export interface Around { label: string; people: Array<{ id: string; name: string; detail?: string | null }> }

interface Props {
  tree: Tree; universeId: string; current: { kind: string; id: string } | null; around?: Around | null;
  /** Start a new record of a part's kind: the row at the foot of each part's list ("start with making new things"). */
  onNew?: (making: Making) => void;
  /** Start a story, or a telling of one: the rows at the foot of the stories and of each story's own list. */
  onNewWork?: (ask: WorkAsk) => void;
}


/** The parts something new can be started in, with what the row at the foot of the part's list says. */
const MAKES: Record<string, { kind: MakingKind; row: string }> = {
  character: { kind: 'character', row: 'New character' },
  place: { kind: 'place', row: 'New place' },
  creature: { kind: 'creature', row: 'New creature' },
  event: { kind: 'event', row: 'New event' },
  society: { kind: 'society', row: 'New society' },
  religion: { kind: 'religion', row: 'New faith' },
  technology: { kind: 'technology', row: 'New technology' },
};

const EVERYONE = 'contesora.view.everyone';
const readEveryone = () => { try { return window.localStorage.getItem(EVERYONE) === 'shown'; } catch { return false; } };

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

export default function UniverseTree({ tree, universeId, current, around = null, onNew, onNewWork }: Props) {
  const navigate = useNavigate();
  const [open, setOpenState] = useState<string[]>(() => readOpen(universeId));
  const [everyone, setEveryoneState] = useState(readEveryone);
  const setEveryone = (shown: boolean) => {
    setEveryoneState(shown);
    try { window.localStorage.setItem(EVERYONE, shown ? 'shown' : 'hidden'); } catch { /* not kept */ }
  };
  const [find, setFind] = useState('');
  const [rail, setRailState] = useState(readRail);
  const goTo = useRef<string | null>(null);
  const findBox = useRef<HTMLInputElement>(null);
  const q = find.trim().toLowerCase();
  const setRail = (icons: boolean) => {
    setRailState(icons);
    try { window.localStorage.setItem(RAIL, icons ? 'icons' : 'full'); } catch { /* not kept */ }
  };

  const keep = (next: string[]) => {
    setOpenState(next);
    try { window.localStorage.setItem(openKey(universeId), JSON.stringify(next)); } catch { /* not kept */ }
  };
  // Where what is in view lives: its story, its part of the universe, the places or events it is inside, and
  // itself when it holds others. These open once, on arriving, so the author can see where they are; they are
  // not held open, so a part closes when the author closes it ("can't seem to collapse an open section").
  const here = useMemo(() => {
    const keys: string[] = [];
    if (!current) return keys;
    for (const s of tree.stories) {
      if (s.id === current.id || s.chapters.some((c) => c.id === current.id) || s.tellings.some((t) => t.id === current.id)) keys.push(`story:${s.id}`);
    }
    // A map is reached through its place, so it lives with the places.
    if (current.kind === 'map') keys.push('group:place');
    if (current.kind === 'timeline') keys.push('group:event');
    if (current.kind === 'character' || current.kind === 'cast') keys.push('group:character');
    if (current.kind === 'religions') keys.push('group:religion');
    for (const g of tree.groups) if (containsId(g.items, current.id)) keys.push(`group:${g.kind}`);
    const walk = (nodes: TreeNode[]): boolean => nodes.some((n) => {
      // What is in view shows what is inside it, as a story shows its chapters: the name is enough, no arrow to find.
      if (n.id === current.id) { if (n.children?.length) keys.push(`node:${n.id}`); return true; }
      if (n.children && walk(n.children)) { keys.push(`node:${n.id}`); return true; }
      return false;
    });
    for (const g of tree.groups) walk(g.items);
    return keys;
  }, [current, tree]);
  const arrived = here.join('|');
  useEffect(() => {
    if (!here.length) return;
    setOpenState((was) => {
      const missing = here.filter((k) => !was.includes(k));
      if (!missing.length) return was;
      const next = [...was, ...missing];
      try { window.localStorage.setItem(openKey(universeId), JSON.stringify(next)); } catch { /* not kept */ }
      return next;
    });
    // Only on arriving somewhere new: `arrived` names the place, `here` is the same keys as a list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrived, universeId]);

  // Find lets go of its words once what was looked for is opened. Left there, they held every part open, so
  // pressing a part did nothing, and the box itself had scrolled out of sight with the reason in it.
  const seen = current ? `${current.kind}:${current.id}` : '';
  useEffect(() => { setFind(''); }, [seen]);
  const toggle = (k: string) => keep(open.includes(k) ? open.filter((x) => x !== k) : [...open, k]);
  useEffect(() => {
    const kind = reveal.current;
    if (!kind) return;
    reveal.current = null;
    document.getElementById(`uv-part-${kind}`)?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  const isOpen = (k: string) => Boolean(q) || open.includes(k);
  const isHere = (kind: string, id: string) => current?.kind === kind && current.id === id;

  // Where what is in view lives, so the rail can show it too.
  const holding = !current ? null
    : current.kind === 'works' || tree.stories.some((s) => s.id === current.id || s.chapters.some((c) => c.id === current.id) || s.tellings.some((t) => t.id === current.id)) ? 'stories'
      : current.kind === 'map' ? 'place' : current.kind === 'timeline' ? 'event' : current.kind === 'cast' ? 'character'
        : current.kind === 'religions' ? 'religion' : current.kind === 'politics' ? 'politics'
          : tree.groups.find((g) => containsId(g.items, current.id))?.kind ?? null;

  // Where a part opens on something of its own, its row goes there: Places opens on the universe's own map,
  // Timeline on the timeline drawn, Characters on the main characters and the houses, Religions and Politics
  // on their pages ("Clicking on it should do more than just expand or collapse the left nav").
  const landingOf = (g: TreeGroup): { kind: string; id: string } | null => (
    g.opensOn ? { kind: g.opensOn, id: 'all' }
      : g.kind === 'place' && tree.universeMap ? { kind: 'map', id: tree.universeMap.id }
        : g.kind === 'event' && g.count ? { kind: 'timeline', id: 'all' }
          : g.kind === 'character' && g.count ? { kind: 'cast', id: 'all' } : null
  );
  // A part that has just been opened, to be brought into sight: opened at the foot of the list its rows came
  // out below the window's edge, and the press looked like it had done nothing.
  const reveal = useRef<string | null>(null);

  // An icon on the rail opens the tree at its part.
  const expandTo = (target: string) => {
    if (target !== 'find' && target !== 'stories' && !open.includes(`group:${target}`)) toggle(`group:${target}`);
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
          <Link className="uv-node" to={viewPath(universeId, kind, n.id)} aria-current={isHere(kind, n.id) ? 'page' : undefined} title={n.detail ? `${n.name} · ${n.detail}` : n.name}>{n.name}</Link>
        </div>
        {n.children?.length && isOpen(k) ? <ul className="uv-list">{n.children.map((c) => node(c, kind, depth + 1))}</ul> : null}
      </li>
    );
  };

  // One person in the list, with a word of who they are to what is in view when there is one ("sibling").
  const person = (p: { id: string; name: string; detail?: string | null }, word?: string | null) => (
    <li key={p.id}>
      <div className="uv-row" style={{ paddingLeft: 'var(--editorial-space-4)' }}>
        <span className="uv-fold-space" />
        <Link className="uv-node" to={viewPath(universeId, 'character', p.id)} aria-current={isHere('character', p.id) ? 'page' : undefined} title={p.detail ?? undefined}>
          {p.name}{word ? <span className="uv-node__word"> · {word}</span> : null}
        </Link>
      </div>
    </li>
  );
  /**
   * The characters, as the author needs them now: whoever belongs to what is in view, then the main characters,
   * then everyone behind one row. Nobody is listed twice above "Everyone". Someone in view who is in neither
   * group leads the list, so the author always sees where they are.
   */
  const people = (all: TreeNode[]) => {
    const near = (around?.people ?? []).filter((p) => all.some((c) => c.id === p.id));
    const nearIds = new Set(near.map((p) => p.id));
    const mains = all.filter((c) => c.main && !nearIds.has(c.id));
    const inView = current?.kind === 'character' ? all.find((c) => c.id === current.id) ?? null : null;
    const alone = inView && !inView.main && !nearIds.has(inView.id) ? inView : null;
    // A universe with no one marked as a main character lists everyone, as it always did.
    const noMains = !all.some((c) => c.main);
    const showAll = everyone || noMains;
    return (
      <div className="uv-people">
        {alone && <ul className="uv-list">{person(alone)}</ul>}
        {near.length > 0 && (
          <>
            <div className="uv-sub">{around?.label}</div>
            <ul className="uv-list">{near.map((p) => person(p, p.detail && around?.label.startsWith('Around') ? p.detail : null))}</ul>
          </>
        )}
        {mains.length > 0 && (
          <>
            <div className="uv-sub">Main characters</div>
            <ul className="uv-list">{mains.map((c) => person(c))}</ul>
          </>
        )}
        {!noMains && (
          <button type="button" className="editorial-button editorial-button--row uv-grouprow uv-grouprow--in" aria-expanded={everyone} onClick={() => setEveryone(!everyone)}>
            <FontAwesomeIcon className="uv-grouprow__fold" icon={everyone ? faChevronDown : faChevronRight} aria-hidden="true" />
            <span className="uv-group">Everyone</span>
            <span className="uv-count">{all.length}</span>
          </button>
        )}
        {showAll && <ul className="uv-list">{all.map((c) => person(c))}</ul>}
      </div>
    );
  };

  /**
   * Technologies, shelved ("technologies could also contain sub categories of Vehicles, Medicine, and Weapons"):
   * each shelf with what is on it, then the rest. A shelf with nothing on it still shows, on one line, so the
   * author can see where a vehicle would go; a technology is put on a shelf from its own page.
   */
  const shelved = (all: TreeNode[]) => {
    const known = new Set(SHELVES.map((x) => x.key));
    const rest = all.filter((t) => !t.category || !known.has(t.category));
    return (
      <div className="uv-people">
        {SHELVES.map((shelf) => {
          const on = all.filter((t) => t.category === shelf.key);
          return (
            <Fragment key={shelf.key}>
              <div className="uv-sub">{shelf.label}{on.length === 0 && <span className="uv-sub__none"> · none yet</span>}</div>
              {on.length > 0 && <ul className="uv-list">{on.map((n) => node(n, 'technology', 1))}</ul>}
            </Fragment>
          );
        })}
        {rest.length > 0 && (
          <>
            <div className="uv-sub">Other</div>
            <ul className="uv-list">{rest.map((n) => node(n, 'technology', 1))}</ul>
          </>
        )}
      </div>
    );
  };

  const part = (g: TreeGroup) => {
    const k = `group:${g.kind}`;
    const items = q ? g.items.filter((n) => matches(n, q)) : g.items;
    // With words in Find a part shows for what matches in it, or for its own name: "politics" finds Politics.
    const named = Boolean(q) && g.label.toLowerCase().includes(q);
    if (q && !items.length && !named) return null;
    // Where a part opens on something of its own, its row goes there. Chosen again from there, the row closes
    // and opens the list, as a part with nothing to open on always does.
    const landing = landingOf(g);
    const onLanding = Boolean(landing && isHere(landing.kind, landing.id));
    // What can be started here, and where it would go by default: inside the place or the event in view, or at
    // the place in view for a creature.
    const makes = onNew ? MAKES[g.kind] : undefined;
    const within = current && (g.kind === 'place' || g.kind === 'creature') && current.kind === 'place' ? findNode(tree.groups, 'place', current.id)
      : current && g.kind === 'event' && current.kind === 'event' ? findNode(tree.groups, 'event', current.id) : null;
    // A part that is only a page (Politics) has no list to fold; any other opens, if only on its "New" row.
    const lists = g.items.length > 0 || Boolean(makes);
    const choose = () => {
      if (landing && !onLanding) {
        navigate(viewPath(universeId, landing.kind, landing.id));
        if (lists && !open.includes(k)) { reveal.current = g.kind; toggle(k); }
      } else if (lists) {
        if (!open.includes(k)) reveal.current = g.kind;
        toggle(k);
      }
    };
    return (
      <li key={g.kind} id={`uv-part-${g.kind}`}>
        {/* The whole row is the button ("not some easily missible target arrow"): its name and its count open and close it. */}
        <button type="button" className="editorial-button editorial-button--row uv-grouprow" aria-expanded={lists ? isOpen(k) : undefined}
          aria-current={onLanding ? 'page' : undefined} onClick={choose} disabled={!lists && !landing}>
          {lists
            ? <FontAwesomeIcon className="uv-grouprow__fold" icon={isOpen(k) ? faChevronDown : faChevronRight} aria-hidden="true" />
            : <span className="uv-grouprow__fold" aria-hidden="true" />}
          <span className="uv-group"><FontAwesomeIcon className="uv-group__icon" icon={ICONS[g.kind] ?? faBookOpen} aria-hidden="true" />{g.label}</span>
          {g.count !== null && <span className="uv-count">{g.count}</span>}
        </button>
        {lists && isOpen(k) && (g.kind === 'character' && !q
          ? people(g.items)
          : g.kind === 'technology' && !q
            ? shelved(g.items)
            : <ul className="uv-list">{items.map((n) => node(n, g.kind, 1))}</ul>)}
        {/* Something new of this kind, at the foot of its list: the same dialog every old page starts one with. */}
        {makes && isOpen(k) && !q && (
          <button type="button" className="editorial-button editorial-button--row uv-grouprow uv-grouprow--in uv-grouprow--new"
            onClick={() => onNew?.({ kind: makes.kind, inside: within })}>
            <FontAwesomeIcon className="uv-grouprow__fold" icon={faPlus} aria-hidden="true" />
            <span className="uv-group">{makes.row}{within ? <span className="uv-node__word"> · {g.kind === 'creature' ? 'found at' : 'inside'} {within.name}</span> : null}</span>
          </button>
        )}
      </li>
    );
  };
  // With words in Find and nothing to show for them, the list says so instead of standing empty.
  const nothingFound = Boolean(q)
    && !tree.stories.some((x) => x.title.toLowerCase().includes(q) || x.chapters.some((c) => c.title.toLowerCase().includes(q)))
    && !tree.groups.some((g) => g.label.toLowerCase().includes(q) || g.items.some((n) => matches(n, q)));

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
            {/* As every icon: it goes to the part's own page (every work, by form), and opens the list at it. */}
            <RailButton icon={faBookOpen} label={`Stories · ${tree.stories.length}`} here={holding === 'stories'}
              onClick={() => { if (!isHere('works', 'all')) navigate(viewPath(universeId, 'works', 'all')); expandTo('stories'); }} />
          </div>
          {SECTIONS.map((section) => (
          <div className="uv-rail__run" key={section.key} role="group" aria-label={section.label}>
            {tree.groups.filter((g) => (g.section ?? 'universe') === section.key).map((g) => {
              const landing = landingOf(g);
              return (
                <RailButton key={g.kind} icon={ICONS[g.kind] ?? faBookOpen} label={g.count === null ? g.label : `${g.label} · ${g.count}`} here={holding === g.kind}
                  disabled={!g.count && !landing}
                  // An icon does what its row does: it goes to the part's own page, and opens the list at it.
                  onClick={() => { if (landing && !isHere(landing.kind, landing.id)) navigate(viewPath(universeId, landing.kind, landing.id)); expandTo(g.kind); }} />
              );
            })}
          </div>
          ))}
        </>
      ) : (
        <>
          <div id="uv-part-stories">
            {/* The heading is a way in ("Clicking Stories opens a page"): every story and telling, by form. */}
            {/* Its count is of the stories listed under it, as every part's count is of its rows; the tellings are
                under their stories, and all of them are on the page it opens. */}
            <Link className="uv-heading uv-heading--link" to={viewPath(universeId, 'works', 'all')} aria-current={isHere('works', 'all') ? 'page' : undefined}
              title="Every story and telling, by form">
              <FontAwesomeIcon className="uv-heading__icon" icon={faBookOpen} aria-hidden="true" />Stories
              <span className="uv-heading__count">{tree.stories.length}</span>
            </Link>
            <ul className="uv-list">
              {tree.stories.filter((s) => !q || s.title.toLowerCase().includes(q) || s.chapters.some((c) => c.title.toLowerCase().includes(q))).map((s) => {
                const k = `story:${s.id}`;
                return (
                  <li key={s.id}>
                    <div className="uv-row">
                      {s.chapters.length || s.tellings.length || onNewWork ? (
                        <button type="button" className="editorial-button editorial-button--icon uv-fold" aria-expanded={isOpen(k)} aria-label={`${isOpen(k) ? 'Close' : 'Open'} ${s.title}`} onClick={() => toggle(k)}>
                          <FontAwesomeIcon icon={isOpen(k) ? faChevronDown : faChevronRight} />
                        </button>
                      ) : <span className="uv-fold-space" />}
                      <Link className="uv-node uv-node--story" to={viewPath(universeId, 'story', s.id)} aria-current={isHere('story', s.id) ? 'page' : undefined}>{s.title}</Link>
                    </div>
                    {isOpen(k) && (
                      <ul className="uv-list">
                        {s.chapters.map((c) => (
                          <li key={c.id}><div className="uv-row uv-row--in"><span className="uv-fold-space" />
                            <Link className="uv-node" to={viewPath(universeId, 'chapter', c.id)} aria-current={isHere('chapter', c.id) ? 'page' : undefined}>{c.title}</Link></div></li>
                        ))}
                        {/* Its tellings, each by its form: the same story in another medium. */}
                        {s.tellings.length > 0 && <li className="uv-sub" aria-hidden="true">Tellings</li>}
                        {s.tellings.map((t) => {
                          const said = tellingName(s.title, t);
                          return (
                            <li key={t.id}><div className="uv-row uv-row--in"><span className="uv-fold-space" />
                              <Link className="uv-node uv-node--telling" to={viewPath(universeId, 'story', t.id)} aria-current={isHere('story', t.id) ? 'page' : undefined} title={t.title}>
                                {said.name}{said.form ? <span className="uv-node__word"> · {said.form}</span> : null}
                              </Link></div></li>
                          );
                        })}
                        {onNewWork && !q && (
                          <li>
                            {/* Under its story, it needs no more than its own two words: the story's name is the row above. */}
                            <button type="button" className="editorial-button editorial-button--row uv-grouprow uv-grouprow--in uv-grouprow--new"
                              aria-label={`New telling of ${s.title}`} onClick={() => onNewWork({ way: 'adapt', from: { id: s.id, title: s.title, type: s.type } })}>
                              <FontAwesomeIcon className="uv-grouprow__fold" icon={faPlus} aria-hidden="true" />
                              <span className="uv-group">New telling</span>
                            </button>
                          </li>
                        )}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
            {onNewWork && !q && (
              <button type="button" className="editorial-button editorial-button--row uv-grouprow uv-grouprow--new" onClick={() => onNewWork({ way: 'scratch' })}>
                <FontAwesomeIcon className="uv-grouprow__fold" icon={faPlus} aria-hidden="true" />
                <span className="uv-group">New story</span>
              </button>
            )}
          </div>
          {SECTIONS.map((section) => {
            const parts = tree.groups.filter((g) => (g.section ?? 'universe') === section.key).map(part).filter(Boolean);
            if (!parts.length) return null;
            return (
              <Fragment key={section.key}>
                <div className="uv-heading" id={`uv-section-${section.key}`}>{section.label}</div>
                <ul className="uv-list" aria-labelledby={`uv-section-${section.key}`}>{parts}</ul>
              </Fragment>
            );
          })}
          {q && nothingFound && <p className="uv-none">Nothing in this universe matches &ldquo;{find.trim()}&rdquo;.</p>}
        </>
      )}
    </nav>
  );
}
