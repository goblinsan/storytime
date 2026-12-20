import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { ViewMoment, ViewTimeline } from '../api';
import { layOut, numbered } from '../timeLine';

/**
 * The timeline, drawn, in the middle of the universe's new view above the
 * conversation ("I'd expect a timeline to be an actual visiable timeline"):
 * years run left to right, each event sits at its year, an event that holds
 * others is a span, empty stretches fold and a crowded year opens out in the
 * order things happened (src/editorial/timeLine.ts). It works like a place's
 * map and a story zoomed out: choosing an event opens it beside, a double
 * click goes into it, where what happened inside it is drawn in turn, and the
 * path at the top of the page steps back out. Events with no year are listed
 * under the drawing, so each can still be reached.
 */

interface Props {
  /** What this is the timeline of, in words: the universe's, or an event's name. */
  of: string;
  timeline: ViewTimeline;
  /** The event open beside, when it was chosen here. */
  chosen: string | null;
  onChoose: (event: { id: string; name: string }) => void;
  onGoIn: (eventId: string) => void;
}

/** How tall a row of names is, and the room under the line for the years. */
const MIN_ROW = 28;
const UNDER = 44;
const OVER = 8;

const when = (e: ViewMoment) => (e.from === null ? '' : e.to !== null && e.to > e.from ? `${e.from} to ${e.to}` : String(e.from));

export default function TimeLine({ of, timeline, chosen, onChoose, onGoIn }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [rowHeight, setRowHeight] = useState(MIN_ROW);
  const hasLabels = room > 0 && timeline.events.length > 0;
  useEffect(() => {
    const el = stage.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    // The same label becomes a taller touch target on narrow screens.
    const plate = el.querySelector<HTMLElement>('.uv-time__plate');
    const measure = () => {
      setRoom(el.clientWidth);
      setRowHeight(Math.max(MIN_ROW, (plate?.offsetHeight ?? 0) + 1));
    };
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    if (plate) watch.observe(plate);
    measure();
    return () => watch.disconnect();
  }, [hasLabels, timeline.events]);
  const dated = timeline.events;
  const drawn = useMemo(
    () => layOut(dated.map((e) => ({ id: e.id, name: e.name, from: e.from ?? 0, to: e.to ?? e.from ?? 0, inside: e.inside })), room),
    [dated, room],
  );
  const byId = new Map(dated.map((e) => [e.id, e]));
  const line = OVER + drawn.rows * rowHeight + rowHeight / 2;
  const chosenHere = [...dated, ...timeline.undated].find((e) => e.id === chosen) ?? null;
  const first = dated.length ? Math.min(...dated.map((e) => e.from ?? 0)) : null;
  const last = dated.length ? Math.max(...dated.map((e) => e.to ?? e.from ?? 0)) : null;
  const count = dated.length + timeline.undated.length;

  return (
    <section className="uv-time" aria-label={`The timeline of ${of}`}>
      <div className="uv-time__bar">
        <span className="uv-time__what">{of}</span>
        <span className="uv-time__count">
          {/* The list counts every event; the line draws the ones at this level. Saying how many lie inside them
              is what makes the two numbers agree ("28" beside "10"). */}
          {count} {count === 1 ? 'event' : 'events'}{timeline.more ? `, ${timeline.more} more inside ${count === 1 ? 'it' : 'them'}` : ''}{first !== null ? (first === last ? `, ${first}` : `, ${first} to ${last}`) : ''}
        </span>
      </div>
      <div className="uv-time__stage" ref={stage}>
        {hasLabels && (
          <div className="uv-time__sheet" style={{ width: `${drawn.wide}px`, height: `${line + UNDER}px` }}>
            <span className="uv-time__line" style={{ top: `${line}px` }} aria-hidden="true" />
            {drawn.folds.map((f) => (
              <span key={`fold-${f.x}`} className="uv-time__fold" style={{ left: `${f.x}px`, width: `${f.x2 - f.x}px`, top: `${line}px` }}>
                <span className="uv-time__skip">{f.years} years</span>
              </span>
            ))}
            {numbered(drawn.ticks).map((t) => (
              <span key={`year-${t.year}`} className="uv-time__year" style={{ left: `${t.x}px`, width: `${t.x2 - t.x}px`, top: `${line}px` }}>{t.year}</span>
            ))}
            {drawn.placed.map((p) => {
              const e = byId.get(p.id)!;
              const top = OVER + (drawn.rows - 1 - p.row) * rowHeight;
              return (
                <Fragment key={p.id}>
                  {/* The whole mark takes a press, not only the letters of its name: the bar, the dot and the plate all
                      choose the event, and a double click on any of them goes into it. The button inside the plate
                      is what the keyboard reaches; its press comes up through the plate. */}
                  {p.span && <span className="uv-time__span" style={{ left: `${p.x}px`, width: `${p.x2 - p.x}px`, top: `${line}px` }} aria-hidden="true" onClick={() => onChoose(e)} onDoubleClick={() => onGoIn(e.id)} />}
                  <span className="uv-time__stem" style={{ left: `${p.x}px`, top: `${top + rowHeight - 4}px`, height: `${line - (top + rowHeight - 4)}px` }} aria-hidden="true" />
                  <span className={`uv-time__dot${e.inside ? ' uv-time__dot--holds' : ''}${p.id === chosen ? ' uv-time__dot--chosen' : ''}`} style={{ left: `${p.x}px`, top: `${line}px` }} aria-hidden="true" onClick={() => onChoose(e)} onDoubleClick={() => onGoIn(e.id)} />
                  {/* The name sits on a plate of its own; the control inside stays a plain link, as a place's mark does. */}
                  <span className={`uv-time__plate${p.id === chosen ? ' uv-time__plate--chosen' : ''}`} style={{ left: `${p.left}px`, top: `${top}px` }} onClick={() => onChoose(e)} onDoubleClick={() => onGoIn(e.id)}>
                    <button
                      type="button" className="editorial-link" aria-current={p.id === chosen ? 'true' : undefined}
                      title={`${e.name}${e.date ? `, ${e.date}` : when(e) ? `, ${when(e)}` : ''}${e.inside ? `. Holds ${e.inside} ${e.inside === 1 ? 'event' : 'events'}.` : ''}`}
                    >
                      {e.name}
                    </button>
                    {e.inside > 0 && <span className="uv-time__inside" title={`${e.inside} ${e.inside === 1 ? 'event' : 'events'} inside it`}>{e.inside}</span>}
                  </span>
                </Fragment>
              );
            })}
          </div>
        )}
        {dated.length === 0 && <p className="uv-time__none">Nothing here has a year yet, so there is no line to draw.</p>}
      </div>
      {timeline.undated.length > 0 && (
        <p className="uv-map__off">
          <span className="uv-map__label">With no year yet</span>
          {timeline.undated.map((e) => (
            <button key={e.id} type="button" className="editorial-button editorial-button--toggle" aria-pressed={e.id === chosen} onClick={() => onChoose(e)} onDoubleClick={() => onGoIn(e.id)}>{e.name}</button>
          ))}
        </p>
      )}
      {chosenHere && (
        // Where the panel has no room beside the drawing it sits above it, too short to read in. So what the
        // chosen event is says so here, under the line, where nothing above has to move to make room for it.
        <p className="uv-time__chosen">
          <strong>{chosenHere.name}</strong>
          {chosenHere.date ? `, ${chosenHere.date}. ` : '. '}
          {chosenHere.summary || 'Nothing is written about it yet.'}
        </p>
      )}
      {/* Several events in one year with nothing recorded of their order: shown by name, and said so, sooner
          than an order nobody wrote down be drawn as if it were known. */}
      {timeline.unordered && timeline.unordered.length > 0 && (
        <p className="uv-time__unordered">
          The order of the events within {timeline.unordered.join(' and ')} is not recorded, so they are shown by name.
        </p>
      )}
      <p className="uv-map__hint">
        {chosenHere
          ? 'Choose it again, or press Escape, to close it. Double-click to go into it.'
          : 'Choose an event to open it beside. Double-click to go into it. A number beside a name is how many events it holds.'}
      </p>
    </section>
  );
}
