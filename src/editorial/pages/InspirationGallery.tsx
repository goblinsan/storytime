import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faImage, faLayerGroup, faXmark } from '@fortawesome/free-solid-svg-icons';
import { StageError, editorialApi } from '../api';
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
 * quick pass shows it the first time it is seen, whatever agent answers;
 * without Codex signed in with ChatGPT it says what is missing.
 *
 * The arrow keys step through the pictures, the strip marks the one behind the
 * universe page and those with depth, and Close (or Escape) goes back to the
 * universe: "it was unclear how to get out of the inspiration mode". What can
 * be done with the picture sits under it as buttons in places that do not
 * move, not as text links in the corner ("I'm not a big fan of the text links
 * in the top right"), and the bar above keeps one height, so the picture does
 * not change size from one to the next.
 *
 * Giving a picture depth carries on when the gallery is left (the server
 * keeps what ChatGPT draws); only Stop stops it, and coming back shows how far
 * it has got.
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
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];

/** A picture being given depth, as the gallery shows it. */
type Working = { id: string; text: string; started: number };
/** How the last run ended, when it did not end with depth. */
type Ended = { id: string; stopped: boolean; outlineKept: boolean; said: string | null; message: string; told: boolean };

export default function InspirationGallery() {
  const { id: universeId = '', pictureId } = useParams();
  const navigate = useNavigate();
  const universe = useAsync((signal) => editorialApi.getUniverse(universeId, signal), [universeId]);
  const list = useAsync((signal) => editorialApi.getInspiration(universeId, signal), [universeId]);
  const [background, setBackground] = useState<string | null>(() => backgroundOf(universeId));
  const [making, setMaking] = useState<Working | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const [ended, setEnded] = useState<Ended | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Pictures given depth while the gallery was open: their quick pass plays the first time each is shown.
  const [fresh, setFresh] = useState<string[]>([]);
  const [said, setSaid] = useState('');
  const stream = useRef<AbortController | null>(null);
  const watching = useRef<Set<string>>(new Set());
  const focusNext = useRef<'stop' | 'after' | null>(null);
  const stopButton = useRef<HTMLButtonElement | null>(null);
  const tools = useRef<HTMLDivElement | null>(null);
  const thumbs = useRef<Array<HTMLAnchorElement | null>>([]);
  const strip = useRef<HTMLElement | null>(null);
  const stillness = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const pictures = list.data?.pictures ?? [];
  const depth = list.data?.depth ?? null;
  const depthNote = list.data?.depthNote ?? null;
  const giving = list.data?.giving ?? [];
  // Pictures with the same title are told apart by their place among them.
  const labels = pictures.map((p) => {
    const same = pictures.filter((o) => o.title === p.title);
    const n = same.indexOf(p);
    return same.length > 1 ? `${p.title}, the ${ORDINALS[n] ?? `number ${n + 1}`}` : p.title;
  });
  const at = Math.max(0, pictures.findIndex((p) => p.id === pictureId));
  const shown = pictures[at] ?? null;
  const label = labels[at] ?? '';
  const step = (by: number) => {
    if (!pictures.length) return;
    if (shown) setFresh((f) => f.filter((id) => id !== shown.id));
    setSaid('');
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
    if (!label) return undefined;
    const was = document.title;
    document.title = `${label} · Inspiration`;
    return () => { document.title = was; };
  }, [label]);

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

  // A run the server is carrying on with (begun before, or from another page) is watched until it ends; a picture
  // that has depth when it does gets its quick pass.
  useEffect(() => {
    const now = new Set(giving.map((g) => g.pictureId));
    for (const id of watching.current) {
      if (!now.has(id) && pictures.find((p) => p.id === id)?.layered) setFresh((f) => (f.includes(id) ? f : [...f, id]));
    }
    if (stopping && !now.has(stopping)) setStopping(null);
    watching.current = now;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data]);
  const { retry } = list;
  useEffect(() => {
    if (!giving.length || making) return undefined;
    const timer = window.setInterval(retry, 4000);
    return () => window.clearInterval(timer);
  }, [giving.length, making, retry]);

  const serverRun = shown ? giving.find((g) => g.pictureId === shown.id) : undefined;
  const runHere: Working | null = shown && making?.id === shown.id ? making
    : serverRun ? { id: serverRun.pictureId, text: serverRun.stage, started: serverRun.started } : null;
  const runAnywhere = making ?? (giving[0] ? { id: giving[0].pictureId, text: giving[0].stage, started: giving[0].started } : null);
  const runningHere = runHere?.id ?? null;
  useEffect(() => {
    if (!runningHere) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [runningHere]);
  // Leaving stops only the telling; the run carries on and keeps what it draws.
  useEffect(() => () => stream.current?.abort(), []);
  // Focus follows the run: to Stop when it begins, back to the picture's buttons when it ends (Try again, or the
  // depth button, or else Use as background).
  useLayoutEffect(() => {
    if (focusNext.current === 'stop' && stopButton.current) {
      stopButton.current.focus();
      focusNext.current = null;
    } else if (focusNext.current === 'after' && tools.current) {
      const next = tools.current.querySelector<HTMLButtonElement>('.uv-gallery__slot--end button:not(:disabled)') ?? tools.current.querySelector<HTMLButtonElement>('.uv-gallery__toggle');
      next?.focus();
      focusNext.current = null;
    }
  });

  const giveDepth = async () => {
    if (!shown || stream.current) return;
    const controller = new AbortController();
    stream.current = controller;
    const { id, title } = shown;
    const started = Date.now();
    setNow(started);
    setEnded(null);
    setSaid('');
    focusNext.current = 'stop';
    setMaking({ id, text: 'Asking ChatGPT to give it depth', started });
    try {
      await editorialApi.makeLayers(universeId, id, {
        signal: controller.signal,
        onStage: (stage) => { if ('text' in stage) setMaking((m) => (m?.id === id ? { ...m, text: stage.text } : m)); },
      });
      setFresh((f) => (f.includes(id) ? f : [...f, id]));
      setSaid(`${title} has depth now.`);
    } catch (e) {
      // The page went away: the run carries on without it.
      if (controller.signal.aborted) return;
      const told = e instanceof StageError;
      setEnded({
        id, told,
        stopped: told && e.stopped, outlineKept: told && e.outlineKept, said: told ? e.said : null,
        message: e instanceof Error ? e.message : 'Its depth could not be made.',
      });
    } finally {
      if (stream.current === controller) stream.current = null;
      setMaking((m) => (m?.id === id ? null : m));
      setStopping((s) => (s === id ? null : s));
      focusNext.current = 'after';
      list.retry();
    }
  };
  const stopDepth = (id: string) => {
    setStopping(id);
    void editorialApi.stopLayers(universeId, id).finally(() => list.retry());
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
  const behind = background === shown.id;
  // Depth is for pictures of scenes and people; a map has nothing near to set apart.
  const depthHere = !stillness && shown.kind !== 'map';
  const endedHere = ended?.id === shown.id ? ended : null;
  const elsewhere = runAnywhere && runAnywhere.id !== shown.id ? labels[pictures.findIndex((p) => p.id === runAnywhere.id)] ?? 'another picture' : null;
  const offer = (note: ReactNode) => (
    <>
      <span className="uv-gallery__controls">
        <button type="button" className="editorial-button editorial-button--secondary" disabled={Boolean(runAnywhere)}
          aria-describedby="uv-gallery-depth-note" onClick={() => void giveDepth()}>
          <FontAwesomeIcon icon={faLayerGroup} aria-hidden="true" />Give it depth
        </button>
      </span>
      <span className="uv-gallery__note" id="uv-gallery-depth-note">{note}</span>
    </>
  );
  const depthTool = (() => {
    if (!depthHere) return null;
    if (runHere) {
      const long = now - runHere.started > LONG_MS;
      return (
        <>
          <span className="uv-gallery__controls">
            <button ref={stopButton} type="button" className="editorial-button editorial-button--secondary" disabled={stopping === runHere.id} onClick={() => stopDepth(runHere.id)}>
              {stopping === runHere.id ? 'Stopping' : 'Stop'}
            </button>
            <span className="uv-working__pulse" aria-hidden="true" />
            <span className="uv-gallery__clock" aria-hidden="true">{clock(now - runHere.started)}</span>
          </span>
          <span className="uv-gallery__note" role="status">
            {runHere.text}{long ? '. Taking longer than usual: ChatGPT can be slow when it is busy' : ''}
          </span>
        </>
      );
    }
    if (endedHere?.stopped) {
      return offer(endedHere.outlineKept ? 'Stopped. The outline ChatGPT drew is kept for next time.' : 'Stopped. Nothing was kept.');
    }
    if (endedHere) {
      const headline = !endedHere.told ? endedHere.message
        : `ChatGPT didn't finish. ${endedHere.outlineKept ? 'The outline is kept: trying again asks for one picture.' : 'Nothing was kept; your picture is unchanged.'}`;
      return (
        <>
          <span className="uv-gallery__controls">
            <button type="button" className="editorial-button editorial-button--secondary" onClick={() => void giveDepth()}>Try again</button>
            <button type="button" className="editorial-button editorial-button--icon" aria-label="Dismiss" onClick={() => setEnded(null)}>
              <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
            </button>
          </span>
          <span className="uv-gallery__note uv-gallery__note--failed" role="alert">
            {headline}
            {endedHere.said && <details className="uv-gallery__said"><summary>What Codex said</summary>{endedHere.said}</details>}
          </span>
        </>
      );
    }
    if (shown.layered) return <span className="uv-gallery__controls uv-gallery__has"><FontAwesomeIcon icon={faLayerGroup} aria-hidden="true" />It has depth</span>;
    if (depth === 'chatgpt') return offer(elsewhere ? `ChatGPT is still working on ${elsewhere}.` : 'Asks ChatGPT for two new pictures; about two minutes.');
    if (depth === 'needs-chatgpt') return <span className="uv-gallery__note uv-gallery__note--alone">To give a picture depth: {depthNote}</span>;
    return null;
  })();
  const stepButton = (by: -1 | 1, where: 'stage' | 'row') => (
    <button type="button" className={`editorial-button editorial-button--ghost uv-gallery__step uv-gallery__step--${by < 0 ? 'back' : 'on'} uv-gallery__step--${where}`}
      aria-label={by < 0 ? 'The picture before' : 'The next picture'} onClick={() => step(by)}>{by < 0 ? '‹' : '›'}</button>
  );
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
        <Drift universeId={universeId} picture={shown} fit="whole" sweep={fresh.includes(shown.id)} label={label} className="uv-gallery__drift" />
        {stepButton(-1, 'stage')}
        {stepButton(1, 'stage')}
      </main>
      <div className="uv-gallery__tools" role="group" aria-label="This picture" ref={tools}>
        {stepButton(-1, 'row')}
        <div className="uv-gallery__slot uv-gallery__slot--start">
          <span className="uv-gallery__controls">
            <button type="button" className={`editorial-button editorial-button--secondary uv-gallery__toggle${behind ? ' uv-gallery__toggle--on' : ''}`}
              aria-pressed={behind} onClick={() => setBehind(behind ? null : shown.id)}>
              <FontAwesomeIcon icon={behind ? faCheck : faImage} aria-hidden="true" />Use as background
            </button>
          </span>
          <span className="uv-gallery__note">{behind ? 'Behind the universe page, on this computer. Press again to stop.' : ''}</span>
        </div>
        <div className="uv-gallery__slot uv-gallery__slot--end">{depthTool}</div>
        {stepButton(1, 'row')}
      </div>
      <nav className="uv-gallery__strip" aria-label="The universe's pictures" ref={strip}>
        {pictures.map((p, i) => (
          <Link key={p.id} ref={(el) => { thumbs.current[i] = el; }} className="uv-gallery__thumb" to={inspirationPath(universeId, p.id)} replace
            aria-current={i === at ? 'true' : undefined}
            aria-label={[labels[i], background === p.id ? 'behind the universe page' : '', p.layered ? 'has depth' : ''].filter(Boolean).join(', ')}>
            <img src={mediaUrl(p.url)} alt="" loading="lazy" />
            {background === p.id && <span className="uv-gallery__tag" aria-hidden="true">Background</span>}
            {p.layered && <span className="uv-gallery__deep" aria-hidden="true"><FontAwesomeIcon icon={faLayerGroup} /></span>}
          </Link>
        ))}
      </nav>
    </>,
  );
}
