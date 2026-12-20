import { useContext } from 'react';
import { Link } from 'react-router-dom';
import { editorialApi, type ViewItem } from '../api';
import { viewPath } from '../paths';
import { useTie } from '../useTie';
import { ViewNamesContext } from '../viewNames';

/**
 * Where creatures are found, from both ends, in the record of a creature or
 * of a place in the universe's new view. From the operator: creatures "are
 * really found in locations - so they should be able to associated to
 * locations within the story/universe".
 *
 * The tie is the one today's Bestiary and Geography pages already record (a
 * creature's range): one row per creature per place, written at the place it
 * was met. A place also shows the creatures recorded anywhere inside it, with
 * where; those are not this place's to remove, so they carry no button.
 * Adding and removing happen here, directly, and what is shown is read again
 * afterwards.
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
      {found.length === 0
        ? <p className="uv-muted">Nowhere recorded yet.</p>
        : (
          <ul className="uv-found">
            {found.map((f) => (
              <li key={f.rangeId} className="uv-found__row">
                <Link className="uv-chip" to={viewPath(universeId, 'place', f.id)}>{f.name}</Link>
                {f.notes && <span className="uv-found__notes">{f.notes}</span>}
                <button type="button" className="editorial-button editorial-button--ghost" disabled={busy} aria-label={`No longer found at ${f.name}`}
                  onClick={() => run(() => editorialApi.removeCreatureRange(f.rangeId))}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      {places.length > 0 && (
        <label className="uv-found__add">
          <span className="uv-found__addlabel">Add a place where it is found</span>
          <select className="uv-select" value="" disabled={busy} onChange={(e) => { const id = e.target.value; if (id) run(() => editorialApi.addCreatureRange(creature.id, id)); }}>
            <option value="">Choose a place</option>
            {places.map((p) => <option key={p.id} value={p.id} disabled={taken.has(p.id)}>{`${'\u2003'.repeat(p.depth)}${p.name}`}</option>)}
          </select>
        </label>
      )}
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
      {found.length === 0
        ? <p className="uv-muted">None recorded here yet.</p>
        : (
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
          </ul>
        )}
      {creatures.length > 0 && (
        <label className="uv-found__add">
          <span className="uv-found__addlabel">Add a creature found here</span>
          <select className="uv-select" value="" disabled={busy} onChange={(e) => { const id = e.target.value; if (id) run(() => editorialApi.addCreatureRange(id, place.id)); }}>
            <option value="">Choose a creature</option>
            {creatures.map((c) => <option key={c.id} value={c.id} disabled={here.has(c.id)}>{c.name}</option>)}
          </select>
        </label>
      )}
      {failed && <p className="uv-found__failed" role="alert">{failed}</p>}
    </section>
  );
}
