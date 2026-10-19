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
 * (Use as background)"): the universe's pictures, one at a time, whole, each
 * drifting slowly. "Use as background" puts the picture behind the universe
 * page. "Give it depth" asks the author's ChatGPT, through Codex, for the
 * outline of what is near and the far scene behind it, once
 * (server/pictureLayers.js); from then on the two layers move apart, and one
 * quick pass shows it. With another agent it says it needs ChatGPT.
 *
 * The arrow keys step through the pictures, the strip marks the one behind the
 * universe page, and Escape goes back to the universe.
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
  const [swept, setSwept] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const thumbs = useRef<Array<HTMLAnchorElement | null>>([]);
  const stillness = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const pictures = list.data?.pictures ?? [];
  const depth = list.data?.depth ?? null;
  // Pictures with the same title are told apart by their place among them.
  const labels = pictures.map((p) => {
    const same = pictures.filter((o) => o.title === p.title);
    return same.length > 1 ? `${p.title} (${same.indexOf(p) + 1} of ${same.length})` : p.title;
  });
  const at = Math.max(0, pictures.findIndex((p) => p.id === pictureId));
  const shown = pictures[at] ?? null;
  const step = (by: number) => {
    if (!pictures.length) return;
    setSwept(null);
    navigate(inspirationPath(universeId, pictures[(at + by + pictures.length) % pictures.length].id), { replace: true });
  };
  const back = () => navigate(viewPath(universeId), { state: { whole: true }, replace: true });
  // The current picture's thumbnail stays in sight in the strip.
  useEffect(() => { thumbs.current[at]?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [at, pictures.length]);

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
    setMaking({ id: shown.id, text: 'Asking ChatGPT to give it depth', started });
    try {
      await editorialApi.makeLayers(universeId, shown.id, {
        signal: controller.signal,
        onStage: (stage) => { if ('text' in stage) setMaking((m) => (m ? { ...m, text: stage.text } : m)); },
      });
      setSwept(shown.id);
      list.retry();
    } catch (e) {
      if (!controller.signal.aborted) setFailed({ id: shown.id, message: e instanceof Error ? e.message : 'Its layers could not be made.' });
    } finally {
      stop.current = null;
      setMaking(null);
    }
  };
  const setBehind = (pictureId: string | null) => {
    chooseBackground(universeId, pictureId);
    setBackground(pictureId);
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
  const label = labels[at];
  return frame(
    <>
      <header className="uv-gallery__bar">
        <Link className="editorial-link" to={viewPath(universeId)} state={{ whole: true }}>{universe.data?.title ?? 'The universe'}</Link>
        <h1 className="uv-gallery__title">{label}</h1>
        <span className="uv-gallery__count">{at + 1} of {pictures.length}</span>
        <p className="uv-hidden" role="status">{`${label}, ${at + 1} of ${pictures.length}`}</p>
        <span className="uv-gallery__acts">
          {!shown.layered && depth === 'chatgpt' && !stillness && (
            <span className="uv-gallery__depth">
              <button type="button" className="editorial-link" disabled={Boolean(making)} onClick={() => void giveDepth()}>Give it depth</button>
              <span className="uv-gallery__aside">Your ChatGPT paints the far scene and outlines what is near, once. About two minutes.</span>
            </span>
          )}
          {!shown.layered && depth === 'needs-chatgpt' && !stillness && (
            <span className="uv-gallery__aside">Giving a picture depth needs ChatGPT: choose Codex as your agent in Desk settings.</span>
          )}
          {shown.layered && <span className="uv-gallery__status">It has depth</span>}
          {background === shown.id ? (
            <>
              <span className="uv-gallery__status">Behind the universe page</span>
              <button type="button" className="editorial-link" onClick={() => setBehind(null)}>Stop using it</button>
            </>
          ) : (
            <button type="button" className="editorial-button editorial-button--secondary" onClick={() => setBehind(shown.id)}>Use as background</button>
          )}
        </span>
      </header>
      <main className="uv-gallery__stage">
        <Drift universeId={universeId} picture={shown} fit="whole" sweep={swept === shown.id} className="uv-gallery__drift" />
        <button type="button" className="editorial-button editorial-button--ghost uv-gallery__step uv-gallery__step--back" aria-label="The picture before" onClick={() => step(-1)}>‹</button>
        <button type="button" className="editorial-button editorial-button--ghost uv-gallery__step uv-gallery__step--on" aria-label="The next picture" onClick={() => step(1)}>›</button>
        {(busyHere || failed?.id === shown.id) && (
          <div className="uv-gallery__note">
            {busyHere && making ? (
              <div className="uv-working">
                <span className="uv-working__pulse" aria-hidden="true" />
                <div className="uv-working__words">
                  <p className="uv-working__what" role="status">{making.text}. Leaving the gallery stops it.</p>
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
          <Link key={p.id} ref={(el) => { thumbs.current[i] = el; }} className="uv-gallery__thumb" to={inspirationPath(universeId, p.id)} replace
            aria-current={i === at ? 'true' : undefined} aria-label={background === p.id ? `${labels[i]}, behind the universe page` : labels[i]}>
            <img src={mediaUrl(p.url)} alt="" loading="lazy" />
            {background === p.id && <span className="uv-gallery__tag" aria-hidden="true">Background</span>}
          </Link>
        ))}
      </nav>
    </>,
  );
}
