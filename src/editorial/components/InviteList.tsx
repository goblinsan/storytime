import { useState } from 'react';
import { editorialApi } from '../api';
import { useAsync } from '../useAsync';
import { ErrorState, LoadingState } from './StateViews';

/**
 * Who may sign up while the site is by invitation: the operator's list, on
 * the operator's Account page. An invited address signs in with Google or an
 * emailed link; nothing is sent to it from here.
 */
export default function InviteList() {
  const invites = useAsync((signal) => editorialApi.listInvites(signal), []);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await work(); invites.retry(); } catch (e: unknown) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  return (
    <section className="editorial-band editorial-settings-panel">
      <div className="editorial-section-header">
        <h2 className="editorial-section-title">Invitations</h2>
      </div>
      <p className="editorial-briefing__summary">
        An invited address can sign in with Google or an emailed link. Nothing is sent from here: tell them the site&apos;s address.
      </p>
      <form onSubmit={(event) => { event.preventDefault(); void change(async () => { await editorialApi.invite(email); setEmail(''); }); }}>
        <label className="editorial-form-label" htmlFor="invite-email">Email address to invite</label>
        <input
          id="invite-email"
          className="editorial-field__input"
          type="email"
          autoComplete="off"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        {error && <p className="editorial-field__failed" role="alert">{error}</p>}
        <div className="editorial-field__actions">
          <button type="submit" className="editorial-button editorial-button--secondary" disabled={busy || !email}>Invite</button>
        </div>
      </form>
      {invites.status === 'loading' && <LoadingState label="Reading the list…" />}
      {invites.status === 'error' && <ErrorState title="Could not load the invitations" error={invites.error} onRetry={invites.retry} />}
      {invites.status === 'ready' && invites.data.length > 0 && (
        <div className="editorial-scanning-list">
          {invites.data.map((invite) => (
            <div className="editorial-action-row" key={invite.email}>
              <div className="editorial-action-row__detail">
                <span className="editorial-activity-row__title">{invite.email}</span>
                <span className="editorial-activity-row__time">{invite.acceptedAt ? 'Has signed in' : 'Not signed in yet'}</span>
              </div>
              <button
                type="button"
                className="editorial-button editorial-button--ghost"
                disabled={busy}
                onClick={() => { void change(() => editorialApi.uninvite(invite.email)); }}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
