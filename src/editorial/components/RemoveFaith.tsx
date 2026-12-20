import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { editorialApi } from '../api';
import { viewPath } from '../paths';
import { useTie } from '../useTie';

/**
 * Deleting a faith, at the foot of its record in the universe's new view.
 * Every other kind of record is deleted from its old page; a faith has none,
 * so this is the only way one made by mistake can be unmade. It asks once
 * more before it does it, in place, and then goes to the Religions page.
 */
export default function RemoveFaith({ universeId, faith, onChanged }: { universeId: string; faith: { id: string; name: string }; onChanged?: () => void }) {
  const navigate = useNavigate();
  const [sure, setSure] = useState(false);
  const { busy, failed, run } = useTie(() => { onChanged?.(); navigate(viewPath(universeId, 'religions', 'all')); });
  return (
    <section className="uv-section">
      <h2 className="uv-section__label">Delete</h2>
      {sure ? (
        <p className="uv-found__row">
          <span>Delete {faith.name}, and who is recorded as holding it?</span>
          <button type="button" className="editorial-button editorial-button--secondary" disabled={busy} onClick={() => run(() => editorialApi.deleteFaith(universeId, faith.id))}>Delete it</button>
          <button type="button" className="editorial-link" disabled={busy} onClick={() => setSure(false)}>Keep it</button>
        </p>
      ) : (
        <button type="button" className="editorial-link" onClick={() => setSure(true)}>Delete this faith</button>
      )}
      {failed && <p className="uv-found__failed" role="alert">{failed}</p>}
    </section>
  );
}
