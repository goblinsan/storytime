import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { editorialApi } from '../api';
import Drift from '../components/Drift';
import { ErrorState, LoadingState } from '../components/StateViews';
import { backgroundOf, chooseBackground } from '../inspiration';
import { mediaUrl } from '../mediaUrl';
import { inspirationPath, viewPath } from '../paths';
import { themeStyle } from '../themes';
import { useAsync } from '../useAsync';
import '../styles/universe-view.css';

/**
 * Inspiration (docs/story-shaping-intent.md, "Inspiration"; 2026-10-19: "an
 * Inspiration Gallery that you can view like a picture viewer - then select
 * (Use as background)"): the universe's pictures, one at a time, each drifting
 * slowly. "Give it depth" has the picture service separate its subject from its
 * background, once, and from then on the two drift apart. "Use as background"
 * puts the picture behind the universe page.
 *
 * The arrow keys step through the pictures and Escape goes back to the universe.
 */

const appearanceNow = (): 'light' | 'dark' => {
  try {
    const stored = window.localStorage.getItem('editorial.appearance');
    if (stored === 'dark' || stored === 'light') return stored;
  } catch { /* the system's */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export default function InspirationGallery() {
  const { id: universeId = '', pictureId } = useParams();
  const navigate = useNavigate();
  const universe = useAsync((signal) => editorialApi.getUniverse(universeId, signal), [universeId]);
  const list = useAsync((signal) => editorialApi.getInspiration(universeId, signal), [universeId]);
  const [background, setBackground] = useState<string | null>(() => backgroundOf(universeId));
  const [making, setMaking] = useState<{ id: string; text: string; started: number } | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const stop = useRef<AbortController | null>(null);
  const pictures = list.data?.pictures ?? [];
  const at = Math.max(0, pictures.findIndex((p) => p.id === pictureId));
  const shown = pictures[at] ?? null;
  const step = (by: number) => {
    if (!pictures.length) return;
    navigate(inspirationPath(universeId, pictures[(at + by + pictures.length) % pictures.length].id), { replace: true });
  };
  const back = () => navigate(viewPath(universeId), { state: { whole: true } });

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'Escape') back();
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });

  useEffect(() => {
    if (!making) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [making]);
  useEffect(() => () => stop.current?.abort(), []);

  const giveDepth = async () => {
    if (!shown || stop.current) return;
    const controller = new AbortController();
    stop.current = controller;
    const started = Date.now();
    setNow(started);
    setFailed(null);
    setMaking({ id: shown.id, text: `Asking the picture service to separate ${shown.title}`, started });
    try {
      await editorialApi.makeLayers(universeId, shown.id, {
        signal: controller.signal,
        onStage: (stage) => { if ('text' in stage) setMaking((m) => (m ? { ...m, text: stage.text } : m)); },
      });
      list.retry();
    } catch (e) {
      if (!controller.signal.aborted) setFailed({ id: shown.id, message: e instanceof Error ? e.message : 'Its layers could not be made.' });
    } finally {
      stop.current = null;
      setMaking(null);
    }
  };
  const toggleBackground = () => {
    if (!shown) return;
    const next = background === shown.id ? null : shown.id;
    chooseBackground(universeId, next);
    setBackground(next);
  };

  const appearance = appearanceNow();
  const frame = (body: ReactNode) => (
    <div className="editorial-app uview uv-gallery" style={themeStyle(universe.data?.themeId ?? 'neutral-codex', null, appearance)} data-appearance={appearance}>{body}</div>
  );
  if (list.error) return frame(<ErrorState title="The pictures could not be opened" error={list.error} onRetry={list.retry} />);
  if (!list.data) return frame(<LoadingState label="Opening the pictures" />);
  if (!shown) {
    return frame(
      <div className="uv-gallery__empty">
        <p>This universe has no pictures yet. Draw some from anything in it, then come back.</p>
        <button type="button" className="editorial-button editorial-button--secondary" onClick={back}>Back to the universe</button>
      </div>,
    );
  }
  const busyHere = making?.id === shown.id;
  return frame(
    <>
      <header className="uv-gallery__bar">
        <Link className="editorial-link" to={viewPath(universeId)} state={{ whole: true }}>{universe.data?.title ?? 'The universe'}</Link>
        <h1 className="uv-gallery__title">{shown.title}</h1>
        <span className="uv-gallery__count">{at + 1} of {pictures.length}</span>
        <span className="uv-gallery__acts">
          {shown.layered
            ? <span className="uv-gallery__depth">It has depth</span>
            : <button type="button" className="editorial-button editorial-button--secondary" disabled={Boolean(making)} onClick={() => void giveDepth()}>Give it depth</button>}
          <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={background === shown.id} onClick={toggleBackground}>
            {background === shown.id ? 'The universe page’s background' : 'Use as background'}
          </button>
        </span>
      </header>
      <main className="uv-gallery__stage">
        <Drift key={shown.id} universeId={universeId} picture={shown} className="uv-gallery__drift" />
        <button type="button" className="editorial-button editorial-button--ghost uv-gallery__step uv-gallery__step--back" aria-label="The picture before" onClick={() => step(-1)}>‹</button>
        <button type="button" className="editorial-button editorial-button--ghost uv-gallery__step uv-gallery__step--on" aria-label="The next picture" onClick={() => step(1)}>›</button>
        {(busyHere || failed?.id === shown.id) && (
          <div className="uv-gallery__note">
            {busyHere && making ? (
              <div className="uv-working">
                <span className="uv-working__pulse" aria-hidden="true" />
                <div className="uv-working__words">
                  <p className="uv-working__what" role="status">{making.text}</p>
                  <p className="uv-working__clock" aria-hidden="true">{clock(now - making.started)}</p>
                </div>
                <button type="button" className="editorial-button editorial-button--ghost" onClick={() => stop.current?.abort()}>Stop</button>
              </div>
            ) : <p className="uv-error" role="alert">{failed?.message}</p>}
          </div>
        )}
      </main>
      <nav className="uv-gallery__strip" aria-label="The universe's pictures">
        {pictures.map((p, i) => (
          <Link key={p.id} className="uv-gallery__thumb" to={inspirationPath(universeId, p.id)} replace aria-current={i === at ? 'true' : undefined} aria-label={p.title}>
            <img src={mediaUrl(p.url)} alt="" loading="lazy" />
          </Link>
        ))}
      </nav>
    </>,
  );
}
