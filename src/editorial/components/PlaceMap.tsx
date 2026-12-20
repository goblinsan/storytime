import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMap } from '@fortawesome/free-solid-svg-icons';
import type { ViewMap } from '../api';
import { sidesFor } from '../mapLabels';
import { mediaUrl } from '../mediaUrl';

/**
 * A place's map, in the middle of the universe's new view, above the
 * conversation: the picture whole at its own shape, with the places inside it
 * marked where they sit. It works like a story zoomed out (StoryMovement):
 * choosing a place opens it beside, and a double click goes into it, where its
 * own map is drawn in turn, so the author steps from the universe down to a
 * room one map at a time; the path at the top of the page steps back out.
 *
 * A mark carries no facts. Its name comes from the place, and a spot nobody
 * chose is drawn hollow. Places inside that are on no map are listed under the
 * picture, so every level can still be reached.
 */

interface Props {
  /** What this is a map of, in words: a place's name, or the universe's. */
  of: string;
  maps: ViewMap[];
  /** The map being shown, of a place that has several; the page holds it so the panel beside reads the same one. */
  shown: ViewMap;
  onShow: (mapId: string) => void;
  /** The place open beside, when it was chosen here. */
  chosen: string | null;
  onChoose: (place: { id: string; name: string }) => void;
  onGoIn: (placeId: string) => void;
}

/** A map with no size recorded keeps this shape until its picture has loaded. */
const UNKNOWN = { w: 3, h: 2 };

export default function PlaceMap({ of, maps, shown: map, onShow, chosen, onChoose, onGoIn }: Props) {
  const [measured, setMeasured] = useState<Record<string, { w: number; h: number }>>({});
  const [failed, setFailed] = useState<string | null>(null);
  // The sheet's size as drawn, so each name can take a side of its dot where it covers no other (src/editorial/mapLabels.ts).
  const sheet = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = sheet.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(() => setDrawn({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const sides = useMemo(
    () => sidesFor(map.pins.map((p) => ({ id: p.id, name: p.name, x: p.x, y: p.y, extra: p.hasMap ? 18 : 0 })), drawn.w, drawn.h),
    [map.pins, drawn.w, drawn.h],
  );
  const size = map.width && map.height ? { w: map.width, h: map.height } : measured[map.id] ?? UNKNOWN;
  const chosenHere = [...map.pins, ...map.off].find((p) => p.id === chosen) ?? null;
  const named = (m: ViewMap, at: number) => m.purpose || m.title || `Map ${at + 1}`;

  return (
    <section className="uv-map" aria-label={`A map of ${of}`}>
      <div className="uv-map__bar">
        {maps.length > 1 ? (
          <div className="uv-map__which" role="group" aria-label={`Maps of ${of}`}>
            {maps.map((m, at) => (
              <button key={m.id} type="button" className="editorial-button editorial-button--toggle" aria-pressed={m.id === map.id} onClick={() => onShow(m.id)}>
                {named(m, at)}
              </button>
            ))}
          </div>
        ) : <span className="uv-map__purpose">{map.purpose || `A map of ${of}`}</span>}
        <span className="uv-map__count">
          {map.pins.length === 0 ? 'Nothing is marked on it yet' : `${map.pins.length} ${map.pins.length === 1 ? 'place' : 'places'} marked`}
        </span>
      </div>
      <div className="uv-map__stage">
        <div ref={sheet} className="uv-map__sheet" style={{ '--uv-map-w': size.w, '--uv-map-h': size.h } as CSSProperties}>
          {failed === map.id ? (
            <p className="uv-map__lost" role="alert">This map's picture could not be loaded. Its places are listed beside.</p>
          ) : (
            <img
              className="uv-map__picture" src={mediaUrl(map.url)} alt={`Map of ${of}`} draggable={false}
              onLoad={(e) => {
                const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                if (w && h && !(map.width && map.height)) setMeasured((known) => ({ ...known, [map.id]: { w, h } }));
              }}
              onError={() => setFailed(map.id)}
            />
          )}
          {map.pins.map((p) => (
            <span
              key={p.id}
              className={`uv-pin uv-pin--${sides.get(p.id) ?? (p.x > 0.6 ? 'left' : 'right')}${p.guessed ? ' uv-pin--guessed' : ''}${p.id === chosen ? ' uv-pin--chosen' : ''}`}
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
              // The whole mark takes a press, the dot as well as the name: the button inside is what the keyboard
              // reaches, and its press comes up through here.
              onClick={() => onChoose(p)} onDoubleClick={() => onGoIn(p.id)}
            >
              <span className="uv-pin__dot" aria-hidden="true" />
              {/* The name sits on a plate of its own, so it reads over any picture; the control inside stays a plain link. */}
              <span className="uv-pin__plate">
                <button
                  type="button" className="editorial-link" aria-current={p.id === chosen ? 'true' : undefined}
                  title={`${p.name}${p.detail ? `, ${p.detail}` : ''}${p.guessed ? ' (a suggested position)' : ''}${p.hasMap ? ', with a map of its own' : ''}`}
                >
                  {p.name}
                </button>
                {p.hasMap && <FontAwesomeIcon className="uv-pin__more" icon={faMap} aria-hidden="true" />}
              </span>
            </span>
          ))}
        </div>
        <p className="uv-map__hint">
          {chosenHere
            ? `The details of ${chosenHere.name} are open. Choose it again, or press Escape, to close them. Double-click to go into it.`
            : 'Choose a place to open its details. Double-click to go into it; where nothing is inside it yet, that starts a place there.'}
        </p>
      </div>
      {map.off.length > 0 && (
        <p className="uv-map__off">
          <span className="uv-map__label">Inside it, on no map yet</span>
          {map.off.map((p) => (
            <button key={p.id} type="button" className="editorial-button editorial-button--toggle" aria-pressed={p.id === chosen} onClick={() => onChoose(p)} onDoubleClick={() => onGoIn(p.id)}>{p.name}</button>
          ))}
        </p>
      )}
    </section>
  );
}
