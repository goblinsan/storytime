import { useState } from 'react';
import { editorialApi } from '../api';

/** The account's name, as the person wants it shown, on the Account page. */
export default function NameField({ initial }: { initial: string }) {
  const [name, setName] = useState(initial);
  const [savedName, setSavedName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      const answer = await editorialApi.setDisplayName(name);
      setName(answer.displayName);
      setSavedName(answer.displayName);
      setSaid('Saved.');
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="editorial-band editorial-settings-panel">
      <div className="editorial-section-header">
        <h2 className="editorial-section-title">Your name</h2>
      </div>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label className="editorial-form-label" htmlFor="account-name">How your name appears to the people you share with</label>
        <input
          id="account-name"
          className="editorial-field__input"
          type="text"
          autoComplete="name"
          maxLength={80}
          value={name}
          onChange={(event) => { setName(event.target.value); setSaid(null); }}
        />
        {error && <p className="editorial-field__failed" role="alert">{error}</p>}
        {said && <p className="editorial-rail__note" role="status">{said}</p>}
        <div className="editorial-field__actions">
          <button
            type="submit"
            className="editorial-button editorial-button--secondary"
            disabled={busy || !name.trim() || name.trim() === savedName}
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </section>
  );
}
