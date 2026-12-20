import { editorialApi, type ViewItem } from '../api';
import { SHELVES } from '../viewWords';
import { useTie } from '../useTie';

/**
 * The shelf a technology sits on in the list, in its record in the universe's
 * new view. From the operator: "technologies could also contain sub categories
 * of Vehicles, Medicine, and Weapons". Choosing one files it there on the left.
 * The shelf is written at the front of the technology's Kind ("Vehicle:
 * cybernetics") and the Kind's own words are kept, so nothing is lost by
 * shelving it and it comes off a shelf as it went on.
 */
export default function Shelf({ universeId, technology, onChanged }: { universeId: string; technology: ViewItem; onChanged?: () => void }) {
  const { busy, failed, run } = useTie(onChanged);
  return (
    <section className="uv-section">
      {/* His word for it: "sub categories of Vehicles, Medicine, and Weapons". */}
      <h2 className="uv-section__label">Category</h2>
      <label className="uv-found__add">
        <span className="uv-hidden">The category this technology is listed under</span>
        <select className="uv-select" value={technology.category ?? ''} disabled={busy}
          onChange={(e) => { const shelf = e.target.value; run(() => editorialApi.setTechnologyShelf(universeId, technology.id, shelf)); }}>
          <option value="">Other</option>
          {SHELVES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
        </select>
      </label>
      {failed && <p className="uv-found__failed" role="alert">{failed}</p>}
    </section>
  );
}
