import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faImage, faLayerGroup, faXmark } from '@fortawesome/free-solid-svg-icons';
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
 * quick pass shows it, whatever agent answers; without Codex signed in with
 * ChatGPT it says what is missing.
 *
 * The arrow keys step through the pictures, the strip marks the one behind the
 * universe page, and Close (or Escape) goes back to the universe: "it was
 * unclear how to get out of the inspiration mode". What can be done with the
 * picture sits under it as buttons, not as text links in the corner ("I'm not
 * a big fan of the text links in the top right"), and the bar above keeps one
 * height, so the picture does not change size from one to the next.
 */

const appearanceNow = (): 'light' | 'dark' => {
  try {
    const stored = window.localStorage.getItem('editorial.appearance');
    if (stored === 'dark' || stored === 'light') return stored;
  } catch { /* the system's */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// Past this, the wait is said to be long: each drawing usually takes about a minute.
const LONG_MS = 4 * 60_000;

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
  const [said, setSaid] = useState('');
  const stop = useRef<AbortController | null>(null);
  const thumbs = useRef<Array<HTMLAnchorElement | null>>([]);
  const strip = useRef<HTMLElement | null>(null);
  const stillness = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const pictures = list.data?.pictures ?? [];
  const depth = list.data?.depth ?? null;
  const depthNote = list.data?.depthNote ?? null;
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
  // The current picture's thumbnail stays in sight in the strip. Scrolled by hand: scrollIntoView moved where the
  // first Tab lands, into the middle of the strip, past Close and the picture's buttons.
  useEffect(() => {
    const thumb = thumbs.current[at];
    const row = strip.current;
    if (!thumb || !row) return;
    row.scrollLeft = thumb.offsetLeft - (row.clientWidth - thumb.offsetWidth) / 2;
  }, [at, pictures.length]);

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
    setSaid('');
    try {
      await editorialApi.makeLayers(universeId, shown.id, {
        signal: controller.signal,
        onStage: (stage) => { if ('text' in stage) setMaking((m) => (m ? { ...m, text: stage.text } : m)); },
      });
      setSwept(shown.id);
      setSaid(`${shown.title} has depth now.`);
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
  const behind = background === shown.id;
  // Depth is for pictures of scenes and people; a map has nothing near to set apart.
  const depthHere = !stillness && shown.kind !== 'map';
  const elsewhere = making && !busyHere ? pictures.find((p) => p.id === making.id)?.title ?? 'another picture' : null;
  const depthTool = (() => {
    if (!depthHere) return null;
    if (busyHere && making) {
      return (
        <span className="uv-gallery__working">
          <span className="uv-working__pulse" aria-hidden="true" />
          <span className="uv-gallery__what">
            {making.text}{now - making.started > LONG_MS ? '. Taking longer than usual: ChatGPT can be slow when it is busy' : ''}
          </span>
          <span className="uv-gallery__clock" aria-hidden="true">{clock(now - making.started)}</span>
          <button type="button" className="editorial-button editorial-button--ghost" onClick={() => stop.current?.abort()}>Stop</button>
        </span>
      );
    }
    if (failed?.id === shown.id) {
      return (
        <span className="uv-gallery__working">
          <span className="uv-gallery__failed" role="alert">{failed.message}</span>
          <button type="button" className="editorial-button editorial-button--secondary" onClick={() => void giveDepth()}>Try again</button>
          <button type="button" className="editorial-button editorial-button--icon" aria-label="Dismiss" onClick={() => setFailed(null)}>
            <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
          </button>
        </span>
      );
    }
    if (shown.layered) return <span className="uv-gallery__has"><FontAwesomeIcon icon={faLayerGroup} aria-hidden="true" />It has depth</span>;
    if (depth === 'chatgpt') {
      return (
        <>
          <button type="button" className="editorial-button editorial-button--secondary uv-gallery__tool" disabled={Boolean(making)}
            aria-describedby="uv-gallery-depth-about" onClick={() => void giveDepth()}>
            <FontAwesomeIcon icon={faLayerGroup} aria-hidden="true" />Give it depth
          </button>
          <span className="uv-gallery__aside" id="uv-gallery-depth-about">
            {elsewhere ? `ChatGPT is still working on ${elsewhere}.` : 'Uses two of your ChatGPT pictures; about two minutes.'}
          </span>
        </>
      );
    }
    if (depth === 'needs-chatgpt') return <span className="uv-gallery__aside">To give a picture depth: {depthNote}</span>;
    return null;
  })();
  return frame(
    <>
      <header className="uv-gallery__bar">
        <button type="button" className="editorial-button editorial-button--secondary uv-gallery__close" onClick={back}
          aria-keyshortcuts="Escape" title={`Back to ${universe.data?.title ?? 'the universe'} (Esc)`}>
          <FontAwesomeIcon icon={faXmark} aria-hidden="true" />Close
        </button>
        <h1 className="uv-gallery__title">{label}</h1>
        <span className="uv-gallery__count">{at + 1} of {pictures.length}</span>
        <p className="uv-hidden" role="status">{said || `${label}, ${at + 1} of ${pictures.length}`}</p>
      </header>
      <main className="uv-gallery__stage">
        <Drift universeId={universeId} picture={shown} fit="whole" sweep={swept === shown.id} className="uv-gallery__drift" />
        <button type="button" className="editorial-button editorial-button--ghost uv-gallery__step uv-gallery__step--back" aria-label="The picture before" onClick={() => step(-1)}>‹</button>
        <button type="button" className="editorial-button editorial-button--ghost uv-gallery__step uv-gallery__step--on" aria-label="The next picture" onClick={() => step(1)}>›</button>
      </main>
      <div className="uv-gallery__tools" aria-label="This picture">
        <button type="button" className={`editorial-button editorial-button--secondary uv-gallery__tool${behind ? ' uv-gallery__tool--on' : ''}`}
          aria-pressed={behind} onClick={() => setBehind(behind ? null : shown.id)} title={behind ? 'Press again to stop using it' : undefined}>
          <FontAwesomeIcon icon={behind ? faCheck : faImage} aria-hidden="true" />{behind ? 'Behind the universe page' : 'Use as background'}
        </button>
        {depthTool}
      </div>
      <nav className="uv-gallery__strip" aria-label="The universe's pictures" ref={strip}>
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
