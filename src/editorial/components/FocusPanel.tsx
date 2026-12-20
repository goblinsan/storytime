import { Fragment, useContext, useEffect, useState, type ReactNode } from 'react';
import { PreviewArt } from '../looks/art';
import { Link } from 'react-router-dom';
import { editorialApi, type StoryMovement, type StoryPlan, type ViewAnswer, type ViewCast, type ViewItem, type ViewMap, type ViewRef, type ViewTimeline } from '../api';
import { NOTHING_DRAWN, namesIn, runOn, type ChartView, type PickedChapter } from '../storyChart';
import { mediaUrl } from '../mediaUrl';
import { viewPath } from '../paths';
import type { ViewTurn } from '../viewThread';
import { KIND_WORD, shortName } from '../viewWords';
import { AboutPlace } from './Found';
import InView from './InView';
import StructureBeats from './StructureBeats';

/**
 * The focus beside the conversation (docs/story-shaping-intent.md, "The focus
 * beside the conversation"): whatever is in view, in a panel to the right, with
 * two views of it and a switch between them. "The record" is its record as it
 * reads. "For your question" is arranged around the latest answer about it:
 * the records the answer drew on come first, each opening in place, then its
 * other ties, what of its record the answer quoted, the others who share its
 * name, and the rest of the record a tap away.
 *
 * Choosing something new opens its record. A new answer about it moves the
 * panel to the arranged view, unless the author chose the record, in which case
 * it stays and the switch marks that there is something new. Nothing moves
 * while the author reads.
 *
 * A story zoomed out has a third view, and opens on it: "On the chart", what
 * the drawing in the middle shows, in words, for the layers switched on (the
 * story arc, each character's arc, the turning points, the themes), with what
 * is not shaped yet and the continuity questions (2026-10-19: "the right hand
 * panel should be where I can see the details of any of the context
 * information being viewed in the main panel"). The structure the story
 * follows leads it: the pattern in order, with the chapter that carries each
 * beat, set here. A story with a structure and no chapters yet has that alone.
 *
 * A place with a map has the same, and opens on it: "On the map", the places
 * the drawing marks, in words, each opening beside.
 */

interface Props {
  universeId: string;
  universeTitle: string;
  item: ViewItem | null;
  thread: ViewTurn[];
  /** A chapter chosen on a story's movement: shown here instead, until the author goes back to the story. */
  picked?: PickedChapter | null;
  onUnpick?: () => void;
  /** What the drawing of a story zoomed out shows, for "On the chart"; null when there is none. */
  chart?: ChartView | null;
  onPickChapter?: (chapter: number) => void;
  /** The story as kept, after something about it was set from here (a beat of its structure placed on a chapter). */
  onKept?: (storyId: string, kept: StoryMovement) => void;
  /** A record opened beside: by an answer about it ("where did Mara live?") or a name chosen on the drawing. */
  beside?: ViewRef | null;
  onCloseBeside?: () => void;
  /** Opens a record beside, from a name in the panel. */
  onOpenBeside?: (ref: ViewRef) => void;
  /** The map drawn in the middle, for "On the map"; null when there is none. */
  map?: { of: string; map: ViewMap } | null;
  /** The timeline drawn in the middle, for "On the timeline"; null when there is none. */
  timeline?: ViewTimeline | null;
  /** The cast shown in the middle, for "The houses"; null when Characters as a whole is not in view. */
  cast?: ViewCast | null;
  /** Something was changed from a record shown here (where a creature is found, a technology's shelf): read it again. */
  onChanged?: () => void;
  /**
   * The panel sits under what is drawn in the middle (a narrow window). There a page of the universe as a whole
   * (the timeline, the cast, belief, politics) does not repeat its own name, which the bar already says, and
   * shows nothing at all when it has nothing to list.
   */
  under?: boolean;
}

type Mode = 'question' | 'record' | 'chart' | 'map' | 'timeline' | 'cast';
/** The kinds in view that are a page of the universe as a whole, with no record of their own. */
const PAGES = new Set(['timeline', 'cast', 'religions', 'politics', 'works']);
type Answer = Extract<ViewTurn, { role: 'agent' }>;

/** The latest answer about the thing in view, where it is, and the question it answered. */
function latestAbout(thread: ViewTurn[], kind: string, id: string): { at: number; answer: Answer; question: string } | null {
  for (let i = thread.length - 1; i >= 0; i -= 1) {
    const t = thread[i];
    if (t.role === 'agent' && t.about?.kind === kind && t.about.id === id) {
      const asked = thread.slice(0, i).reverse().find((x) => x.role === 'author');
      return { at: i, answer: t, question: asked?.role === 'author' ? asked.text : '' };
    }
  }
  return null;
}

/** A character's first name, as prose calls them (and as others may share it). */
const firstName = (name: string) => name.replace(/^(Lord|Lady|Sir|Captain|Commander)\s+/i, '').split(/\s+/)[0];
const clip = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
const firstSentence = (text: string) => clip((text.replace(/\s+/g, ' ').trim().match(/^.+?[.!?](?=\s|$)/)?.[0] ?? text).trim(), 220);

/** The phrases an answer quotes, long enough to find again in the record. */
const quotesIn = (answer: ViewAnswer) => [...`${answer.written} ${answer.new}`.matchAll(/[“"]([^”"]{12,})[”"]/g)].map((m) => m[1].trim());

/** A passage with the phrases it was quoted for marked. */
function marked(text: string, phrases: string[]): ReactNode {
  const lower = text.toLowerCase();
  const spans = phrases.flatMap((p) => {
    const at = lower.indexOf(p.toLowerCase());
    return at >= 0 ? [[at, at + p.length] as const] : [];
  }).sort((a, b) => a[0] - b[0]);
  const out: ReactNode[] = [];
  let from = 0;
  for (const [a, b] of spans) {
    if (a < from) continue;
    out.push(text.slice(from, a), <mark key={a} className="uv-quote">{text.slice(a, b)}</mark>);
    from = b;
  }
  out.push(text.slice(from));
  return out;
}

export default function FocusPanel({ universeId, universeTitle, item, thread, picked = null, onUnpick, chart = null, onPickChapter, onKept, beside = null, onCloseBeside, onOpenBeside, map = null, timeline = null, cast = null, onChanged, under = false }: Props) {
  const key = item ? `${item.kind}:${item.id}` : 'universe';
  const art = useContext(PreviewArt);
  const latest = item ? latestAbout(thread, item.kind, item.id) : null;
  const at = latest?.at ?? -1;
  // What the panel shows follows the author: new things open as their record; a new
  // answer arranges it, unless the author is holding the record. Kept as state, and
  // moved on here when the thing in view or its latest answer changes.
  // Until the author chooses, a story with a drawing or a place with a map opens on what the drawing shows, anything else on its record.
  const [track, setTrack] = useState({ key, at, mode: null as Mode | null, held: false, fresh: false });
  let view = track;
  if (track.key !== key) {
    view = { key, at, mode: null, held: false, fresh: false };
    setTrack(view);
  } else if (track.at !== at) {
    view = track.held ? { ...track, at, fresh: at >= 0 } : { ...track, at, mode: at >= 0 ? 'question' : null };
    setTrack(view);
  }
  // A story with a structure and no chapters yet has no drawing to open on: its record (its seed, what is decided)
  // is what is being worked on, and the structure is a view to turn to.
  // A telling opens on its record too: what it is a telling of, and what in it is its own, come before the pattern.
  const mode: Mode = view.mode ?? (chart && chart.chapters.length && !item?.telling ? 'chart' : map ? 'map' : timeline ? 'timeline' : cast ? 'cast' : 'record');
  const choose = (next: Mode) => setTrack((t) => ({ ...t, mode: next, held: next !== 'question', fresh: next === 'question' ? false : t.fresh }));

  if (beside) return <BesidePanel key={`${beside.kind}:${beside.id}`} universeId={universeId} at={beside} onClose={onCloseBeside} onChanged={onChanged} />;
  if (picked) return <PickedPanel universeId={universeId} picked={picked} onUnpick={onUnpick} onOpenBeside={onOpenBeside} />;

  if (!item) {
    const image = art.find(a => a.subject?.type === 'universe');
    return (
      <aside className="uv-focus" aria-label={universeTitle}>
        {image && <img key={image.id} className="look-world" alt="" src={mediaUrl(image.url)} width={image.width ?? undefined} height={image.height ?? undefined} onError={e => { e.currentTarget.hidden = true; }} />}
        <header className="uv-focus__head">
          <div className="uv-focus__who"><span className="uv-kind">Universe</span><h1 className="uv-focus__title">{universeTitle}</h1></div>
        </header>
        <p className="uv-focus__hint">Choose anything in the universe to put it here, or ask about it in the conversation.</p>
      </aside>
    );
  }

  const arranged = mode === 'question' && latest;
  // A page of the universe as a whole (the timeline, the cast, belief, politics) is not a record.
  const hasRecord = Boolean(item) && !PAGES.has(item!.kind);
  // How many ways the panel can show what is in view: the switch is only for choosing between them.
  const ways = [chart, map, timeline, cast, latest, hasRecord].filter(Boolean).length;
  const picture = item.pictures?.[0];
  // Under the drawing, a page with nothing of its own to list (nothing asked, nothing chosen) takes no room.
  if (under && !hasRecord && ways === 0) return null;
  return (
    <aside className="uv-focus" aria-label={`In view: ${item.name}`}>
      {!(under && !hasRecord) && (
      <header className="uv-focus__head">
        {arranged && picture ? <img className="uv-focus__thumb" src={mediaUrl(picture.url)} alt="" /> : null}
        <div className="uv-focus__who">
          <span className="uv-kind">
            {item.telling ? 'Telling' : KIND_WORD[item.kind] ?? item.kind}
            {item.detail && item.detail.toLowerCase() !== (KIND_WORD[item.kind] ?? item.kind).toLowerCase()
              ? <span className="uv-kind__detail"> · {item.detail.replace(/_/g, ' ')}</span> : null}
          </span>
          <h1 className="uv-focus__title">{item.name}</h1>
        </div>
      </header>
      )}
      {/* A switch is a choice between ways of seeing: with only one way there is nothing to choose, so it is
          not shown ("On the timeline" used to stand there alone). */}
      {ways > 1 ? (
        <div className="uv-focus__switch" role="group" aria-label="How this panel shows it">
          {chart && (
            // With no chapters there is no chart yet: what this view holds then is the structure the story follows.
            <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={mode === 'chart'} onClick={() => choose('chart')}>{chart.chapters.length ? 'On the chart' : 'Its structure'}</button>
          )}
          {map && (
            <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={mode === 'map'} onClick={() => choose('map')}>On the map</button>
          )}
          {timeline && (
            <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={mode === 'timeline'} onClick={() => choose('timeline')}>On the timeline</button>
          )}
          {cast && (
            <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={mode === 'cast'} onClick={() => choose('cast')}>The houses</button>
          )}
          {latest && (
            <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={mode === 'question'} onClick={() => choose('question')}>
              For your question
              {view.fresh && mode !== 'question' ? <><span className="uv-focus__fresh" aria-hidden="true" /><span className="uv-hidden">, a new answer</span></> : null}
            </button>
          )}
          {hasRecord && (
            <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={mode === 'record'} onClick={() => choose('record')}>The record</button>
          )}
        </div>
      ) : ways === 1 && hasRecord ? (
        <p className="uv-focus__hint">Ask about it, and this panel also arranges itself around your question.</p>
      ) : null}
      <div className="uv-focus__body">
        {arranged
          ? <Arranged key={latest.at} universeId={universeId} item={item} answer={latest.answer} question={latest.question} onRecord={() => choose('record')} />
          : mode === 'chart' && chart ? <OnTheChart universeId={universeId} chart={chart} plan={item.plan ?? null} onPickChapter={onPickChapter} onOpenBeside={onOpenBeside} onKept={onKept} />
            : mode === 'map' && map ? (
              <>
                {/* Beside a place's map too, and before the map's own words: who rules it and what is found there
                    are on no map, so they are what the panel has to add. The same block the record leads with. */}
                {item.kind === 'place' && <div className="uv-arranged uv-arranged--before"><AboutPlace universeId={universeId} place={item} onChanged={onChanged} /></div>}
                <OnTheMap of={map.of} map={map.map} onOpenBeside={onOpenBeside} />
              </>
            )
              : mode === 'timeline' && timeline ? <OnTheTimeline timeline={timeline} onOpenBeside={onOpenBeside} />
                : mode === 'cast' && cast ? <TheHouses cast={cast} onOpenBeside={onOpenBeside} />
              : hasRecord ? <InView item={item} universeId={universeId} onChanged={onChanged} />
                // A page of the universe (Religions, Politics) has no record of its own: what it shows is in the middle.
                : <p className="uv-focus__hint">Choose a name on the page to open its details here.</p>}
      </div>
    </aside>
  );
}

/**
 * What the drawing shows, in words, for the layers switched on: the story arc (its question and where the
 * stakes stand), each character's arc switched on, the turning points and the themes; then what is not
 * shaped yet and the continuity questions. A chapter named here opens like one chosen on the drawing.
 */
function OnTheChart({ universeId, chart, plan, onPickChapter, onOpenBeside, onKept }: {
  universeId: string; chart: ChartView; plan: StoryPlan | null; onPickChapter?: (chapter: number) => void; onOpenBeside?: (ref: ViewRef) => void;
  onKept?: (storyId: string, kept: StoryMovement) => void;
}) {
  const { layers, chapters } = chart;
  // The acts of the story's own plan that are drawn: the ones a chapter is placed in, while their layer is on.
  const acts = layers.acts ? (plan?.acts ?? []).filter((a) => a.chapters.length > 0) : [];
  // A structure chosen with its beats switched off is still said here, or it would show nowhere.
  const hidden = chart.structure && !layers.structure && chapters.length > 0 ? chart.structure : null;
  // A story with a structure and nothing drawn yet has the structure alone to read here.
  const movement = chart.movement ?? NOTHING_DRAWN;
  // The structure's beats are a layer of the drawing; with no chapters there is no drawing to switch them off on.
  const structure = chart.structure && (layers.structure || !chapters.length) ? chart.structure : null;
  const tint = new Map(movement.threads.map((t, k) => [t.name, (k % 6) + 1]));
  const names = namesIn(movement);
  const arcs = movement.arcs.filter((a) => layers.arcs.includes(a.thread));
  const titled = (n: number) => chapters.find((c) => c.number === n)?.title.replace(/^Chapter \d+:\s*/i, '') ?? '';
  const chapter = (n: number) => (onPickChapter
    ? <button type="button" className="editorial-link" onClick={() => onPickChapter(n)}>Chapter {n}</button>
    : <>Chapter {n}</>);
  const stakes = movement.tension;
  const highest = stakes.indexOf(Math.max(...stakes)) + 1;
  const lowest = stakes.indexOf(Math.min(...stakes)) + 1;
  const swatch = (thread: string) => <span className={`uv-story__swatch uv-story__swatch--${tint.get(thread) ?? 1}`} aria-hidden="true" />;
  const storyArc = layers.story && Boolean(chart.movement);
  const shown = Boolean(structure) || Boolean(hidden) || acts.length > 0 || storyArc || arcs.length > 0 || (layers.turns && movement.turns.length > 0) || (layers.themes && movement.themes.length > 0);
  return (
    <div className="uv-arranged">
      {/* The plan's acts, as the drawing shows them: each with what it does, its beats and the chapters placed in it. */}
      {acts.length > 0 && plan && (
        <section className="uv-section">
          <h2 className="uv-section__label">Its plan</h2>
          <p className="uv-arranged__field"><span className="uv-arranged__name">{plan.title}</span></p>
          {/* Set out as the structure's parts are: side by side where the panel is wide, one under another where it is not. */}
          <div className="uv-beats__parts">
          {acts.map((act) => (
            <div key={act.id} className="uv-beats__part">
              <h3 className="uv-beats__parthead">Act {act.number}{act.title ? `: ${act.title}` : ''}</h3>
              <p className="uv-beats__aside">
                {act.chapters.length === 1 ? 'Chapter ' : 'Chapters '}
                {act.chapters.map((n, i) => (
                  <span key={n}>{i > 0 && ', '}{onPickChapter ? <button type="button" className="editorial-link" onClick={() => onPickChapter(n)}>{n}</button> : n}</span>
                ))}
              </p>
              {act.summary && <p className="uv-beats__what">{act.summary}</p>}
              {act.beats.length > 0 && <ul className="uv-bullets uv-beats__what">{act.beats.map((b) => <li key={b}>{b}</li>)}</ul>}
            </div>
          ))}
          </div>
          <p className="uv-arranged__field uv-muted">Its throughline, what is kept out of it, and the act each chapter sits in are in its record.</p>
        </section>
      )}
      {hidden && (
        <section className="uv-section">
          <h2 className="uv-section__label">Structure</h2>
          <p className="uv-arranged__field">
            <span className="uv-arranged__name">{hidden.name}</span>{' '}
            {hidden.beats.filter((b) => b.chapter !== null).length} of its {hidden.beats.length} beats placed.
          </p>
          <p className="uv-arranged__field uv-muted">Its beats are switched off above the drawing. Switch on Beats to see them and to place them.</p>
        </section>
      )}
      {structure && (
        <StructureBeats universeId={universeId} storyId={chart.storyId} structure={structure} chapters={chapters}
          onKept={(kept) => onKept?.(chart.storyId, kept)} onPickChapter={onPickChapter} />
      )}
      {storyArc && (
        <section className="uv-section">
          <h2 className="uv-section__label">Story arc</h2>
          {movement.question && <p className="uv-arranged__field"><span className="uv-arranged__name">The story's question:</span> {movement.question}</p>}
          {stakes.length > 1 && (
            <p className="uv-arranged__field">
              The stakes stand highest in {chapter(highest)} ({titled(highest)}) and lowest in {chapter(lowest)} ({titled(lowest)}).
            </p>
          )}
        </section>
      )}
      {arcs.map((a) => (
        <section key={a.thread} className="uv-section">
          <h2 className="uv-section__label">{swatch(a.thread)} {shortName(a.thread)}&rsquo;s arc</h2>
          {(() => {
            const who = movement.threads.find((t) => t.name === a.thread);
            return who?.character && onOpenBeside
              ? <button type="button" className="editorial-link uv-arranged__who" onClick={() => onOpenBeside({ kind: 'character', id: who.character!, name: who.name })}>Open {who.name} beside</button>
              : null;
          })()}
          {a.believes && <p className="uv-arranged__field"><span className="uv-arranged__name">Believes</span> {runOn(a.believes, names)}.</p>}
          {a.breaks && (
            <p className="uv-arranged__field">
              <span className="uv-arranged__name">
                <svg className="uv-story__glyph" viewBox="0 0 12 12" aria-hidden="true">
                  <rect className={`uv-mv__break uv-mv__s${tint.get(a.thread) ?? 1}`} x="2.5" y="2.5" width="7" height="7" transform="rotate(45 6 6)" />
                </svg>
                Breaks
              </span>
              {' '}in {chapter(a.breaks.chapter)}: {runOn(a.breaks.text, names)}.
            </p>
          )}
          {a.becomes && <p className="uv-arranged__field"><span className="uv-arranged__name">Becomes</span> {runOn(a.becomes, names)}.</p>}
        </section>
      ))}
      {layers.turns && movement.turns.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">Turning points</h2>
          {[...movement.turns].sort((x, y) => x.chapter - y.chapter).map((t) => (
            <p key={`${t.chapter}:${t.thread}:${t.label}`} className="uv-arranged__field">
              {chapter(t.chapter)}{' '}<span className="uv-arranged__name">{t.label}</span> <span className="uv-arranged__label">({shortName(t.thread)})</span> {t.note}
            </p>
          ))}
        </section>
      )}
      {layers.themes && movement.themes.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">Themes</h2>
          <ul className="uv-story__themes uv-story__themes--stacked">
            {movement.themes.map((t) => (
              <li key={`${t.name}:${t.thread}`} className="uv-story__theme">
                {swatch(t.thread)}{t.name} <span className="uv-story__aside">({shortName(t.thread)}, chapters {t.from} to {t.to})</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!shown && <p className="uv-arranged__field uv-muted">Switch on a layer above the drawing to read what it marks here.</p>}
      {movement.unshaped.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">Not shaped yet</h2>
          <ul className="uv-story__list">{movement.unshaped.map((u) => <li key={u.question} className="uv-arranged__field">{u.question}</li>)}</ul>
        </section>
      )}
      {movement.flags.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">Continuity questions</h2>
          {movement.flags.map((f) => <p key={`${f.chapter}:${f.text}`} className="uv-arranged__field">{chapter(f.chapter)}: {f.text}</p>)}
        </section>
      )}
    </div>
  );
}

/**
 * What the map in the middle marks, in words: each place on it, what kind of place it is and what it is in a
 * line, and whether there is further to step down; then the places inside that are on no map yet. A name
 * opens that place beside, as choosing its mark does.
 */
function OnTheMap({ of, map, onOpenBeside }: { of: string; map: ViewMap; onOpenBeside?: (ref: ViewRef) => void }) {
  const open = (p: { id: string; name: string }) => (onOpenBeside
    ? <button type="button" className="editorial-link" onClick={() => onOpenBeside({ kind: 'place', id: p.id, name: p.name })}>{p.name}</button>
    : <span className="uv-arranged__name">{p.name}</span>);
  // What else there is to know about a mark, as one sentence: how far down it goes, and whether anyone chose its spot.
  const more = (p: ViewMap['pins'][number]) => {
    const said = [
      p.inside ? `${p.inside} ${p.inside === 1 ? 'place' : 'places'} inside` : '',
      p.hasMap ? 'a map of its own' : '',
      p.guessed ? 'a suggested position' : '',
    ].filter(Boolean).join(', ');
    return said ? `${said[0].toUpperCase()}${said.slice(1)}.` : '';
  };
  return (
    <div className="uv-arranged">
      {map.purpose && <p className="uv-arranged__field">{map.purpose}</p>}
      <section className="uv-section">
        <h2 className="uv-section__label">Marked on it</h2>
        {map.pins.length === 0 && <p className="uv-arranged__field uv-muted">Nothing is marked on this map of {of} yet.</p>}
        {map.pins.map((p) => (
          <p key={p.id} className="uv-arranged__field">
            {open(p)}
            {p.detail ? <span className="uv-arranged__label"> ({p.detail})</span> : null}
            {p.summary ? <> {p.summary}</> : null}
            {more(p) ? <span className="uv-arranged__label"> {more(p)}</span> : null}
          </p>
        ))}
      </section>
      {map.off.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">Inside it, on no map yet</h2>
          {map.off.map((p) => (
            <p key={p.id} className="uv-arranged__field">{open(p)}{p.detail ? <span className="uv-arranged__label"> ({p.detail})</span> : null}</p>
          ))}
        </section>
      )}
    </div>
  );
}

/**
 * What the timeline in the middle shows, in words and in the order things happened: each event with when it was,
 * what it was in a line, and how many events it holds; then the ones with no year. A name opens that event beside,
 * as choosing it on the line does.
 */
function OnTheTimeline({ timeline, onOpenBeside }: { timeline: ViewTimeline; onOpenBeside?: (ref: ViewRef) => void }) {
  const open = (e: { id: string; name: string }) => (onOpenBeside
    ? <button type="button" className="editorial-link" onClick={() => onOpenBeside({ kind: 'event', id: e.id, name: e.name })}>{e.name}</button>
    : <span className="uv-arranged__name">{e.name}</span>);
  const when = (e: ViewTimeline['events'][number]) => (e.from === null ? '' : e.to !== null && e.to > e.from ? `${e.from} to ${e.to}` : String(e.from));
  const row = (e: ViewTimeline['events'][number]) => (
    <p key={e.id} className="uv-arranged__field">
      {when(e) ? <span className="uv-arranged__label">{when(e)} </span> : null}
      {open(e)}
      {e.summary ? <> {e.summary}</> : null}
      {e.inside ? <span className="uv-arranged__label"> Holds {e.inside} {e.inside === 1 ? 'event' : 'events'}.</span> : null}
    </p>
  );
  return (
    <div className="uv-arranged">
      <section className="uv-section">
        <h2 className="uv-section__label">In order</h2>
        {timeline.events.length === 0 && <p className="uv-arranged__field uv-muted">Nothing here has a year yet.</p>}
        {timeline.unordered && timeline.unordered.length > 0 && (
          <p className="uv-arranged__field uv-muted">Within {timeline.unordered.join(' and ')} the order is not recorded; those are by name.</p>
        )}
        {timeline.events.map(row)}
      </section>
      {timeline.undated.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">With no year yet</h2>
          {timeline.undated.map(row)}
        </section>
      )}
    </div>
  );
}

/**
 * The cast in the middle, counted: each house with how many belong to it, the years it runs over and who of the
 * main characters is of it; then the people of no house. A name opens that character beside, as choosing them on
 * the page does.
 */
function TheHouses({ cast, onOpenBeside }: { cast: ViewCast; onOpenBeside?: (ref: ViewRef) => void }) {
  const open = (p: { id: string; name: string }) => (onOpenBeside
    ? <button type="button" className="editorial-link" onClick={() => onOpenBeside({ kind: 'character', id: p.id, name: p.name })}>{p.name}</button>
    : <span className="uv-arranged__name">{p.name}</span>);
  const years = (people: ViewCast['apart']) => {
    const all = people.flatMap((p) => [p.from, p.to]).filter((n): n is number => n !== null);
    return all.length ? `${Math.min(...all)} to ${Math.max(...all)}` : '';
  };
  const row = (id: string, name: string, people: ViewCast['apart']) => {
    const main = people.filter((p) => p.main);
    return (
      <p key={id} className="uv-arranged__field">
        <span className="uv-arranged__name">{name}</span>
        {' '}{people.length} {people.length === 1 ? 'person' : 'people'}{years(people) ? `, ${years(people)}` : ''}.
        {/* A name keeps its comma: left loose, the comma opened the next line when a name ended one. */}
        {main.length > 0 && <> Of the main characters: {main.map((p, i) => (
          <Fragment key={p.id}><span className="uv-arranged__one">{open(p)}{i < main.length - 1 ? ',' : '.'}</span>{' '}</Fragment>
        ))}</>}
      </p>
    );
  };
  return (
    <div className="uv-arranged">
      <section className="uv-section">
        <h2 className="uv-section__label">Houses</h2>
        {cast.houses.length === 0 && <p className="uv-arranged__field uv-muted">No houses yet: nobody shares a family name or a family tie.</p>}
        {cast.houses.map((h) => row(h.id, h.name, h.members))}
        {cast.apart.length > 0 && row('apart', 'Of no house', cast.apart)}
      </section>
    </div>
  );
}

/**
 * A record opened beside what the author is doing: by an answer about it ("where did Mara live?") or a name
 * chosen on the drawing. Its record, with Go to (it becomes the thing in view) and Close.
 */
function BesidePanel({ universeId, at, onClose, onChanged }: { universeId: string; at: ViewRef; onClose?: () => void; onChanged?: () => void }) {
  const [item, setItem] = useState<ViewItem | null>(null);
  const [failed, setFailed] = useState(false);
  // Read again when something is changed from the record shown here (where a creature is found, a shelf).
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    editorialApi.getViewItem(universeId, at.kind, at.id, stop.signal).then(setItem, () => { if (!stop.signal.aborted) setFailed(true); });
    return () => stop.abort();
  }, [universeId, at.kind, at.id, turn]);
  return (
    <aside className="uv-focus" aria-label={`Beside: ${at.name}`}>
      <header className="uv-focus__head">
        <div className="uv-focus__who">
          <span className="uv-kind">
            {KIND_WORD[at.kind] ?? at.kind}
            {item?.detail && item.detail.toLowerCase() !== (KIND_WORD[at.kind] ?? at.kind).toLowerCase()
              ? <span className="uv-kind__detail"> · {item.detail.replace(/_/g, ' ')}</span> : null}
          </span>
          <h1 className="uv-focus__title">{at.name}</h1>
          <span className="uv-focus__acts">
            <Link className="editorial-link" to={viewPath(universeId, at.kind, at.id)}>Go to {at.name}</Link>
            {onClose && <button type="button" className="editorial-link" onClick={onClose}>Close</button>}
          </span>
        </div>
      </header>
      <div className="uv-focus__body">
        {item ? <InView item={item} universeId={universeId} onChanged={() => { setTurn((n) => n + 1); onChanged?.(); }} />
          : <p className="uv-focus__hint">{failed ? 'It could not be opened. Go to it instead.' : 'Opening it'}</p>}
      </div>
    </aside>
  );
}

/** A chapter chosen on the movement: what turns in it, who is in it, its open questions, what happens. */
function PickedPanel({ universeId, picked, onUnpick, onOpenBeside }: { universeId: string; picked: PickedChapter; onUnpick?: () => void; onOpenBeside?: (ref: ViewRef) => void }) {
  const [chapter, setChapter] = useState<ViewItem | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    editorialApi.getViewItem(universeId, 'chapter', picked.chapter.id, stop.signal).then(setChapter, () => {});
    return () => stop.abort();
  }, [universeId, picked.chapter.id]);
  const title = picked.chapter.title.replace(/^Chapter \d+:\s*/i, '');
  return (
    <aside className="uv-focus" aria-label={`Chapter ${picked.chapter.number}: ${title}`}>
      <header className="uv-focus__head">
        <div className="uv-focus__who">
          <span className="uv-kind">Chapter {picked.chapter.number} · {picked.storyTitle}</span>
          <h1 className="uv-focus__title">{title}</h1>
          <span className="uv-focus__acts">
            <Link className="editorial-link" to={viewPath(universeId, 'chapter', picked.chapter.id)}>Go to chapter {picked.chapter.number}</Link>
            {onUnpick && <button type="button" className="editorial-link" onClick={onUnpick}>Back to the story</button>}
          </span>
        </div>
      </header>
      <div className="uv-focus__body">
        <div className="uv-arranged">
          {picked.turns.length > 0 && (
            <section className="uv-section">
              <h2 className="uv-section__label">What turns</h2>
              {picked.turns.map((t) => (
                <p key={`${t.thread}:${t.label}`} className="uv-arranged__field"><span className="uv-arranged__name">{t.label}</span> <span className="uv-arranged__label">({shortName(t.thread)})</span> {t.note}</p>
              ))}
            </section>
          )}
          {picked.beats.length > 0 && (
            <section className="uv-section">
              <h2 className="uv-section__label">{picked.structure ? `In ${picked.structure}, it carries` : 'It carries'}</h2>
              {picked.beats.map((b) => (
                <p key={b.name} className="uv-arranged__field"><span className="uv-arranged__name">{b.name}</span> {b.how || b.what}</p>
              ))}
            </section>
          )}
          {chapter?.act && (
            <section className="uv-section">
              <h2 className="uv-section__label">In its plan</h2>
              <p className="uv-arranged__field">{chapter.act}</p>
            </section>
          )}
          {picked.threads.length > 0 && (
            <section className="uv-section">
              <h2 className="uv-section__label">Who is in it</h2>
              <p className="uv-arranged__field">
                {picked.threads.map((t, n) => (
                  <span key={t.name}>
                    {n > 0 && ', '}
                    {t.character && onOpenBeside
                      ? <button type="button" className="editorial-link" onClick={() => onOpenBeside({ kind: 'character', id: t.character!, name: t.name })}>{t.name}</button>
                      : t.name}
                  </span>
                ))}
              </p>
            </section>
          )}
          {picked.flags.length > 0 && (
            <section className="uv-section">
              <h2 className="uv-section__label">Continuity questions</h2>
              {picked.flags.map((f) => <p key={f} className="uv-arranged__field">{f}</p>)}
            </section>
          )}
          {chapter?.summary && (
            <section className="uv-section">
              <h2 className="uv-section__label">What happens</h2>
              <p className="uv-arranged__field">{chapter.summary}</p>
            </section>
          )}
        </div>
      </div>
    </aside>
  );
}

interface ArrangedProps {
  universeId: string;
  item: ViewItem;
  answer: Answer;
  question: string;
  onRecord: () => void;
}

/** The panel arranged around one answer. */
function Arranged({ universeId, item, answer, question, onRecord }: ArrangedProps) {
  const others = answer.sources.filter((s) => !(s.kind === item.kind && s.id === item.id));
  const [loaded, setLoaded] = useState<Record<string, ViewItem | null>>({});
  const tieOf = new Map((item.ties ?? []).map((t) => [`${t.other.kind}:${t.other.id}`, t]));
  // A person the answer drew on with no tie to this one is the first worth opening.
  const untied = (s: ViewRef) => item.kind === 'character' && s.kind === 'character' && !tieOf.has(`${s.kind}:${s.id}`);
  const [open, setOpen] = useState<Set<string>>(() => new Set(others.filter(untied).slice(0, 1).map((s) => `${s.kind}:${s.id}`)));
  const [whole, setWhole] = useState<Set<string>>(() => new Set());

  // What the answer drew on, read once each, to say what it is and open it in place.
  useEffect(() => {
    const stop = new AbortController();
    for (const s of answer.sources) {
      if (s.kind === item.kind && s.id === item.id) continue;
      const k = `${s.kind}:${s.id}`;
      editorialApi.getViewItem(universeId, s.kind, s.id, stop.signal)
        .then((v) => setLoaded((m) => ({ ...m, [k]: v })), () => { if (!stop.signal.aborted) setLoaded((m) => ({ ...m, [k]: null })); });
    }
    return () => stop.abort();
  }, [universeId, answer.sources, item.kind, item.id]);

  const quoted = quotesIn(answer);
  const quotedFields = (item.written ?? []).filter((f) => quoted.some((q) => f.value.toLowerCase().includes(q.toLowerCase())));
  const restTies = (item.ties ?? []).filter((t) => !others.some((s) => s.kind === t.other.kind && s.id === t.other.id));
  const rest = (item.written ?? []).filter((f) => !quotedFields.includes(f));
  const flipIn = (set: Set<string>, k: string) => { const n = new Set(set); if (n.has(k)) n.delete(k); else n.add(k); return n; };
  const flip = (k: string) => setOpen((o) => flipIn(o, k));
  const relation = (s: ViewRef) => tieOf.get(`${s.kind}:${s.id}`)?.type.replace(/_/g, ' ') ?? null;

  return (
    <div className="uv-arranged">
      {question && <p className="uv-arranged__why">For “{clip(question, 110)}”</p>}

      {others.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">What the answer drew on</h2>
          <ul className="uv-arranged__list">
            {others.map((s) => {
              const k = `${s.kind}:${s.id}`;
              const v = loaded[k];
              // Opened in place: its first two parts (its role is already beside its name), all on request.
              const parts = (v?.written ?? []).filter((f) => f.label !== 'Role' && f.label !== 'Kind');
              const lead = parts.find((f) => f.label !== 'When')?.value ?? '';
              return (
                <li key={k} className="uv-arranged__row">
                  <span className="uv-arranged__name">{s.name}</span>
                  <span className="uv-arranged__rel">{relation(s) ?? (v?.detail || KIND_WORD[s.kind]?.toLowerCase() || '')}</span>
                  {untied(s) && <span className="uv-arranged__flag">no tie recorded</span>}
                  {v && lead && !open.has(k) && <p className="uv-arranged__summary">{firstSentence(lead)}</p>}
                  {open.has(k) && v && (
                    <div className="uv-arranged__open">
                      {(whole.has(k) ? parts : parts.slice(0, 2)).map((f) => (
                        <p key={f.label} className="uv-arranged__field"><span className="uv-arranged__label">{f.label}.</span> {f.value}</p>
                      ))}
                      {v.mentionedIn?.length ? <p className="uv-arranged__field"><span className="uv-arranged__label">Appears in</span> {v.mentionedIn.map((m) => m.title).join(', ')}</p> : null}
                      {parts.length > 2 && (
                        <button type="button" className="editorial-link" onClick={() => setWhole((w) => flipIn(w, k))}>
                          {whole.has(k) ? 'Show less' : `Show all of it (${parts.length} parts)`}
                        </button>
                      )}
                    </div>
                  )}
                  <span className="uv-arranged__acts">
                    {v && <button type="button" className="editorial-link" aria-expanded={open.has(k)} onClick={() => flip(k)}>{open.has(k) ? 'Close' : 'Open here'}</button>}
                    <Link className="editorial-link" to={viewPath(universeId, s.kind, s.id)}>Put in view</Link>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {restTies.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">Ties</h2>
          <ul className="uv-arranged__list">
            {restTies.map((t, n) => (
              <li key={`${t.other.kind}:${t.other.id}:${n}`} className="uv-arranged__row">
                <Link className="uv-arranged__name uv-arranged__name--link" to={viewPath(universeId, t.other.kind, t.other.id)}>{t.other.name}</Link>
                <span className="uv-arranged__rel">{t.type.replace(/_/g, ' ')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {quotedFields.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">What the record says that the answer quoted</h2>
          {quotedFields.map((f) => (
            <p key={f.label} className="uv-arranged__field"><span className="uv-arranged__label">{f.label}.</span> {marked(f.value, quoted)}</p>
          ))}
        </section>
      )}

      {item.namesakes && item.namesakes.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">Others called {firstName(item.name)}</h2>
          <ul className="uv-arranged__list">
            {item.namesakes.map((n) => (
              <li key={n.id} className="uv-arranged__row">
                <Link className="uv-arranged__name uv-arranged__name--link" to={viewPath(universeId, n.kind, n.id)}>{n.name}</Link>
                {n.detail && <span className="uv-arranged__rel">{n.detail}</span>}
                {n.summary && <p className="uv-arranged__summary">{n.summary}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {rest.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">The rest of the record</h2>
          <div className="uv-chips">
            {rest.map((f) => <button key={f.label} type="button" className="editorial-button editorial-button--secondary" onClick={onRecord}>{f.label}</button>)}
          </div>
        </section>
      )}
    </div>
  );
}
