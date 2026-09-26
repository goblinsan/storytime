import { useState } from 'react';
import { editorialApi } from '../api';
import { useAsync } from '../useAsync';
import { ErrorState, LoadingState } from './StateViews';

const pairingCode = () => new URLSearchParams(window.location.search).get('pair') ?? '';

function forgetCodeInAddress() {
  const url = new URL(window.location.href);
  url.searchParams.delete('pair');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

const seen = (at: string | null) => {
  if (!at) return 'Not connected since it was added';
  const minutes = (Date.now() - new Date(at).getTime()) / 60_000;
  if (minutes < 2) return 'Connected now';
  return `Last connected ${new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
};

/**
 * The computers whose own agent answers this account's requests, and the
 * place a new one is approved: the runner opens /account?pair=CODE and the
 * author checks the code matches what the computer shows.
 */
export default function RunnerList() {
  const runners = useAsync((signal) => editorialApi.listRunners(signal), []);
  const [code, setCode] = useState(pairingCode);
  // Opened from a runner's pairing link: the one time the form is shown.
  const [pairing] = useState(() => Boolean(pairingCode()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approved, setApproved] = useState<string | null>(null);

  const change = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await work(); runners.retry(); } catch (e: unknown) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  const approve = () => change(async () => {
    const result = await editorialApi.approveRunner(code);
    setApproved(result.name);
    setCode('');
    forgetCodeInAddress();
  });

  return (
    <section className="editorial-band editorial-settings-panel" id="your-agent">
      <div className="editorial-section-header">
        <h2 className="editorial-section-title">Contesora Desk</h2>
      </div>
      <p className="editorial-briefing__summary">
        Contesora on your Mac: your universe kept where you choose, on the Mac itself or in your own Postgres, and your own agent, Claude Code or Codex, answering your requests and talking things over with you in Collaborate. You choose how much the agent may do.
      </p>
      <div className="editorial-field__actions">
        <a className="editorial-button editorial-button--secondary" href={editorialApi.deskDownloadUrl()}>
          Download Contesora Desk for Mac
        </a>
      </div>
      <p className="editorial-rail__note">
        For Macs with Apple silicon. Open the download, drag Contesora Desk to Applications, and open it. It is not signed by Apple yet, so the first time macOS refuses: open System Settings, then Privacy &amp; Security, and choose Open Anyway.
      </p>
      {approved && <p className="editorial-rail__note" role="status">Connected {approved}. It starts answering once it is running.</p>}
      {/* Connecting a computer to universes kept here: the runner from before
          Desk 0.2, which a pairing link still opens and which can be removed
          here. Desk 0.2 keeps a universe on the author's side and needs none of it. */}
      {(pairing || (runners.status === 'ready' && runners.data.length > 0)) && (
        <h3 className="editorial-section-title">Computers answering for universes kept here</h3>
      )}
      {pairing && (
      <form onSubmit={(event) => { event.preventDefault(); void approve(); }}>
        <label className="editorial-form-label" htmlFor="runner-code">Code shown on your computer</label>
        <input
          id="runner-code"
          className="editorial-field__input"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="ABCD-2345"
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        {code && <p className="editorial-rail__note">Approve only a code your own computer is showing you now.</p>}
        {error && <p className="editorial-field__failed" role="alert">{error}</p>}
        <div className="editorial-field__actions">
          <button type="submit" className="editorial-button editorial-button--secondary" disabled={busy || !code.trim()}>Connect this computer</button>
        </div>
      </form>
      )}
      {runners.status === 'loading' && <LoadingState label="Reading your computers…" />}
      {runners.status === 'error' && <ErrorState title="Could not load your computers" error={runners.error} onRetry={runners.retry} />}
      {runners.status === 'ready' && runners.data.length > 0 && (
        <div className="editorial-scanning-list">
          {runners.data.map((runner) => (
            <div className="editorial-action-row" key={runner.id}>
              <div className="editorial-action-row__detail">
                <span className="editorial-activity-row__title">{runner.name || 'Unnamed computer'}</span>
                <span className="editorial-activity-row__time">{seen(runner.lastSeenAt)}</span>
              </div>
              <button
                type="button"
                className="editorial-button editorial-button--ghost"
                disabled={busy}
                onClick={() => { void change(() => editorialApi.removeRunner(runner.id)); }}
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
