import { useState } from 'react';
import InviteList from '../components/InviteList';
import RunnerList from '../components/RunnerList';
import NameField from '../components/NameField';
import { SIGNED_OUT, editorialApi } from '../api';
import { accountDeleted } from '../account';
import { useAsync } from '../useAsync';
import { ErrorState, LoadingState } from '../components/StateViews';
import Surface from '../components/Surface';
import SurfaceMasthead from '../components/SurfaceMasthead';
import PrivacyNoticeText from '../components/PrivacyNoticeText';

/**
 * The signed-in person's account on the public site: download any universe,
 * reread the privacy notice, delete the account. The operator's own instance
 * has no accounts, and says so.
 */
export default function Account() {
  const loaded = useAsync((signal) => editorialApi.getAccount(signal), []);
  const [confirm, setConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  if (loaded.status === 'loading') {
    return <Surface name="account"><LoadingState label="Reading your account…" /></Surface>;
  }
  if (loaded.status === 'error') {
    return (
      <Surface name="account">
        <ErrorState title="Could not load your account" error={loaded.error} onRetry={loaded.retry} />
      </Surface>
    );
  }
  const account = loaded.data;
  if (account === SIGNED_OUT) {
    return (
      <Surface name="account">
        <SurfaceMasthead title="Account" status="" />
        <section className="editorial-band editorial-settings-panel">
          <p className="editorial-briefing__summary">Sign in to see your account.</p>
        </section>
      </Surface>
    );
  }
  if (!account) {
    return (
      <Surface name="account">
        <SurfaceMasthead title="Account" status="" />
        <section className="editorial-band editorial-settings-panel">
          <p className="editorial-briefing__summary">
            This is the operator&apos;s own Contesora. It has no sign-in and no accounts.
          </p>
        </section>
      </Surface>
    );
  }

  const remove = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      const result = await editorialApi.deleteAccount(confirm);
      accountDeleted(result.universes);
    } catch (e: unknown) {
      setDeleteError(e instanceof Error ? e.message : String(e));
      setDeleting(false);
    }
  };
  const owned = account.universes.filter((u) => u.role === 'owner');

  return (
    <Surface name="account">
      <SurfaceMasthead title="Account" status={`Signed in as ${account.email}`} />

      <NameField initial={account.displayName} />

      <section className="editorial-band editorial-settings-panel">
        <div className="editorial-section-header">
          <h2 className="editorial-section-title">Download a copy</h2>
        </div>
        <p className="editorial-briefing__summary">
          Each universe downloads as one file: every record in it, and its pictures.
        </p>
        {account.universes.length === 0
          ? <p className="editorial-rail__note">You do not belong to any universe yet.</p>
          : (
            <div className="editorial-scanning-list">
              {account.universes.map((universe) => (
                <div className="editorial-action-row" key={universe.id}>
                  <div className="editorial-action-row__detail">
                    <span className="editorial-activity-row__title">{universe.title || 'Untitled universe'}</span>
                    <span className="editorial-activity-row__time">{universe.role === 'owner' ? 'Yours' : 'Shared with you'}</span>
                  </div>
                  <a className="editorial-link" href={editorialApi.universeExportUrl(universe.id)} download>Download</a>
                </div>
              ))}
            </div>
          )}
      </section>

      {account.signIn === 'site' && <RunnerList />}

      {account.isOperator && account.signIn === 'site' && <InviteList />}

      <PrivacyNoticeText notice={account.notice} />

      {account.signIn === 'site' && (
        <section className="editorial-band editorial-settings-panel">
          <div className="editorial-field__actions">
            <button
              type="button"
              className="editorial-button editorial-button--secondary"
              onClick={() => { void editorialApi.signOut().finally(() => window.location.assign('/')); }}
            >
              Sign out
            </button>
          </div>
        </section>
      )}

      {!account.isOperator && (
        <section className="editorial-band editorial-settings-panel">
          <div className="editorial-section-header">
            <h2 className="editorial-section-title">Delete your account</h2>
          </div>
          <p className="editorial-briefing__summary">
            {owned.length
              ? `This deletes ${owned.length} ${owned.length === 1 ? 'universe' : 'universes'} you own, for everyone in them, and your account. Download anything you want to keep first.`
              : 'This deletes your account.'}
          </p>
          <label className="editorial-form-label" htmlFor="account-delete-confirm">
            Type your email address to confirm
          </label>
          <input
            id="account-delete-confirm"
            className="editorial-field__input"
            type="email"
            autoComplete="off"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
          {deleteError && <p className="editorial-field__failed" role="alert">{deleteError}</p>}
          <div className="editorial-field__actions">
            <button
              type="button"
              className="editorial-button editorial-button--secondary"
              onClick={remove}
              disabled={deleting || confirm.trim().toLowerCase() !== account.email}
            >
              {deleting ? 'Deleting…' : 'Delete my account'}
            </button>
          </div>
          <p className="editorial-rail__note">This cannot be undone.</p>
        </section>
      )}
    </Surface>
  );
}
