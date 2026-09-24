import { useState } from 'react';
import { editorialApi, type AccountInfo } from '../api';
import Surface from './Surface';
import SurfaceMasthead from './SurfaceMasthead';
import PrivacyNoticeText from './PrivacyNoticeText';

/**
 * Shown in place of every page on the public site until the signed-in person
 * has read the privacy notice and said yes. The server refuses their data
 * until then anyway; this is where they can say it.
 */
export default function ConsentGate({ account, onAccepted }: { account: AccountInfo; onAccepted: () => void }) {
  const [name, setName] = useState(account.displayName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = async () => {
    setSaving(true);
    setError(null);
    try {
      await editorialApi.acceptNotice(account.notice.version, name);
      onAccepted();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  return (
    <Surface name="privacy-notice">
      <SurfaceMasthead title={account.notice.title} status={`Signed in as ${account.email}`} />
      <PrivacyNoticeText notice={account.notice} />
      <section className="editorial-band editorial-settings-panel">
        <div className="editorial-section-header">
          <h2 className="editorial-section-title">Your name</h2>
        </div>
        <label className="editorial-form-label" htmlFor="consent-name">How your name should appear to the people you share with</label>
        <input
          id="consent-name"
          className="editorial-field__input"
          type="text"
          autoComplete="name"
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        {error && <p className="editorial-field__failed" role="alert">{error}</p>}
        <div className="editorial-field__actions">
          <button type="button" className="editorial-button" onClick={accept} disabled={saving || !name.trim()}>
            {saving ? 'Saving…' : 'I have read this, continue'}
          </button>
        </div>
        <p className="editorial-rail__note">
          If you would rather not, close this page. Nothing of yours has been stored beyond your email address.
        </p>
      </section>
    </Surface>
  );
}
