import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faImage, faLayerGroup, faXmark } from '@fortawesome/free-solid-svg-icons';
import { DESK_BUILD } from '../account';
import { StageError, editorialApi, type InspirationList } from '../api';
import Drift from '../components/Drift';
import { ErrorState, LoadingState } from '../components/StateViews';
import { backgroundOf, chooseBackground } from '../inspiration';
import { mediaUrl } from '../mediaUrl';
import { inspirationPath, viewPath } from '../paths';
import { appearanceNow } from '../looks/choices';
import { contextStyle, useTheme } from '../looks/useTheme';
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
 * universe page, those with depth and the one being given depth, and Close
 * (or Escape) goes back to the universe: "it was unclear how to get out of the
 * inspiration mode". What can be done with the picture sits under it as
 * buttons in places that do not move, not as text links in the corner ("I'm
 * not a big fan of the text links in the top right"), and the bar above keeps
 * one height, so the picture does not change size from one to the next.
 *
 * Giving a picture depth carries on when the gallery is left (the server
 * keeps what ChatGPT draws); only Stop stops it. Coming back shows how far it
 * has got, and how it ended, whether this page began it or not.
 */

const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// Past this, the wait is said to be long: each drawing usually takes about a minute.
const LONG_MS = 4 * 60_000;
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];

/** A picture being given depth, as the gallery shows it. */
type Working = { id: string; text: string; started: number };
/** How the last run for a picture ended, when it did not end with depth; `away` when it ended with no gallery watching. */
type Ended = { id: string; stopped: boolean; outlineKept: boolean; said: string | null; message: string; told: boolean; away?: string; by?: 'chatgpt' | 'contesora' };

// Endings the author has dismissed, by picture and when, so one seen is not told again.
const SEEN = 'contesora.inspiration.seenEndings';
const readSeen = (): string[] => { try { return JSON.parse(window.localStorage.getItem(SEEN) ?? '[]'); } catch { return []; } };

export default function InspirationGallery() {
  const { id: universeId = '', pictureId } = useParams();
  const navigate = useNavigate();
  const { theme } = useTheme(universeId);
  const universe = useAsync((signal) => editorialApi.getUniverse(universeId, signal), [universeId]);
  const list = useAsync((signal) => editorialApi.getInspiration(universeId, signal), [universeId]);
  // A refresh that fails leaves the gallery as it was, saying so, rather than replacing it with an error.
  const lastGood = useRef<InspirationList | null>(null);
  if (list.data) lastGood.current = list.data;
  const data = list.data ?? lastGood.current;
  const unreachable = Boolean(list.error && lastGood.current);
  const [background, setBackground] = useState<string | null>(() => backgroundOf(universeId));
  const [making, setMaking] = useState<Working | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const [ended, setEnded] = useState<Ended | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Pictures given depth while the gallery was open: their quick pass plays the first time each is shown.
  const [fresh, setFresh] = useState<string[]>([]);
  const [said, setSaid] = useState('');
  const [seen, setSeen] = useState<string[]>(readSeen);
  // Depth made on this page, known before the list says so, so the offer does not flash back as it arrives.
  const [madeHere, setMadeHere] = useState<string[]>([]);
  const [saidOpen, setSaidOpen] = useState(false);
  // A moment after a run ends, its button ignores presses (a second press on Stop landed on Give it depth and began a
  // new paid run), and the list's entry for it, from before it ended, is not believed.
  const [justEnded, setJustEnded] = useState<string | null>(null);
  const saidBox = useRef<HTMLDetailsElement | null>(null);
  const stream = useRef<AbortController | null>(null);
  // Runs this page is hearing from as they go; any other run is watched through the list until it ends.
  const streamed = useRef<Set<string>>(new Set());
  const watching = useRef<Set<string>>(new Set());
  const focusNext = useRef<'stop' | 'after' | null>(null);
  const stopButton = useRef<HTMLButtonElement | null>(null);
  const tools = useRef<HTMLDivElement | null>(null);
  const thumbs = useRef<Array<HTMLAnchorElement | null>>([]);
  const strip = useRef<HTMLElement | null>(null);
  const stillness = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const pictures = data?.pictures ?? [];
  const depth = data?.depth ?? null;
  const depthNote = data?.depthNote ?? null;
  const giving = data?.giving ?? [];
  // Pictures with the same title are told apart by their place among them.
  const labels = pictures.map((p) => {
    const same = pictures.filter((o) => o.title === p.title);
    const n = same.indexOf(p);
    return same.length > 1 ? `${p.title}, the ${ORDINALS[n] ?? `number ${n + 1}`}` : p.title;
  });
  const nameOf = (id: string) => labels[pictures.findIndex((p) => p.id === id)] ?? 'A picture';
  const at = Math.max(0, pictures.findIndex((p) => p.id === pictureId));
  const shown = pictures[at] ?? null;
  const label = labels[at] ?? '';
  const step = (by: number) => {
    if (!pictures.length) return;
    if (shown) setFresh((f) => f.filter((id) => id !== shown.id));
    navigate(inspirationPath(universeId, pictures[(at + by + pictures.length) % pictures.length].id), { replace: true });
  };
  // Close goes back to where Inspiration was opened from (kept from the first arrival: stepping between pictures
  // replaces the address and would lose it), and to the universe as a whole when it was opened by its address.
  const cameFrom = useRef((useLocation().state as { from?: string } | null)?.from ?? null);
  const back = () => (cameFrom.current
    ? navigate(cameFrom.current, { replace: true })
    : navigate(viewPath(universeId), { state: { whole: true }, replace: true }));
  const sawEnding = (key: string | undefined) => {
    if (!key) return;
    setSeen((was) => {
      const next = [...was.filter((k) => k !== key), key].slice(-50);
      try { window.localStorage.setItem(SEEN, JSON.stringify(next)); } catch { /* not kept */ }
      return next;
    });
  };

  // What Codex said closes with Escape (without leaving the gallery) and with a click anywhere else.
  useEffect(() => {
    if (!saidOpen) return undefined;
    const away = (e: PointerEvent) => { if (!saidBox.current?.contains(e.target as Node)) setSaidOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [saidOpen]);

  // The pictures either side are made ready while the author looks, so a step shows the next one at once.
  const nextUrl = pictures.length > 1 ? mediaUrl(pictures[(at + 1) % pictures.length].url) : null;
  const beforeUrl = pictures.length > 1 ? mediaUrl(pictures[(at - 1 + pictures.length) % pictures.length].url) : null;
  // Kept, decoded, until used: an image let go is decoded again when shown, and the step showed nothing meanwhile.
  const readied = useRef(new Map<string, HTMLImageElement>());
  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const url of [nextUrl, beforeUrl]) {
        if (!url || readied.current.has(url)) continue;
        const image = new Image();
        image.src = url;
        image.decode().catch(() => {});
        readied.current.set(url, image);
        while (readied.current.size > 6) readied.current.delete(readied.current.keys().next().value as string);
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [nextUrl, beforeUrl]);

  // What was said about one picture is not said over the next, however it is reached.
  useEffect(() => { setSaid(''); }, [pictureId]);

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
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || saidOpen) return;
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"], details')) return;
      if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'Escape') back();
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });

  // A run this page is not hearing from is watched through the list until it ends: given depth, it plays its
  // quick pass when shown and is announced; stopped or failed, it says so, as a run begun here does.
  useEffect(() => {
    if (!data) return;
    const going = new Set(data.giving.map((g) => g.pictureId));
    for (const id of watching.current) {
      if (going.has(id) || streamed.current.has(id)) continue;
      if (data.pictures.find((p) => p.id === id)?.layered) {
        setFresh((f) => (f.includes(id) ? f : [...f, id]));
        setSaid(`${nameOf(id)} has depth now.`);
      } else {
        const e = data.ended?.find((x) => x.pictureId === id);
        if (e) {
          setEnded({ id, told: true, stopped: e.stopped, outlineKept: e.outlineKept, said: e.said, message: e.error, by: e.by });
          setSaid(e.stopped ? `Stopped giving ${nameOf(id)} depth.` : `${nameOf(id)} did not get depth: ChatGPT didn't finish.`);
        }
      }
      if (id === shown?.id) focusNext.current = 'after';
      setJustEnded(id);
    }
    if (stopping && !going.has(stopping)) setStopping(null);
    watching.current = going;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  const { retry } = list;
  useEffect(() => {
    if ((!giving.length || making) && !unreachable) return undefined;
    const timer = window.setInterval(retry, unreachable ? 5000 : 4000);
    return () => window.clearInterval(timer);
  }, [giving.length, making, unreachable, retry]);

  useEffect(() => {
    if (!justEnded) return undefined;
    const timer = window.setTimeout(() => setJustEnded(null), 900);
    return () => window.clearTimeout(timer);
  }, [justEnded]);
  const serverRun = shown && justEnded !== shown.id ? giving.find((g) => g.pictureId === shown.id) : undefined;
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
  // Focus follows the run, but only when it is where the author is working: to Stop when it begins, and back to
  // the picture's buttons when it ends (Try again, or the depth button, or else Use as background).
  useLayoutEffect(() => {
    if (!focusNext.current || !tools.current) return;
    const active = document.activeElement;
    const free = !active || active === document.body || tools.current.contains(active);
    if (!free) { focusNext.current = null; return; }
    if (focusNext.current === 'stop' && stopButton.current) {
      stopButton.current.focus();
      focusNext.current = null;
    } else if (focusNext.current === 'after' && !runHere) {
      const next = tools.current.querySelector<HTMLButtonElement>('.uv-gallery__slot--end button:not(:disabled)') ?? tools.current.querySelector<HTMLButtonElement>('.uv-gallery__toggle');
      next?.focus();
      focusNext.current = null;
    }
  });

  const giveDepth = async () => {
    if (!shown || stream.current) return;
    const controller = new AbortController();
    stream.current = controller;
    const { id } = shown;
    const name = label;
    const started = Date.now();
    streamed.current.add(id);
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
      setMadeHere((m) => (m.includes(id) ? m : [...m, id]));
      setFresh((f) => (f.includes(id) ? f : [...f, id]));
      setSaid(`${name} has depth now.`);
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof StageError) {
        setEnded({ id, told: true, stopped: e.stopped, outlineKept: e.outlineKept, said: e.said, message: e.message, by: e.by });
        setSaid(e.stopped ? `Stopped giving ${name} depth.` : `${name} did not get depth: ChatGPT didn't finish.`);
      } else if (e instanceof TypeError || (e instanceof Error && /stopped before it arrived/.test(e.message))) {
        // Only the telling broke (the connection, not the run): it may well carry on; the list watches it to the end.
        streamed.current.delete(id);
        watching.current.add(id);
      } else {
        setEnded({ id, told: false, stopped: false, outlineKept: false, said: null, message: e instanceof Error ? e.message : 'Its depth could not be made.' });
      }
    } finally {
      if (stream.current === controller) stream.current = null;
      streamed.current.delete(id);
      setJustEnded(id);
      setMaking((m) => (m?.id === id ? null : m));
      setStopping((s) => (s === id ? null : s));
      focusNext.current = 'after';
      list.retry();
    }
  };
  const stopDepth = (id: string) => {
    if (stopping === id) return;
    setStopping(id);
    void editorialApi.stopLayers(universeId, id).finally(() => list.retry());
  };
  const setBehind = (pictureId: string | null) => {
    chooseBackground(universeId, pictureId);
    setBackground(pictureId);
  };

  const appearance = appearanceNow();
  const frame = (body: ReactNode) => (
    <div className="editorial-app uview uv-gallery" style={contextStyle(theme, appearance)} data-appearance={appearance}>{body}</div>
  );
  if (!data && list.error) {
    // Contesora's own words, not the request line it failed on.
    const plain = /^(GET|POST) /.test(list.error.message) ? new Error("Contesora didn't answer. If it has just started, try again in a moment.") : list.error;
    return frame(<ErrorState title="The pictures could not be opened" error={plain} onRetry={list.retry} />);
  }
  if (!data) return frame(<LoadingState label="Opening the pictures" />);
  if (!shown) {
    return frame(
      <div className="uv-gallery__empty">
        <p>This universe has no pictures yet. Draw some from anything in it, then come back.</p>
        <button type="button" className="editorial-button editorial-button--secondary" onClick={back}>Back to the universe</button>
      </div>,
    );
  }
  const behind = background === shown.id;
  const hasDepth = shown.layered || madeHere.includes(shown.id);
  const drifting = hasDepth && !shown.layered ? { ...shown, layered: true } : shown;
  // Depth is offered for pictures of scenes and people (a map has nothing near to set apart), and only with motion;
  // a run already going is shown either way, so it can be stopped.
  const offerHere = !stillness && shown.kind !== 'map';
  // What ended last is not shown over a picture that has since got depth, or is being given it again: told here,
  // or, if it ended with no gallery watching, listed by the server until the author dismisses it.
  const listed = data.ended?.find((e) => e.pictureId === shown.id);
  const listedKey = listed ? `${listed.pictureId}:${listed.at}` : undefined;
  const awayEnding: Ended | null = listed && listedKey && !seen.includes(listedKey)
    ? { id: shown.id, told: true, stopped: listed.stopped, outlineKept: listed.outlineKept, said: listed.said, message: listed.error, away: listedKey, by: listed.by }
    : null;
  const endedHere = !hasDepth && !runHere ? (ended?.id === shown.id ? ended : awayEnding) : null;
  const keptHere = data.kept?.includes(shown.id) ?? false;
  const elsewhere = runAnywhere && runAnywhere.id !== shown.id ? nameOf(runAnywhere.id) : null;
  const offer = (note: ReactNode) => (
    <>
      <span className="uv-gallery__controls">
        <button type="button" className="editorial-button editorial-button--secondary" disabled={Boolean(runAnywhere)}
          aria-describedby="uv-gallery-depth-note" onClick={() => { if (justEnded !== shown.id) void giveDepth(); }}>
          <FontAwesomeIcon icon={faLayerGroup} aria-hidden="true" />Give it depth
        </button>
      </span>
      <span className="uv-gallery__note" id="uv-gallery-depth-note">{note}</span>
    </>
  );
  const cost = keptHere ? 'Asks ChatGPT for one new picture (the outline is kept); about a minute.' : 'Asks ChatGPT for two new pictures; about two minutes.';
  const depthTool = (() => {
    if (runHere) {
      const long = now - runHere.started > LONG_MS;
      const halting = stopping === runHere.id;
      return (
        <>
          <span className="uv-gallery__controls">
            <button ref={stopButton} type="button" className="editorial-button editorial-button--secondary" aria-disabled={halting || undefined}
              title="It keeps going if you leave the gallery; this stops it" onClick={() => stopDepth(runHere.id)}>
              {halting ? 'Stopping' : 'Stop'}
            </button>
            <span className="uv-working__pulse" aria-hidden="true" />
            <span className="uv-gallery__clock" aria-hidden="true">{clock(now - runHere.started)}</span>
          </span>
          <span className="uv-gallery__note">
            <span role="status">{runHere.text}{long ? ' · slower than usual' : ''}</span>
          </span>
        </>
      );
    }
    if (endedHere?.stopped) {
      return offer(endedHere.outlineKept ? 'Stopped. The outline is kept for half an hour, so trying again asks for one picture.' : 'Stopped. Nothing was kept.');
    }
    if (endedHere) {
      const headline = !endedHere.told ? endedHere.message
        : endedHere.by === 'contesora' ? `Contesora couldn't keep what ChatGPT drew${endedHere.away ? ' while you were away' : ''}. Your picture is unchanged.`
          : `ChatGPT didn't finish${endedHere.away ? ' while you were away' : ''}. ${endedHere.outlineKept ? 'The outline is kept: trying again asks for one picture.' : 'Nothing was kept; your picture is unchanged.'}`;
      return (
        <>
          <span className="uv-gallery__controls">
            <button type="button" className="editorial-button editorial-button--secondary" disabled={Boolean(runAnywhere)} onClick={() => { if (justEnded === shown.id) return; sawEnding(endedHere.away); void giveDepth(); }}>Try again</button>
            <button type="button" className="editorial-button editorial-button--icon" aria-label="Dismiss" onClick={() => { focusNext.current = 'after'; sawEnding(endedHere.away); setEnded(null); }}>
              <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
            </button>
          </span>
          <span className="uv-gallery__note uv-gallery__note--failed" role="alert">
            {headline}
            {endedHere.said && (
              <details className="uv-gallery__said" ref={saidBox} open={saidOpen}
                onToggle={(e) => setSaidOpen(e.currentTarget.open)}
                onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setSaidOpen(false); } }}>
                <summary>{endedHere.by === 'contesora' ? 'What went wrong' : 'What Codex said'}</summary>
                <span className="uv-gallery__said-text">{endedHere.said}</span>
              </details>
            )}
          </span>
        </>
      );
    }
    if (hasDepth) {
      return <span className="uv-gallery__controls uv-gallery__has"><FontAwesomeIcon icon={faLayerGroup} aria-hidden="true" />{stillness ? 'It has depth; it moves when motion is on' : 'It has depth'}</span>;
    }
    if (!offerHere) return null;
    if (depth === 'chatgpt') return offer(elsewhere ? `ChatGPT is still working on ${elsewhere}.` : cost);
    if (depth === 'needs-chatgpt') {
      return (
        <span className="uv-gallery__note uv-gallery__note--alone">
          {DESK_BUILD
            ? <>To give a picture depth, Codex needs to be on this Mac and signed in with ChatGPT. <a className="editorial-link" href="/desk/open-settings">Open Desk settings</a></>
            : <>To give a picture depth: {depthNote}</>}
        </span>
      );
    }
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
        <h1 className="uv-gallery__title" title={label}>{label}</h1>
        <span className="uv-gallery__count">{at + 1} of {pictures.length}</span>
        {unreachable && <span className="uv-gallery__offline" title="Can't reach Contesora right now; still trying."><span className="uv-gallery__long">Can't reach Contesora right now; still trying.</span><span className="uv-gallery__short">Offline; still trying</span></span>}
        <p className="uv-hidden" role="status">{said || `${label}, ${at + 1} of ${pictures.length}`}</p>
      </header>
      <main className="uv-gallery__stage">
        <Drift universeId={universeId} picture={drifting} fit="whole" sweep={fresh.includes(shown.id)} label={label} className="uv-gallery__drift" />
        {stepButton(-1, 'stage')}
        {stepButton(1, 'stage')}
      </main>
      <div className="uv-gallery__tools" role="group" aria-label="This picture" ref={tools}>
        {stepButton(-1, 'row')}
        <div className="uv-gallery__slot uv-gallery__slot--start">
          <span className="uv-gallery__controls">
            <button type="button" className={`editorial-button editorial-button--secondary uv-gallery__toggle${behind ? ' uv-gallery__toggle--on' : ''}`}
              aria-pressed={behind} aria-label="Use as background" onClick={() => setBehind(behind ? null : shown.id)}>
              <FontAwesomeIcon icon={behind ? faCheck : faImage} aria-hidden="true" />
              <span className="uv-gallery__long">Use as background</span><span className="uv-gallery__short" aria-hidden="true">Background</span>
            </button>
          </span>
          <span className="uv-gallery__note">{behind ? 'Behind the universe page, on this computer. Press again to stop.' : ''}</span>
        </div>
        <div className="uv-gallery__slot uv-gallery__slot--end">{depthTool}</div>
        {stepButton(1, 'row')}
      </div>
      <nav className="uv-gallery__strip" aria-label="The universe's pictures" ref={strip}>
        {pictures.map((p, i) => {
          const busy = giving.some((g) => g.pictureId === p.id) || making?.id === p.id;
          return (
            <Link key={p.id} ref={(el) => { thumbs.current[i] = el; }} className="uv-gallery__thumb" to={inspirationPath(universeId, p.id)} replace
              aria-current={i === at ? 'true' : undefined}
              aria-label={[labels[i], background === p.id ? 'behind the universe page' : '', p.layered ? 'has depth' : '', busy ? 'being given depth' : ''].filter(Boolean).join(', ')}>
              <img src={mediaUrl(p.url)} alt="" loading="lazy" />
              {background === p.id && <span className="uv-gallery__tag" aria-hidden="true">Background</span>}
              {p.layered && <span className="uv-gallery__deep" aria-hidden="true"><FontAwesomeIcon icon={faLayerGroup} /></span>}
              {busy && <span className="uv-gallery__busy uv-working__pulse" aria-hidden="true" />}
            </Link>
          );
        })}
      </nav>
    </>,
  );
}
