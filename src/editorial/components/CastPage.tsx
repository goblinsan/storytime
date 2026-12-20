import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faUser } from '@fortawesome/free-solid-svg-icons';
import type { ViewCast, ViewCastMember } from '../api';
import { across, aliveIn, lived } from '../cast';
import { mediaUrl } from '../mediaUrl';

/**
 * The page the Characters part of the list opens on, in the middle of the
 * universe's new view above the conversation. From the operator: "usually
 * you are going to want to see the main characters - not some laundry list
 * of all the people named in the universe", and yes to: the main characters
 * with their portraits, then everyone by house, with a year you can set to
 * see who was alive then.
 *
 * It works like a place's map and the timeline: choosing someone opens them
 * beside, a double click goes to them. A portrait is shown whole, at its own
 * shape. With a year set, a house lists only the people the canon places
 * alive in it (src/editorial/cast.ts), a main character who was not alive
 * then is dimmed and not removed, and the people whose years nobody has
 * recorded are named apart, so the year never silently loses anyone.
 */

interface Props {
  universeId: string;
  /** Whose cast this is, in words: the universe's title. */
  of: string;
  cast: ViewCast;
  /** The character open beside, when they were chosen here. */
  chosen: string | null;
  onChoose: (person: { id: string; name: string }) => void;
  onGoIn: (characterId: string) => void;
}

/** The least a portrait is across, and the room between two, in pixels (6.5rem and the third space step). */
const LEAST = 104;
const GAP = 12;

const yearKey = (universeId: string) => `contesora.view.castYear:${universeId}`;
const readYear = (universeId: string): number | null => {
  try {
    const kept = window.sessionStorage.getItem(yearKey(universeId));
    return kept !== null && /^-?\d+$/.test(kept) ? Number(kept) : null;
  } catch { return null; }
};

export default function CastPage({ universeId, of, cast, chosen, onChoose, onGoIn }: Props) {
  // The year is kept for the session, so going to someone and coming back finds the page as it was left.
  const [year, setYearState] = useState<number | null>(() => readYear(universeId));
  const setYear = (next: number | null) => {
    setYearState(next);
    try {
      if (next === null) window.sessionStorage.removeItem(yearKey(universeId));
      else window.sessionStorage.setItem(yearKey(universeId), String(next));
    } catch { /* The year still holds for as long as the page is open. */ }
  };
  const row = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const el = row.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(() => setRoom(el.clientWidth));
    watch.observe(el);
    setRoom(el.clientWidth);
    return () => watch.disconnect();
  }, []);
  const yearBox = useId();

  const span = cast.years;
  const everyone = [...cast.houses.flatMap((h) => h.members), ...cast.apart];
  const unplaced = everyone.filter((p) => p.from === null);
  const alive = year === null ? everyone.length : everyone.filter((p) => aliveIn(p, year)).length;
  const shown = (people: ViewCastMember[]) => (year === null ? people : people.filter((p) => aliveIn(p, year)));
  const groups = [
    ...cast.houses.map((h) => ({ id: h.id, name: h.name, members: h.members })),
    ...(cast.apart.length ? [{ id: 'apart', name: 'Of no house', members: cast.apart }] : []),
  ];

  const who = (p: ViewCastMember) => (
    <button
      type="button" className="editorial-link" aria-current={p.id === chosen ? 'true' : undefined}
      onClick={() => onChoose(p)} onDoubleClick={() => onGoIn(p.id)}
    >
      {p.name}
    </button>
  );
  const person = (p: ViewCastMember) => (
    <li key={p.id} className={`uv-cast__person${p.main ? ' uv-cast__person--main' : ''}${p.id === chosen ? ' uv-cast__person--chosen' : ''}`}>
      {who(p)}
      {lived(p) && <span className="uv-cast__years">{lived(p)}</span>}
    </li>
  );

  return (
    <section className="uv-cast" aria-label={`The characters of ${of}`}>
      {/* The year belongs to the whole page (it sets back a main character too), so it sits at the top, where it is
          in sight however far down the houses are. */}
      <div className="uv-cast__when">
        <p className="uv-cast__tally" aria-live="polite">
          {year === null
            ? `${everyone.length} ${everyone.length === 1 ? 'person' : 'people'}${span ? `, ${span.from} to ${span.to}` : ''}`
            : `${alive} of ${everyone.length} alive in ${year}`}
        </p>
        {span && (
          <div className="uv-cast__year" role="group" aria-label="Who was alive in a year">
            <label className="uv-cast__yearlabel" htmlFor={yearBox}>Alive in the year</label>
            <input
              id={yearBox} className="uv-cast__yearbox" type="number" inputMode="numeric" min={span.from} max={span.to} placeholder="any"
              value={year ?? ''} onChange={(e) => setYear(/^-?\d+$/.test(e.target.value) ? Number(e.target.value) : null)}
            />
            <input
              className="uv-cast__slide" type="range" min={span.from} max={span.to} step={1} aria-label="The year, by sliding" data-on={year === null ? undefined : ''}
              aria-valuetext={year === null ? 'any year' : `${year}, ${alive} alive`}
              value={year ?? span.from} onChange={(e) => setYear(Number(e.target.value))}
            />
            {year !== null && <button type="button" className="editorial-link" onClick={() => setYear(null)}>Any year</button>}
          </div>
        )}
      </div>

      <p className="uv-map__hint">Choose someone to open their details. Double-click to go to them.</p>

      {cast.main.length > 0 && (
        <section className="uv-cast__part" aria-label="Main characters">
          <h2 className="uv-cast__label">Main characters</h2>
          <div className="uv-cast__main" ref={row} style={{ '--uv-across': across(cast.main.length, room, LEAST, GAP) } as CSSProperties}>
            {cast.main.map((p) => {
              const away = year !== null && !aliveIn(p, year);
              return (
                <figure key={p.id} className={`uv-cast__figure${p.id === chosen ? ' uv-cast__figure--chosen' : ''}${away ? ' uv-cast__figure--away' : ''}`}>
                  {/* One control for the face and the name together, so there is one thing to press and one to reach by keyboard. */}
                  <button
                    type="button" className="editorial-button editorial-button--ghost uv-cast__face"
                    aria-current={p.id === chosen ? 'true' : undefined} onClick={() => onChoose(p)} onDoubleClick={() => onGoIn(p.id)}
                  >
                    {p.picture
                      ? <img className="uv-cast__portrait" src={mediaUrl(p.picture.url)} alt="" width={p.picture.width ?? undefined} height={p.picture.height ?? undefined} draggable={false} />
                      : <span className="uv-cast__blank"><FontAwesomeIcon icon={faUser} aria-hidden="true" /></span>}
                    <span className="uv-cast__name">{p.name}</span>
                  </button>
                  <figcaption className="uv-cast__caption">
                    {p.detail && <span className="uv-cast__role">{p.detail}</span>}
                    <span className="uv-cast__years uv-cast__years--told">{lived(p) || 'no years recorded'}{away ? `, not alive in ${year}` : ''}</span>
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </section>
      )}

      <section className="uv-cast__part" aria-label="Everyone, by house">
        <h2 className="uv-cast__label">Everyone, by house</h2>
        {groups.map((g) => {
          const people = shown(g.members);
          return (
            <section key={g.id} className="uv-cast__house" aria-label={g.name}>
              <h3 className="uv-cast__housename">
                {g.name}
                <span className="uv-cast__count">{year === null ? g.members.length : `${people.length} of ${g.members.length}`}</span>
              </h3>
              {people.length > 0
                ? <ul className="uv-cast__people">{people.map(person)}</ul>
                : <p className="uv-cast__nobody">Nobody recorded alive in {year}.</p>}
            </section>
          );
        })}
        {year !== null && unplaced.length > 0 && (
          <section className="uv-cast__house" aria-label="With no years recorded">
            <h3 className="uv-cast__housename">With no years recorded<span className="uv-cast__count">{unplaced.length}</span></h3>
            <ul className="uv-cast__people">{unplaced.map(person)}</ul>
          </section>
        )}
      </section>

    </section>
  );
}
