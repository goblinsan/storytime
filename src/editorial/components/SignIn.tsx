import { useEffect, useState } from 'react';
import { editorialApi } from '../api';
import { useAsync } from '../useAsync';
import { rememberPairing } from '../pairing';
import Surface from './Surface';
import SurfaceMasthead from './SurfaceMasthead';
import { ErrorState, LoadingState } from './StateViews';

/** What the address bar says about a sign-in that has just come back. */
const OUTCOMES: Record<string, string> = {
  'not-invited': 'That address has not been invited yet. Ask the person who told you about Contesora to invite it.',
  cancelled: 'Signing in was cancelled.',
  failed: 'Signing in did not work. Try again.',
};

/**
 * The public site's front door, shown in place of every page to somebody not
 * signed in. It also finishes an emailed link: the link opens this page, and a
 * button, not the opening, signs in, because mail scanners open links.
 */
export default function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const providers = useAsync((signal) => editorialApi.signInProviders(signal), []);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const params = new URLSearchParams(window.location.search);
  const signin = params.get('signin') ?? '';
  const outcome = OUTCOMES[signin] ?? null;
  const token = signin && !outcome ? signin : null;
  const pairing = params.get('pair');
  useEffect(() => { if (pairing) rememberPairing(pairing); }, [pairing]);

  const clearQuery = () => window.history.replaceState(null, '', window.location.pathname);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await work(); } catch (e: unknown) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  const finish = () => run(async () => {
    await editorialApi.finishSignIn(token ?? '');
    clearQuery();
    // The sign-in page has nothing to show a signed-in person: go home.
    if (window.location.pathname === '/signin') window.location.assign('/');
    else onSignedIn();
  });
  const sendLink = () => run(async () => {
    const answer = await editorialApi.sendSignInLink(email);
    setSaid(answer.message);
  });

  if (token) {
    return (
      <Surface name="sign-in">
        <SurfaceMasthead title="Sign in to Contesora" status="" />
        <section className="editorial-band editorial-settings-panel">
          <p className="editorial-briefing__summary">You followed a sign-in link. Finish signing in on this device:</p>
          {error && <p className="editorial-field__failed" role="alert">{error}</p>}
          <div className="editorial-field__actions">
            <button type="button" className="editorial-button" onClick={finish} disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </div>
        </section>
      </Surface>
    );
  }

  if (providers.status === 'loading') return <Surface name="sign-in"><LoadingState label="Opening the door…" /></Surface>;
  if (providers.status === 'error') {
    return <Surface name="sign-in"><ErrorState title="Could not load the sign-in" error={providers.error} onRetry={providers.retry} /></Surface>;
  }
  const ways = providers.data;

  return (
    <Surface name="sign-in">
      <SurfaceMasthead title="Sign in to Contesora" status={ways.signup === 'invite' ? 'By invitation' : ''} />
      {outcome && (
        <section className="editorial-band editorial-settings-panel">
          <p className="editorial-field__failed" role="alert">{outcome}</p>
        </section>
      )}
      {(ways.google || ways.github || ways.apple) && (
        <section className="editorial-band editorial-settings-panel">
          <div className="editorial-section-header">
            <h2 className="editorial-section-title">With an account you already have</h2>
          </div>
          <div className="editorial-field__actions">
            {ways.google && <a className="editorial-button" href={editorialApi.googleSignInUrl()}>Continue with Google</a>}
            {ways.github && <a className="editorial-button" href={editorialApi.githubSignInUrl()}>Continue with GitHub</a>}
            {ways.apple && <a className="editorial-button" href={editorialApi.appleSignInUrl()}>Continue with Apple</a>}
          </div>
        </section>
      )}
      {ways.email && (
        <section className="editorial-band editorial-settings-panel">
          <div className="editorial-section-header">
            <h2 className="editorial-section-title">With a link by email</h2>
          </div>
          <form onSubmit={(event) => { event.preventDefault(); void sendLink(); }}>
            <label className="editorial-form-label" htmlFor="sign-in-email">Your email address</label>
            <input
              id="sign-in-email"
              className="editorial-field__input"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            {error && <p className="editorial-field__failed" role="alert">{error}</p>}
            {said && <p className="editorial-rail__note" role="status">{said}</p>}
            <div className="editorial-field__actions">
              <button type="submit" className="editorial-button editorial-button--secondary" disabled={busy || !email}>
                {busy ? 'Sending…' : 'Email me a link'}
              </button>
            </div>
          </form>
        </section>
      )}
      {!ways.google && !ways.github && !ways.apple && !ways.email && (
        <section className="editorial-band editorial-settings-panel">
          <p className="editorial-briefing__summary">Signing in is not set up on this site yet.</p>
        </section>
      )}
      <section className="editorial-band editorial-settings-panel">
        <p className="editorial-rail__note">
          <a className="editorial-link" href="/privacy">Privacy policy</a>
          {' · '}
          <a className="editorial-link" href="/terms">Terms of service</a>
        </p>
      </section>
    </Surface>
  );
}
