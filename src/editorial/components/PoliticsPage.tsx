import type { ViewPolitics, ViewRef, ViewStanding } from '../api';

/**
 * The page the Politics part of the list opens on, in the middle of the
 * universe's new view above the conversation. From the operator: "maybe
 * politics should be added as well", and Politics as one of the four parts of
 * Culture.
 *
 * A first cut, made only of what is already recorded, so there is something
 * to look at while he says what Politics should be: how the societies stand to
 * each other (the ties in the relationship graph: cold wars, skirmishes, trade
 * wars, alliances), how they stand to people, how power works in the universe
 * as a whole when that is written (the first app's politics type and
 * description), and the places with a political note. Nothing here is a new
 * kind of record.
 *
 * It works like the other pages in the middle: choosing a name opens it
 * beside, a double click goes to it.
 */

interface Props {
  politics: ViewPolitics;
  /** What is open beside, when it was chosen here. */
  chosen: ViewRef | null;
  onChoose: (ref: ViewRef) => void;
  onGoIn: (ref: ViewRef) => void;
}

export default function PoliticsPage({ politics, chosen, onChoose, onGoIn }: Props) {
  const name = (ref: ViewRef) => (
    <button
      type="button" className="editorial-link" aria-current={chosen?.kind === ref.kind && chosen.id === ref.id ? 'true' : undefined}
      onClick={() => onChoose(ref)} onDoubleClick={() => onGoIn(ref)}
    >
      {ref.name}
    </button>
  );
  const ties = (list: ViewStanding[]) => (
    <ul className="uv-page__list">
      {list.map((t) => (
        <li key={t.id} className="uv-page__entry">
          <p className="uv-page__tie">{name(t.a)} <span className="uv-page__word">{t.reads}</span> {name(t.b)}</p>
          {t.notes && <p className="uv-page__prose">{t.notes}</p>}
        </li>
      ))}
    </ul>
  );

  return (
    <section className="uv-page" aria-label="Politics">
      {politics.system && (
        <section className="uv-page__part" aria-label="How power works here">
          <h2 className="uv-page__label">How power works here</h2>
          <div className="uv-page__entry">
            {politics.system.type && <h3 className="uv-page__name">{politics.system.type}</h3>}
            {politics.system.description && <p className="uv-page__prose">{politics.system.description}</p>}
          </div>
        </section>
      )}

      <section className="uv-page__part" aria-label="Between the powers">
        <h2 className="uv-page__label">Between the powers</h2>
        {politics.between.length > 0
          ? ties(politics.between)
          : <p className="uv-page__none">No tie between two societies is recorded yet.</p>}
      </section>

      {politics.withOthers.length > 0 && (
        <section className="uv-page__part" aria-label="Powers and people">
          <h2 className="uv-page__label">Powers and people</h2>
          {ties(politics.withOthers)}
        </section>
      )}

      {politics.places.length > 0 && (
        <section className="uv-page__part" aria-label="Places with a political note">
          <h2 className="uv-page__label">Places with a political note</h2>
          <ul className="uv-page__list">
            {politics.places.map((p) => (
              <li key={p.id} className="uv-page__entry">
                <h3 className="uv-page__name">{name({ kind: 'place', id: p.id, name: p.name })}</h3>
                <p className="uv-page__prose">{p.notes}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="uv-map__hint">Choose a name to open it beside. Double-click to go to it.</p>
    </section>
  );
}
