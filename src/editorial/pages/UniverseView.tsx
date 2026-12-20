import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faGear, faPanorama } from '@fortawesome/free-solid-svg-icons';
import { DESK_BUILD } from '../account';
import { EditorialApiError, editorialApi, type StoryMovement as Kept, type ViewRef } from '../api';
import FocusPanel from '../components/FocusPanel';
import PlaceMap from '../components/PlaceMap';
import BeliefPage from '../components/BeliefPage';
import CastPage from '../components/CastPage';
import PoliticsPage from '../components/PoliticsPage';
import TimeLine from '../components/TimeLine';
import ViewNew, { type Making } from '../components/ViewNew';
import ViewNewWork from '../components/ViewNewWork';
import type { WorkAsk } from '../components/ViewNewWork';
import WorksPage from '../components/WorksPage';
import type { Layers } from '../components/MovementChart';
import StoryMovement from '../components/StoryMovement';
import StoryShelf from '../components/StoryShelf';
import UniverseTree, { type Around } from '../components/UniverseTree';
import ViewConversation from '../components/ViewConversation';
import Splitter from '../components/Splitter';
import { ErrorState, LoadingState } from '../components/StateViews';
import { dashboardPath, inspirationPath, viewPath } from '../paths';
import Drift from '../components/Drift';
import { backgroundOf } from '../inspiration';
import { shortName } from '../viewWords';
import { appearanceNow, resolveChoice, treatment } from '../looks/choices';
import { useTheme } from '../looks/useTheme';
import ThemeButton from '../looks/ThemeButton';
import { PreviewArt } from '../looks/art';
import studio from '../looks/studio.svg';
import { mediaUrl } from '../mediaUrl';
import { readEdge } from '../ties';
import { useAsync } from '../useAsync';
import { ViewNamesContext, flattened } from '../viewNames';
import { keepLayers, pickedFor, readLayers, type ChartView, type PickedChapter } from '../storyChart';
import { landOn, readViewThread, rememberInView, rememberUniverse, type ViewTurn } from '../viewThread';
import '../styles/universe-view.css';

/**
 * The universe's new view (docs/story-shaping-plan.md): the universe as a tree
 * on the left, the one conversation in the middle, and whatever is in view in a
 * panel beside it (components/FocusPanel.tsx), as its record or arranged
 * around the latest answer about it. What is in view is in the address, so the
 * browser's Back steps back through it, and opening the view lands on what was
 * in view last.
 */

/** Carried by the link to the universe as a whole, so choosing it is not mistaken for arriving. */
const WHOLE = { whole: true };
/** The window width at and under which the panel no longer has a column of its own (styles/universe-view.css). */
const NARROW = '(max-width: 1180px)';

/**
 * How wide the author has made the tree and the panel (one width beside a record, another beside a story or
 * the stories zoomed out, where it holds what the drawing shows), how tall the conversation under the
 * stories, and on a narrow window how tall the panel above, in pixels.
 */
type Sizes = { tree?: number; panel?: number; panelZoom?: number; conv?: number; panelTall?: number };
/** What the middle keeps whatever the tree and the panel are made: room for the drawing and the conversation. */
const MIDDLE = 560;
const SIZES = 'contesora.view.sizes';
const readSizes = (): Sizes => {
  try {
    const v = JSON.parse(window.localStorage.getItem(SIZES) ?? 'null');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
};
const px = (n?: number) => (n ? `${n}px` : undefined);


export default function UniverseView() {
  const { id: universeId = '', kind, itemId } = useParams();
  const navigate = useNavigate();
  const here = useLocation();
  const choseWhole = (here.state as { whole?: boolean } | null)?.whole === true;
  // What to ask the collaborator on arriving: set when something was just made by describing it.
  const asking = (here.state as { ask?: string } | null)?.ask ?? null;
  const tree = useAsync((signal) => editorialApi.getUniverseTree(universeId, signal), [universeId]);
  const { theme } = useTheme(universeId);
  const [appearance, setAppearance] = useState(appearanceNow);
  const art = useAsync(signal => !kind ? editorialApi.listMedia(universeId, signal) : Promise.resolve([]), [universeId, kind]);
  const item = useAsync(
    (signal) => (kind && itemId ? editorialApi.getViewItem(universeId, kind, itemId, signal) : Promise.resolve(null)),
    [universeId, kind, itemId],
  );
  const [thread, setThread] = useState<ViewTurn[]>(() => readViewThread(universeId));
  const [sizes, setSizes] = useState<Sizes>(readSizes);
  // The picture chosen in Inspiration to drift behind the universe page, when there is one.
  const chosenBackground = kind ? null : backgroundOf(universeId);
  const pictures = useAsync((signal) => (chosenBackground ? editorialApi.getInspiration(universeId, signal) : Promise.resolve(null)), [universeId, chosenBackground]);
  const backdrop = pictures.data?.pictures.find((p) => p.id === chosenBackground) ?? null;
  const body = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const keepSize = (part: keyof Sizes, size: number | undefined) => {
    const next = { ...sizes, [part]: size };
    setSizes(next);
    try { window.localStorage.setItem(SIZES, JSON.stringify(next)); } catch { /* not kept */ }
  };
  // A chapter chosen on a story's movement, kept with the story it belongs to.
  const [picked, setPicked] = useState<{ storyId: string; value: PickedChapter } | null>(null);
  const pickedHere = kind === 'story' && picked && picked.storyId === itemId ? picked.value : null;
  // The layers switched on, and the movement kept with the story in view: the drawing and the panel read both.
  const [layers, setLayersState] = useState<Layers>(readLayers);
  const setLayers = (next: Layers) => { setLayersState(next); keepLayers(next); };
  const [kept, setKept] = useState<{ storyId: string; value: Kept } | null>(null);
  const onKept = useCallback((storyId: string, value: Kept) => setKept({ storyId, value }), []);
  const keptHere = kind === 'story' && kept && kept.storyId === itemId ? kept.value : null;
  // A record opened beside (by an answer about it, or a name chosen on the drawing): for the thing in view it
  // was opened from only, a one-off that goes when the author moves on.
  const hereKey = kind && itemId ? `${kind}:${itemId}` : 'universe';
  const [beside, setBeside] = useState<{ at: string; ref: ViewRef } | null>(null);
  const besideHere = beside && beside.at === hereKey ? beside.ref : null;
  const openBeside = useCallback((ref: ViewRef, at: string) => { setBeside({ at, ref }); setPicked(null); }, []);
  // The maps of a place in view (a map chosen from the tree carries itself), and which of several is shown:
  // kept here so the drawing in the middle and the panel beside it read the same one.
  const maps = (kind === 'place' || kind === 'map') ? item.data?.maps ?? [] : [];
  const [mapChosen, setMapChosen] = useState<{ at: string; id: string } | null>(null);
  const mapShown = maps.find((m) => mapChosen?.at === hereKey && m.id === mapChosen.id) ?? maps[0] ?? null;
  // The timeline drawn for what is in view: the whole of it (the Timeline part of the list), or what happened inside an event.
  const timeline = (kind === 'timeline' || kind === 'event') ? item.data?.timeline ?? null : null;
  const chooseOnTimeline = (event: { id: string; name: string }) => {
    if (besideHere?.kind === 'event' && besideHere.id === event.id) setBeside(null);
    else openBeside({ kind: 'event', id: event.id, name: event.name }, hereKey);
  };
  // The cast, when Characters as a whole is in view: the page its part of the list opens on.
  const cast = kind === 'cast' ? item.data?.cast ?? null : null;
  const chooseOnCast = (person: { id: string; name: string }) => {
    if (besideHere?.kind === 'character' && besideHere.id === person.id) setBeside(null);
    else openBeside({ kind: 'character', id: person.id, name: person.name }, hereKey);
  };
  // Belief and politics, when Religions or Politics as a whole is in view: the pages those parts of the list open on.
  const belief = kind === 'religions' ? item.data?.belief ?? null : null;
  const politics = kind === 'politics' ? item.data?.politics ?? null : null;
  // Every work by form, when the Stories heading's own page is in view.
  const works = kind === 'works' ? item.data?.works ?? null : null;
  // A name chosen on one of those pages opens beside; chosen again, it closes.
  const chooseBeside = (ref: ViewRef) => {
    if (besideHere?.kind === ref.kind && besideHere.id === ref.id) setBeside(null);
    else openBeside(ref, hereKey);
  };
  // Going into something that holds nothing yet starts something inside it, and says why the dialog has come up.
  const startInside = (what: 'place' | 'event', at: { id: string; name: string }) => {
    setNotMade('');
    setMaking({ kind: what, inside: { id: at.id, name: at.name }, lead: `Nothing is recorded inside ${at.name} yet. Start ${what === 'place' ? 'a place' : 'an event'} inside it:` });
  };
  // A place chosen on the map opens beside; choosing it again closes it, as a chapter on a story's drawing does.
  const chooseOnMap = (place: { id: string; name: string }) => {
    if (besideHere?.kind === 'place' && besideHere.id === place.id) setBeside(null);
    else openBeside({ kind: 'place', id: place.id, name: place.name }, hereKey);
  };
  // A chapter chosen on the drawing or in the panel opens in the panel; choosing it again closes it.
  const pickChapter = (n: number) => {
    const next = item.data && keptHere ? pickedFor(item.data.name, keptHere, n) : null;
    setBeside(null);
    if (!next || !item.data || pickedHere?.chapter.id === next.chapter.id) { setPicked(null); return; }
    setPicked({ storyId: item.data.id, value: next });
  };
  // Going into a chapter from the drawing (a double click).
  const openChapter = (n: number) => {
    const chapter = keptHere?.chapters.find((c) => c.number === n);
    if (chapter) navigate(viewPath(universeId, 'chapter', chapter.id));
  };

  // Land where the author left off, unless they chose the universe as a whole.
  useEffect(() => {
    if (kind && itemId) return;
    const last = landOn(universeId, choseWhole);
    if (last) navigate(viewPath(universeId, last.kind, last.id), { replace: true });
    // Staying on the whole: mark this place as chosen, so coming Back to it stays too.
    else if (!choseWhole) navigate(viewPath(universeId), { replace: true, state: WHOLE });
  }, [universeId, kind, itemId, navigate, choseWhole]);
  useEffect(() => {
    if (kind && itemId && item.data) rememberInView(universeId, { kind, id: itemId });
  }, [universeId, kind, itemId, item.data]);
  // The universe the view is open on, so opening Contesora lands here next time.
  const opened = Boolean(tree.data);
  useEffect(() => { if (opened) rememberUniverse(universeId); }, [universeId, opened]);
  // A narrow window (the same width at which the stylesheet stops setting three columns side by side): there,
  // on a page with a drawing in its middle, the details sit under the drawing and not over it.
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(NARROW);
    const follow = () => setNarrow(query.matches);
    follow();
    query.addEventListener('change', follow);
    return () => query.removeEventListener('change', follow);
  }, []);
  // Something new being started: a row at the foot of a part's list, or going into something that holds nothing yet.
  const [making, setMaking] = useState<Making | null>(null);
  const [notMade, setNotMade] = useState('');
  // A story being started, or a telling of one: the dialog the old Works page starts a work with.
  const [working, setWorking] = useState<WorkAsk | null>(null);
  // The browser's tab, and so its history, names what is in view: every page of the view used to be "Contesora",
  // and the history menu could not tell one from another.
  const tabName = kind && itemId ? item.data?.name : tree.data?.universe.title;
  useEffect(() => {
    if (!tabName) return undefined;
    const was = document.title;
    document.title = `${tabName} · Contesora`;
    return () => { document.title = was; };
  }, [tabName]);
  // Escape closes a chapter chosen on the drawing, or what is open beside, unless the author is typing.
  const choosing = Boolean(pickedHere || besideHere);
  useEffect(() => {
    if (!choosing) return undefined;
    const close = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null;
      if (e.key !== 'Escape' || e.defaultPrevented || at?.closest('input, textarea, select, [contenteditable="true"]')) return;
      setPicked(null);
      setBeside(null);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [choosing]);

  if (tree.error) {
    return (
      <div className="editorial-app uview">
        <ErrorState title="This universe could not be opened" error={tree.error} onRetry={tree.retry} />
        {/* Never a dead end: home finds a universe that can be opened. */}
        <p className="uv-lost"><Link className="editorial-link" to={dashboardPath()}>Back to Contesora</Link></p>
      </div>
    );
  }
  if (!tree.data) return <div className="editorial-app uview"><LoadingState label="Opening the universe" /></div>;

  // The stories, a story, a place's map or the timeline, zoomed out above the conversation.
  const zoomed = !kind || kind === 'story' || Boolean(mapShown) || Boolean(timeline) || Boolean(cast) || Boolean(belief) || Boolean(politics) || Boolean(works);
  // The panel keeps one width beside a record and another beside the stories; neither handle can squeeze the middle
  // under what it needs, and each stops where the page itself caps the part (a third of the width, two fifths).
  const panelKey = zoomed ? 'panelZoom' : 'panel';
  // A story with no chapters has nothing to draw: the conversation, where it is shaped, takes the room.
  const unwritten = Boolean(kind === 'story' && keptHere && !keptHere.chapters.length);
  const wide = window.innerWidth;
  const treeMost = Math.max(200, Math.round(Math.min(520, wide * 0.32, wide - (sizes[panelKey] ?? (zoomed ? 320 : 416)) - MIDDLE)));
  const panelMost = Math.max(260, Math.round(Math.min(720, wide * 0.4, wide - (sizes.tree ?? 272) - MIDDLE)));
  // What the panel reads beside a story zoomed out: its drawing, the structure it follows, or both.
  const chart: ChartView | null = item.data && keptHere && (keptHere.movement || keptHere.structure)
    ? { storyId: item.data.id, storyTitle: item.data.name, movement: keptHere.movement, structure: keptHere.structure, chapters: keptHere.chapters, layers } : null;
  const about: ViewRef | null = item.data ? { kind: item.data.kind, id: item.data.id, name: item.data.name } : null;
  // Who belongs to what is in view, for the list on the left ("if i'm working on a specific character, then i
  // should be able to easily get to the others they interact with - could change per context"): the people tied
  // to a character, each with what they are to them; the people a chapter or a story names; the people at a
  // place; the people in an event. It changes as what is in view changes.
  const around: Around | null = (() => {
    const it = item.data;
    if (!it) return null;
    if (it.kind === 'character') {
      const tied = new Map<string, { id: string; name: string; detail: string }>();
      for (const t of it.ties ?? []) {
        if (t.other.kind !== 'character') continue;
        // What the other person is to the one in view, read from the other's end of the tie: under "Around
        // Malakor" his daughter reads "child", not "parent" (the tie is recorded as his, "parent of").
        const word = readEdge(t.type, !t.outward).replace(/ of$/, '');
        const seen = tied.get(t.other.id);
        tied.set(t.other.id, seen ? { ...seen, detail: `${seen.detail}, ${word}` } : { id: t.other.id, name: t.other.name, detail: word });
      }
      return { label: `Around ${shortName(it.name)}`, people: [...tied.values()] };
    }
    const label = it.kind === 'chapter' ? 'In this chapter' : it.kind === 'story' ? 'In this story'
      : it.kind === 'place' ? 'Here' : it.kind === 'event' ? 'In this event' : null;
    return label && it.people?.length ? { label, people: it.people } : null;
  })();
  // The story a chapter or a telling in view belongs to, for the path at the top.
  const parentStory = (kind === 'chapter' || kind === 'story') && itemId
    ? tree.data.stories.find((s) => s.chapters.some((c) => c.id === itemId) || s.tellings.some((t) => t.id === itemId)) ?? null : null;
  // The places a place in view is inside, outermost first, under the universe's own map when it has one:
  // the way back out, level by level, for someone who stepped down through the maps.
  const placed = (kind === 'place' || kind === 'map') && item.data ? item.data : null;
  const trail = placed?.path ?? [];
  // The events an event in view is inside, under the timeline as a whole: the way back out of it.
  const happened = kind === 'event' && item.data ? item.data : null;
  const mapOf = kind === 'map' ? placed?.subject?.name ?? tree.data.universe.title : placed?.name ?? '';
  // How many levels the path shows above what is in view: with none it is only the name; with two or more it
  // is long enough to need a row of its own at any width.
  // A story of its own sits under Stories, the page of every work; a telling or a chapter under its story.
  const ownStory = kind === 'story' && !parentStory;
  // A part of a telling is in no list of the tree, so where it is comes from the part itself: the story the
  // telling retells, then the telling. Without it the path was the part's bare name, the same as the name of the
  // story's own chapter it retells.
  const tellingPart = kind === 'chapter' && !parentStory && item.data?.story ? item.data : null;
  const above = (parentStory ? 1 : 0) + (ownStory ? 1 : 0) + (tellingPart ? 1 + (tellingPart.tellingOf ? 1 : 0) : 0) + (placed?.universeMap ? 1 : 0) + trail.length
    + (kind === 'character' ? 1 : 0) + (happened ? 1 + (happened.path?.length ?? 0) : 0);
  // The works a telling can be made of: every story, and every telling of one.
  const sources = tree.data.stories.flatMap((x) => [{ id: x.id, title: x.title, type: x.type }, ...x.tellings]);

  const storyId = parentStory?.id ?? (kind === 'story' ? itemId : undefined);
  const choice = resolveChoice(theme, storyId);
  const artwork = (art.data ?? []).filter(a => a.universeId === universeId && a.kind !== 'map' && a.url);
  // The names a record can be tied to from its own panel (a creature to places, a place to creatures), from the
  // tree already on the left.
  const listOf = (part: string) => tree.data?.groups.find((g) => g.kind === part)?.items ?? [];
  const plain = (part: string) => listOf(part).map((c) => ({ id: c.id, name: c.name }));
  const names = {
    places: flattened(listOf('place')), events: flattened(listOf('event')),
    creatures: plain('creature'), societies: plain('society'), characters: plain('character'),
  };
  // In a narrow window, a page with a drawing in its middle keeps the drawing first and the details under it,
  // then the conversation ("move the details panel under the drawing"). Above the drawing they had about 143px.
  // (The universe as a whole keeps its panel where it was: there it is the page's own heading, over the stories.)
  const under = narrow && zoomed && Boolean(kind);
  const panel = (
    <>
        {kind && itemId && !item.data ? (
          <aside className="uv-focus" aria-label="In view">
            {item.error ? (
              <ErrorState
                title="That could not be opened"
                error={item.error instanceof EditorialApiError && item.error.status === 404
                  ? new Error('It is not in this universe any more: it may have been renamed or removed. Choose something else on the left.')
                  : item.error}
                onRetry={item.retry}
              />
            ) : <LoadingState label="Opening it" />}
          </aside>
        ) : (
          <FocusPanel universeId={universeId} universeTitle={tree.data.universe.title} item={item.data ?? null} thread={thread}
            picked={pickedHere} onUnpick={() => setPicked(null)} chart={chart} onPickChapter={pickChapter} onKept={onKept} map={mapShown ? { of: mapOf, map: mapShown } : null} timeline={timeline} cast={cast}
            beside={besideHere} onCloseBeside={() => setBeside(null)} onOpenBeside={(ref) => openBeside(ref, hereKey)}
            // A link or a shelf set from a record: what is in view is read again, and so is the list, which shows shelves.
            onChanged={() => { item.retry(); tree.retry(); }} under={under} />
        )}
    </>
  );
  return (
    <PreviewArt.Provider value={artwork}>
    <ViewNamesContext.Provider value={names}>
    <div className="look" style={treatment(choice, appearance)} data-mode={appearance}>
    <div className="editorial-app uview" data-appearance={appearance}>
      <header className="uv-bar">
        {/* Home, at the top left on every page of the view ("fix the top left to get back to the home view"):
            the universe as a whole, whatever is in view. */}
        <Link className="uv-home" to={viewPath(universeId)} state={WHOLE} title="Home">
          <img className="uv-home__mark" src={mediaUrl(studio)} alt="" />
          <span className="uv-home__name">Contesora</span>
        </Link>
        <label className="uv-universe">
          <span className="uv-hidden">Universe</span>
          <select value={universeId} onChange={(e) => navigate(viewPath(e.target.value))}>
            {tree.data.universes.map((u) => <option key={u.id} value={u.id}>{u.title}</option>)}
          </select>
        </label>
        {about && (
          // Where the author is, by level: the story a chapter or telling belongs to, then the thing in view.
          <nav className={`uv-path${above === 0 ? ' uv-path--alone' : ''}${above >= 2 ? ' uv-path--deep' : ''}`} aria-label="Where you are">
            {ownStory && (
              <>
                <Link className="editorial-link" to={viewPath(universeId, 'works', 'all')}>Stories</Link>
                <span className="uv-path__step" aria-hidden="true">›</span>
              </>
            )}
            {parentStory && (
              <>
                <Link className="editorial-link" to={viewPath(universeId, 'story', parentStory.id)}>{parentStory.title}</Link>
                <span className="uv-path__step" aria-hidden="true">›</span>
              </>
            )}
            {tellingPart && (
              <>
                {tellingPart.tellingOf && (
                  <>
                    <Link className="editorial-link" to={viewPath(universeId, 'story', tellingPart.tellingOf.id)} title={tellingPart.tellingOf.name}>{tellingPart.tellingOf.name}</Link>
                    <span className="uv-path__step" aria-hidden="true">›</span>
                  </>
                )}
                <Link className="editorial-link" to={viewPath(universeId, 'story', tellingPart.story!.id)} title={tellingPart.story!.name}>{tellingPart.story!.name}</Link>
                <span className="uv-path__step" aria-hidden="true">›</span>
              </>
            )}
            {placed?.universeMap && (
              <>
                <Link className="editorial-link" to={viewPath(universeId, 'map', placed.universeMap.id)}>The universe&rsquo;s map</Link>
                <span className="uv-path__step" aria-hidden="true">›</span>
              </>
            )}
            {trail.map((p) => (
              <Fragment key={p.id}>
                <Link className="editorial-link" to={viewPath(universeId, 'place', p.id)} title={p.name}>{p.name}</Link>
                <span className="uv-path__step" aria-hidden="true">›</span>
              </Fragment>
            ))}
            {kind === 'character' && (
              <>
                <Link className="editorial-link" to={viewPath(universeId, 'cast', 'all')}>Characters</Link>
                <span className="uv-path__step" aria-hidden="true">›</span>
              </>
            )}
            {happened && (
              <>
                <Link className="editorial-link" to={viewPath(universeId, 'timeline', 'all')}>Timeline</Link>
                <span className="uv-path__step" aria-hidden="true">›</span>
                {(happened.path ?? []).map((p) => (
                  <Fragment key={p.id}>
                    <Link className="editorial-link" to={viewPath(universeId, 'event', p.id)} title={p.name}>{p.name}</Link>
                    <span className="uv-path__step" aria-hidden="true">›</span>
                  </Fragment>
                ))}
              </>
            )}
            <strong aria-current="page" title={about.name}>{about.name}</strong>
          </nav>
        )}
        {/* Ways elsewhere, as buttons rather than text links ("I'm not a big fan of the text links in the top right");
            in a narrow window only their icons, each still named. */}
        <span className="uv-bar__end">
          <ThemeButton id={universeId} storyId={storyId} mode={appearance} setMode={next => {
            setAppearance(next);
            document.documentElement.dataset.editorialAppearance = next;
            try { localStorage.setItem('editorial.appearance', next); } catch { /* session only */ }
          }} />
          <Link className="editorial-button editorial-button--ghost" to={inspirationPath(universeId, backgroundOf(universeId) ?? undefined)} state={{ from: here.pathname }} title="Inspiration">
            <FontAwesomeIcon icon={faPanorama} aria-hidden="true" /><span className="uv-bar__label">Inspiration</span>
          </Link>
          {/* In Contesora Desk, its settings, from here too ("there was no way in from the new universe view"):
              Desk catches this address and shows them over the app, as it does the sidebar's link. */}
          {DESK_BUILD && (
            <a className="editorial-button editorial-button--ghost" href="/desk/open-settings" title="Desk settings">
              <FontAwesomeIcon icon={faGear} aria-hidden="true" /><span className="uv-bar__label">Desk settings</span>
            </a>
          )}
        </span>
      </header>
      <div className="uv-body" ref={body} style={{ '--uv-tree': px(sizes.tree), '--uv-panel': px(sizes[panelKey]), '--uv-panel-tall': px(sizes.panelTall) } as CSSProperties}>
        <UniverseTree tree={tree.data} universeId={universeId} current={kind && itemId ? { kind, id: itemId } : null} around={around}
          onNew={(m) => { setNotMade(''); setMaking(m); }} onNewWork={(ask) => { setNotMade(''); setWorking(ask); }} />
        <Splitter label="Resize the tree" between="columns" className="uv-splitter--tree" value={sizes.tree ?? 272} min={200} max={treeMost}
          measure={() => body.current?.querySelector('.uv-nav')?.getBoundingClientRect().width ?? 272}
          fromPointer={(e) => e.clientX - (body.current?.getBoundingClientRect().left ?? 0)}
          onShow={(n) => body.current?.style.setProperty('--uv-tree', `${n}px`)} onKeep={(n) => keepSize('tree', n)}
          onReset={() => { body.current?.style.removeProperty('--uv-tree'); keepSize('tree', undefined); }} />
        <Splitter label="Resize the panel" between="columns" className="uv-splitter--panel" reversed value={sizes[panelKey] ?? (zoomed ? 320 : 416)} min={260} max={panelMost}
          measure={() => body.current?.querySelector('.uv-focus')?.getBoundingClientRect().width ?? 320}
          fromPointer={(e) => (body.current?.getBoundingClientRect().right ?? 0) - e.clientX}
          onShow={(n) => body.current?.style.setProperty('--uv-panel', `${n}px`)} onKeep={(n) => keepSize(panelKey, n)}
          onReset={() => { body.current?.style.removeProperty('--uv-panel'); keepSize(panelKey, undefined); }} />
        {!under && <Splitter label="Resize the panel" between="rows" className="uv-splitter--paneltall" value={sizes.panelTall ?? 200} min={96} max={Math.round(window.innerHeight * 0.6)}
          measure={() => body.current?.querySelector('.uv-focus')?.getBoundingClientRect().height ?? 200}
          fromPointer={(e) => e.clientY - (body.current?.querySelector('.uv-focus')?.getBoundingClientRect().top ?? 0)}
          onShow={(n) => body.current?.style.setProperty('--uv-panel-tall', `${n}px`)} onKeep={(n) => keepSize('panelTall', n)}
          onReset={() => { body.current?.style.removeProperty('--uv-panel-tall'); keepSize('panelTall', undefined); }} />}
        <main ref={main} className={`uv-main${kind === 'story' ? ' uv-main--story' : !kind ? ' uv-main--universe' : mapShown || timeline || cast || belief || politics || works ? ' uv-main--map' : ''}${unwritten ? ' uv-main--unwritten' : zoomed && sizes.conv ? ' uv-main--sized' : ''}${!kind && backdrop ? ' uv-main--backdrop' : ''}`}
          style={{ '--uv-conv': px(sizes.conv) } as CSSProperties}>
          {/* Something that was to be made and was not, said where the author is looking, until they put it away. */}
          {notMade && (
            <p className="uv-alert" role="alert">
              {notMade} <button type="button" className="editorial-link" onClick={() => setNotMade('')}>Dismiss</button>
            </p>
          )}
          {!kind && backdrop && <Drift universeId={universeId} picture={backdrop} fit="cover" className="uv-main__backdrop" />}
          {!kind && <div className="uv-main__shelf"><StoryShelf universeId={universeId} stories={tree.data.stories} size="large" /></div>}
          {kind === 'story' && item.data && (
            <StoryMovement universeId={universeId} story={item.data} stories={tree.data.stories} picked={pickedHere}
              onOpenChapter={openChapter} onOpenThread={(id, name) => openBeside({ kind: 'character', id, name }, hereKey)}
              kept={keptHere} onKept={onKept} layers={layers} onLayers={setLayers} onPickChapter={pickChapter} />
          )}
          {mapShown && (
            <PlaceMap of={mapOf} maps={maps} shown={mapShown} onShow={(id) => setMapChosen({ at: hereKey, id })}
              chosen={besideHere?.kind === 'place' ? besideHere.id : null} onChoose={chooseOnMap}
              onGoIn={(id) => {
                // Going into a place that holds nothing, with no map of its own, is asking for what is not there yet:
                // the way to start a place inside it comes up ("they should get to the location creation dialog").
                const pin = mapShown.pins.find((p) => p.id === id);
                if (pin && pin.inside === 0 && !pin.hasMap) startInside('place', pin);
                else navigate(viewPath(universeId, 'place', id));
              }} />
          )}
          {timeline && item.data && (
            <TimeLine of={kind === 'timeline' ? tree.data.universe.title : item.data.name} timeline={timeline}
              chosen={besideHere?.kind === 'event' ? besideHere.id : null} onChoose={chooseOnTimeline}
              onGoIn={(id) => {
                // The same for an event that holds nothing: the way to start one inside it.
                const event = [...timeline.events, ...timeline.undated].find((e) => e.id === id);
                if (event && event.inside === 0) startInside('event', event);
                else navigate(viewPath(universeId, 'event', id));
              }} />
          )}
          {belief && (
            <BeliefPage belief={belief} chosen={besideHere} onChoose={chooseBeside} onGoIn={(ref) => navigate(viewPath(universeId, ref.kind, ref.id))}
              onNew={() => { setNotMade(''); setMaking({ kind: 'religion' }); }} />
          )}
          {politics && (
            <PoliticsPage politics={politics} chosen={besideHere} onChoose={chooseBeside} onGoIn={(ref) => navigate(viewPath(universeId, ref.kind, ref.id))} />
          )}
          {works && (
            <WorksPage works={works} chosen={besideHere} onChoose={chooseBeside} onGoIn={(ref) => navigate(viewPath(universeId, ref.kind, ref.id))}
              onNew={(from) => { setNotMade(''); setWorking(from ? { way: 'adapt', from: { id: from.id, title: from.title, type: from.type } } : { way: 'scratch' }); }} />
          )}
          {cast && (
            <CastPage universeId={universeId} of={tree.data.universe.title} cast={cast}
              chosen={besideHere?.kind === 'character' ? besideHere.id : null} onChoose={chooseOnCast}
              onGoIn={(id) => navigate(viewPath(universeId, 'character', id))} />
          )}
          {under && (
            <>
              <Splitter label="Resize the details" between="rows" className="uv-splitter--under" value={sizes.panelTall ?? 240} min={96} max={Math.round(window.innerHeight * 0.6)}
                measure={() => main.current?.querySelector(':scope > .uv-focus')?.getBoundingClientRect().height ?? 240}
                fromPointer={(e) => (main.current?.querySelector(':scope > .uv-focus')?.getBoundingClientRect().bottom ?? 0) - e.clientY}
                onShow={(n) => body.current?.style.setProperty('--uv-panel-tall', `${n}px`)} onKeep={(n) => keepSize('panelTall', n)}
                onReset={() => { body.current?.style.removeProperty('--uv-panel-tall'); keepSize('panelTall', undefined); }} />
              {panel}
            </>
          )}
          {zoomed && !unwritten && (
            <Splitter label="Resize the conversation" between="rows" className="uv-splitter--conv" value={sizes.conv ?? 240} min={160} max={Math.round(window.innerHeight * 0.7)}
              measure={() => main.current?.querySelector('.uv-conversation')?.getBoundingClientRect().height ?? 240}
              fromPointer={(e) => (main.current?.getBoundingClientRect().bottom ?? 0) - e.clientY}
              onShow={(n) => { main.current?.classList.add('uv-main--sized'); main.current?.style.setProperty('--uv-conv', `${n}px`); }}
              onKeep={(n) => keepSize('conv', n)}
              onReset={() => { main.current?.classList.remove('uv-main--sized'); main.current?.style.removeProperty('--uv-conv'); keepSize('conv', undefined); }} />
          )}
          <ViewConversation key={universeId} universeId={universeId} about={about} onChanged={item.retry} onThread={setThread} onOpen={openBeside}
            // Something just made by describing it: what was written goes to the collaborator as the first thing
            // said about it, once, and the address lets go of it so coming back does not ask again.
            ask={asking && kind && itemId ? { kind, id: itemId, text: asking } : null}
            onAsked={() => navigate(here.pathname, { replace: true })} />
        </main>
        {!under && panel}
      </div>
      {/* Inside the page's own element, so the dialog wears the application's classes and this universe's theme:
          a dialog goes to the top layer, but it still takes its look from where it sits in the page. */}
      {/* A story, or a telling of one: the old Works page's own dialog (components/ViewNewWork.tsx). */}
      <ViewNewWork universeId={universeId} working={working} sources={sources} onDone={() => setWorking(null)} onFailed={setNotMade}
        onMade={(id, brief) => {
          tree.retry();
          item.retry();
          navigate(viewPath(universeId, 'story', id), brief
            ? { state: { ask: `I have just started this story. Here is what I have in mind for it; help me shape it, starting with what it is about. ${brief}` } } : undefined);
        }} />
      <ViewNew universeId={universeId} making={making} names={names} onDone={() => setMaking(null)} onFailed={setNotMade}
        onMade={(made, brief) => {
          tree.retry();
          navigate(viewPath(universeId, made.kind, made.id), brief ? { state: { ask: `Draft every field of this record from what I have in mind, as changes for me to keep. ${brief}` } } : undefined);
        }} />
    </div>
    </div>
    </ViewNamesContext.Provider>
    </PreviewArt.Provider>
  );
}
