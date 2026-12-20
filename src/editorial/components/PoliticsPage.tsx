import type { ViewHolder, ViewPolitics, ViewRef, ViewStanding } from '../api';
import { EDGE_LABEL } from '../ties';

/**
 * The page the Politics part of the list opens on, in the middle of the
 * universe's new view above the conversation. From the operator: "maybe
 * politics should be added as well", Politics as one of the four parts of
 * Culture, and "for politics, it should include who rules each place".
 *
 * It is made of what is recorded and is no new kind of record: who rules
 * each place and who contests it (set on a place's own record), how the
 * societies stand to each other and to people (the ties in the relationship
 * graph: cold wars, skirmishes, trade wars, alliances), how power works in
 * the universe as a whole when that is written (the first app's politics type
 * and description), and the places with a political note.
 *
 * Two powers are one entry however many ties are recorded between them: the
 * graph holds "A in cold war with B" and "B in trade war with A" as two
 * rows, and listed as rows the same pair came up twice, as if they were two
 * matters.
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

/** A standing that reads the same from both ends ("in cold war with"), said of the pair: "In cold war". */
const ofThePair = (t: ViewStanding): string | null => {
  const known = EDGE_LABEL[t.type];
  if (!known || known.forward !== known.back) return null;
  const said = t.reads.replace(/\s+(with|to)$/, '');
  return `${said[0].toUpperCase()}${said.slice(1)}`;
};

/** The ties between two ends, together: one entry for each pair, in the order the pairs first come. */
function byPair(ties: ViewStanding[]): Array<{ key: string; a: ViewRef; b: ViewRef; ties: ViewStanding[] }> {
  const pairs = new Map<string, { key: string; a: ViewRef; b: ViewRef; ties: ViewStanding[] }>();
  for (const t of ties) {
    const key = [`${t.a.kind}:${t.a.id}`, `${t.b.kind}:${t.b.id}`].sort().join('|');
    const pair = pairs.get(key) ?? { key, a: t.a, b: t.b, ties: [] };
    pair.ties.push(t);
    pairs.set(key, pair);
  }
  return [...pairs.values()];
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
  const named = (list: ViewHolder[]) => list.map((h, i) => (
    <span key={h.tieId} className="uv-page__one">{name({ kind: h.kind, id: h.id, name: h.name })}{i < list.length - 1 ? ',' : ''} </span>
  ));
  const pairs = (list: ViewStanding[]) => (
    <ul className="uv-page__list">
      {byPair(list).map((pair) => (
        <li key={pair.key} className="uv-page__entry">
          <p className="uv-page__tie">{name(pair.a)} <span className="uv-page__word">and</span> {name(pair.b)}</p>
          {pair.ties.map((t) => (
            <p key={t.id} className="uv-page__prose">
              {/* A standing that reads one way only keeps both names, so it is plain who does what to whom. */}
              <span className="uv-page__standing">{ofThePair(t) ?? `${t.a.name} ${t.reads} ${t.b.name}`}.</span>
              {t.notes ? ` ${t.notes}` : ''}
            </p>
          ))}
        </li>
      ))}
    </ul>
  );
  const ruled = politics.ruled ?? [];

  return (
    <section className="uv-page" aria-label="Politics">
      <p className="uv-map__hint">Choose a name to open its details. Double-click to go to it.</p>

      {politics.system && (
        <section className="uv-page__part" aria-label="How power works here">
          <h2 className="uv-page__label">How power works here</h2>
          <div className="uv-page__entry">
            {politics.system.type && <h3 className="uv-page__name">{politics.system.type}</h3>}
            {politics.system.description && <p className="uv-page__prose">{politics.system.description}</p>}
          </div>
        </section>
      )}

      <section className="uv-page__part" aria-label="Who rules each place">
        <h2 className="uv-page__label">Who rules each place</h2>
        {ruled.length === 0 ? (
          <p className="uv-page__none">No place has a ruler recorded yet. Open a place and use &ldquo;Ruled by&rdquo; to say who rules it, and &ldquo;Contested by&rdquo; for who disputes that.</p>
        ) : (
          <ul className="uv-page__list">
            {ruled.map((p) => (
              <li key={p.id} className="uv-page__entry">
                <h3 className="uv-page__name">{name({ kind: 'place', id: p.id, name: p.name })}</h3>
                <p className="uv-page__prose">
                  {p.rules.length > 0 ? <><span className="uv-page__word">Ruled by </span>{named(p.rules)}</> : <span className="uv-page__word">Nobody is recorded as ruling it. </span>}
                  {p.contests.length > 0 && <><span className="uv-page__word">Contested by </span>{named(p.contests)}</>}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="uv-page__part" aria-label="Between the powers">
        <h2 className="uv-page__label">Between the powers</h2>
        {politics.between.length > 0
          ? pairs(politics.between)
          : <p className="uv-page__none">No tie between two societies is recorded yet.</p>}
      </section>

      {politics.withOthers.length > 0 && (
        <section className="uv-page__part" aria-label="Powers and people">
          <h2 className="uv-page__label">Powers and people</h2>
          {pairs(politics.withOthers)}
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
    </section>
  );
}
