import { useContext } from 'react';
import { Link } from 'react-router-dom';
import { editorialApi, type ViewHolder, type ViewItem } from '../api';
import { viewPath } from '../paths';
import { useTie } from '../useTie';
import { ViewNamesContext } from '../viewNames';

/**
 * The ties the author sets directly on a record in the universe's new view,
 * each from either end where it has two: where a creature is found ("they
 * are really found in locations - so they should be able to associated to
 * locations"), who holds a faith, and who rules a place or contests it ("for
 * politics, it should include who rules each place").
 *
 * Each is a short run on the record: what is recorded, each with a way to
 * take it back, and one control to add another, on the same line when
 * nothing is recorded yet so an empty tie costs one line and not three. A
 * place also shows the creatures recorded anywhere inside it, with where;
 * those are not this place's to remove, so they carry no button. What is
 * shown is read again after every change.
 */

interface Changed { onChanged?: () => void }

/** In a creature's record: the places it is found at, and a way to add one. */
export function FoundAt({ universeId, creature, onChanged }: { universeId: string; creature: ViewItem } & Changed) {
  const { places } = useContext(ViewNamesContext);
  const { busy, failed, run } = useTie(onChanged);
  const found = creature.found ?? [];
  const taken = new Set(found.map((f) => f.id));
  return (
    <section className="uv-section">
      <h2 className="uv-section__label">Found at</h2>
      <ul className="uv-found">
        {found.map((f) => (
          <li key={f.rangeId} className="uv-found__row">
            <Link className="uv-chip" to={viewPath(universeId, 'place', f.id)}>{f.name}</Link>
            {f.notes && <span className="uv-found__notes">{f.notes}</span>}
            <button type="button" className="editorial-button editorial-button--ghost" disabled={busy} aria-label={`No longer found at ${f.name}`}
              onClick={() => run(() => editorialApi.removeCreatureRange(f.rangeId))}>Remove</button>
          </li>
        ))}
        <li className="uv-found__row">
          {found.length === 0 && <span className="uv-muted">Nowhere recorded yet.</span>}
          {places.length > 0 && (
            <select className="uv-select" value="" disabled={busy} aria-label="Add a place where it is found"
              onChange={(e) => { const id = e.target.value; if (id) run(() => editorialApi.addCreatureRange(creature.id, id)); }}>
              <option value="">Add a place where it is found</option>
              {places.map((p) => <option key={p.id} value={p.id} disabled={taken.has(p.id)}>{`${'\u2003'.repeat(p.depth)}${p.name}`}</option>)}
            </select>
          )}
        </li>
      </ul>
      {failed && <p className="uv-found__failed" role="alert">{failed}</p>}
    </section>
  );
}

/** In a place's record: the creatures found there or anywhere inside it, and a way to add one found there. */
export function FoundHere({ universeId, place, onChanged }: { universeId: string; place: ViewItem } & Changed) {
  const { creatures } = useContext(ViewNamesContext);
  const { busy, failed, run } = useTie(onChanged);
  const found = place.creatures ?? [];
  // Recorded at this very place, as against somewhere inside it.
  const here = new Set(found.filter((c) => c.at.some((a) => a.id === place.id)).map((c) => c.id));
  if (!found.length && !creatures.length) return null;
  return (
    <section className="uv-section">
      <h2 className="uv-section__label">Creatures found here</h2>
      <ul className="uv-found">
        {found.map((c) => {
          const at = c.at.find((a) => a.id === place.id);
          const inside = c.at.filter((a) => a.id !== place.id);
          return (
            <li key={c.id} className="uv-found__row">
              <Link className="uv-chip" to={viewPath(universeId, 'creature', c.id)} title={c.detail ?? undefined}>{c.name}</Link>
              {at?.notes && <span className="uv-found__notes">{at.notes}</span>}
              {inside.length > 0 && <span className="uv-found__notes">in {inside.map((a) => a.name).join(', ')}</span>}
              {at && (
                <button type="button" className="editorial-button editorial-button--ghost" disabled={busy} aria-label={`${c.name} is no longer found at ${place.name}`}
                  onClick={() => run(() => editorialApi.removeCreatureRange(at.rangeId))}>Remove</button>
              )}
            </li>
          );
        })}
        <li className="uv-found__row">
          {found.length === 0 && <span className="uv-muted">None recorded here yet.</span>}
          {creatures.length > 0 && (
            <select className="uv-select" value="" disabled={busy} aria-label="Add a creature found here"
              onChange={(e) => { const id = e.target.value; if (id) run(() => editorialApi.addCreatureRange(id, place.id)); }}>
              <option value="">Add a creature found here</option>
              {creatures.map((c) => <option key={c.id} value={c.id} disabled={here.has(c.id)}>{c.name}</option>)}
            </select>
          )}
        </li>
      </ul>
      {failed && <p className="uv-found__failed" role="alert">{failed}</p>}
    </section>
  );
}

/**
 * Who stands at the first end of a tie that ends at this record: who holds a faith (societies, places, people),
 * who rules a place, who contests it (societies, people). Each is named with a way to take the tie back, and
 * one control adds another, grouped by what kind of thing they are.
 */
export function Holders({ universeId, to, type, label, none, add, among, held, onChanged }: {
  universeId: string;
  /** The record the ties end at. */
  to: { kind: string; id: string };
  type: 'follows' | 'rules' | 'contests';
  /** The run's heading ("Held by"), what it says with nobody recorded, and what its control says. */
  label: string; none: string; add: string;
  /** The kinds that may stand at the first end. */
  among: Array<'society' | 'place' | 'character'>;
  held: ViewHolder[];
} & Changed) {
  const names = useContext(ViewNamesContext);
  const { busy, failed, run } = useTie(onChanged);
  const taken = new Set(held.map((h) => `${h.kind}:${h.id}`));
  const groups = [
    { kind: 'society', label: 'Societies', options: names.societies.map((x) => ({ ...x, depth: 0 })) },
    { kind: 'place', label: 'Places', options: names.places },
    { kind: 'character', label: 'People', options: names.characters.map((x) => ({ ...x, depth: 0 })) },
  ].filter((g) => among.includes(g.kind as 'society' | 'place' | 'character') && g.options.length > 0 && !(g.kind === to.kind));
  return (
    <section className="uv-section">
      <h2 className="uv-section__label">{label}</h2>
      <ul className="uv-found">
        {held.map((h) => (
          <li key={h.tieId} className="uv-found__row">
            <Link className="uv-chip" to={viewPath(universeId, h.kind, h.id)}>{h.name}</Link>
            <button type="button" className="editorial-button editorial-button--ghost" disabled={busy} aria-label={`${label}: take ${h.name} back`}
              onClick={() => run(() => editorialApi.removeViewTie(universeId, h.tieId))}>Remove</button>
          </li>
        ))}
        <li className="uv-found__row">
          {held.length === 0 && <span className="uv-muted">{none}</span>}
          {groups.length > 0 && (
            <select className="uv-select" value="" disabled={busy} aria-label={add}
              onChange={(e) => {
                const [kind, ...rest] = e.target.value.split(':');
                const id = rest.join(':');
                if (kind && id) run(() => editorialApi.setViewTie(universeId, type, { kind, id }, to));
              }}>
              <option value="">{add}</option>
              {groups.map((g) => (
                <optgroup key={g.kind} label={g.label}>
                  {g.options.map((o) => <option key={o.id} value={`${g.kind}:${o.id}`} disabled={taken.has(`${g.kind}:${o.id}`)}>{`${'\u2003'.repeat(o.depth)}${o.name}`}</option>)}
                </optgroup>
              ))}
            </select>
          )}
        </li>
      </ul>
      {failed && <p className="uv-found__failed" role="alert">{failed}</p>}
    </section>
  );
}

/**
 * What ties a place to the rest of the universe, set on the place: who rules it, who contests it, and the
 * creatures found there. One block, used at the head of the place's record and beside its map, so it is in
 * sight wherever the place is looked at and never under a long scroll.
 */
export function AboutPlace({ universeId, place, onChanged }: { universeId: string; place: ViewItem } & Changed) {
  const to = { kind: 'place', id: place.id };
  return (
    <>
      <Holders universeId={universeId} to={to} type="rules" label="Ruled by" none="Nobody is recorded as ruling it." add="Add who rules it"
        among={['society', 'character']} held={place.rule?.rules ?? []} onChanged={onChanged} />
      <Holders universeId={universeId} to={to} type="contests" label="Contested by" none="Nobody is recorded as contesting it." add="Add who contests it"
        among={['society', 'character']} held={place.rule?.contests ?? []} onChanged={onChanged} />
      <FoundHere universeId={universeId} place={place} onChanged={onChanged} />
    </>
  );
}
