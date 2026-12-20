import type { ViewBelief, ViewRef } from '../api';

/**
 * The page the Religions part of the list opens on, in the middle of the
 * universe's new view above the conversation. From the operator: "seems like
 * religion got dropped at some point. should get added back", and Religions
 * as one of the four parts of Culture.
 *
 * It shows belief where it is recorded today, both places: the faiths kept as
 * records of their own (the first app's religions: what each teaches, who or
 * what it worships), and what each society believes, which is where the
 * September rebuild wrote belief when the faiths' own screen was retired. So
 * nothing about belief is out of sight, wherever it was written.
 *
 * It works like the other pages in the middle: choosing a name opens it
 * beside, a double click goes to it.
 */

interface Props {
  belief: ViewBelief;
  /** What is open beside, when it was chosen here. */
  chosen: ViewRef | null;
  onChoose: (ref: ViewRef) => void;
  onGoIn: (ref: ViewRef) => void;
  /** Start a faith: the same dialog every record is started with. */
  onNew?: () => void;
}

/** Text as its paragraphs: a creed is often written in several. */
const paragraphs = (text: string) => text.split(/\n\s*\n|\n/).map((p) => p.trim()).filter(Boolean);

export default function BeliefPage({ belief, chosen, onChoose, onGoIn, onNew }: Props) {
  const name = (ref: ViewRef) => (
    <button
      type="button" className="editorial-link" aria-current={chosen?.kind === ref.kind && chosen.id === ref.id ? 'true' : undefined}
      onClick={() => onChoose(ref)} onDoubleClick={() => onGoIn(ref)}
    >
      {ref.name}
    </button>
  );
  const withCreed = belief.societies.filter((x) => x.believes);
  const without = belief.societies.filter((x) => !x.believes);

  return (
    <section className="uv-page" aria-label="Religions">
      <p className="uv-map__hint">Choose a name to open its details. Double-click to go to it.</p>
      <section className="uv-page__part" aria-label="Faiths">
        <h2 className="uv-page__label">Faiths</h2>
        {belief.faiths.length === 0 ? (
          <p className="uv-page__none">No faith is recorded as a record of its own yet. Until one is, belief is written on each society, below.</p>
        ) : (
          <ul className="uv-page__list">
            {belief.faiths.map((f) => (
              <li key={f.id} className="uv-page__entry">
                <h3 className="uv-page__name">{name({ kind: 'religion', id: f.id, name: f.name })}</h3>
                {f.teaches.length > 0 && <p className="uv-page__prose"><span className="uv-page__word">Teaches </span>{f.teaches.join('; ')}</p>}
                {f.worships.length > 0 && <p className="uv-page__prose"><span className="uv-page__word">Worships </span>{f.worships.join('; ')}</p>}
                {f.held && f.held.length > 0 && (
                  <p className="uv-page__prose">
                    <span className="uv-page__word">Held by </span>
                    {f.held.map((h, i) => <span key={h.tieId} className="uv-page__one">{name({ kind: h.kind, id: h.id, name: h.name })}{i < f.held!.length - 1 ? ',' : ''} </span>)}
                  </p>
                )}
                {f.teaches.length === 0 && f.worships.length === 0 && <p className="uv-page__none">Nothing is written of it yet.</p>}
              </li>
            ))}
          </ul>
        )}
        {onNew && <div><button type="button" className="editorial-button editorial-button--secondary" onClick={onNew}>New faith</button></div>}
      </section>

      <section className="uv-page__part" aria-label="What each society believes">
        <h2 className="uv-page__label">What each society believes</h2>
        {belief.societies.length === 0 && <p className="uv-page__none">No society is recorded yet.</p>}
        {withCreed.length > 0 && (
          <ul className="uv-page__list">
            {withCreed.map((x) => (
              <li key={x.id} className="uv-page__entry">
                <h3 className="uv-page__name">{name({ kind: 'society', id: x.id, name: x.name })}</h3>
                {paragraphs(x.believes).map((p, i) => <p key={`${x.id}:${i}`} className="uv-page__prose">{p}</p>)}
              </li>
            ))}
          </ul>
        )}
        {without.length > 0 && (
          <p className="uv-page__none">
            Nothing written yet for{' '}
            {without.map((x, i) => (
              <span key={x.id} className="uv-page__one">{name({ kind: 'society', id: x.id, name: x.name })}{i < without.length - 1 ? ',' : '.'} </span>
            ))}
          </p>
        )}
      </section>

    </section>
  );
}
