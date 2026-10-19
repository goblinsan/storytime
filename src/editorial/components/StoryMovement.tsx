import { useCallback, useEffect, useRef, useState } from 'react';
import { editorialApi, type Movement, type StoryMovement as Kept, type TreeStory, type ViewItem } from '../api';
import MovementChart, { type Layers } from './MovementChart';
import StoryShelf from './StoryShelf';
import { shortName } from '../viewWords';

/**
 * A story zoomed out, in the middle of the universe's new view, above the
 * conversation (docs/story-shaping-plan.md, step 3): the stories side by side,
 * the layers to switch on, and the story's movement. The movement is the one
 * kept with the story; a story never drawn is drawn on the way in, saying what
 * it is doing while the agent draws, and one whose chapters changed since can
 * be drawn again. Choosing a chapter opens it in the panel beside.
 */

/** A chapter chosen on the chart, with what the movement says of it, for the panel. */
export interface PickedChapter {
  storyTitle: string;
  chapter: { id: string; number: number; title: string };
  turns: Movement['turns'];
  threads: string[];
  flags: string[];
}

interface Props {
  universeId: string;
  story: ViewItem;
  stories: TreeStory[];
  picked: PickedChapter | null;
  onPick: (picked: PickedChapter | null) => void;
}

const LAYERS = 'contesora.view.layers';
const readLayers = (): Layers => {
  try {
    const v = JSON.parse(window.localStorage.getItem(LAYERS) ?? 'null');
    if (v && typeof v === 'object') return { turns: v.turns !== false, story: Boolean(v.story), themes: Boolean(v.themes), arcs: Array.isArray(v.arcs) ? v.arcs : [] };
  } catch { /* the first time */ }
  return { turns: true, story: false, themes: false, arcs: [] };
};
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/**
 * The names in a drawing: every word of its threads' names, and any word written with a capital
 * after a small word somewhere in it ("memories of Solenne"), so a sentence can run on without
 * making "Malakor" small.
 */
function namesIn(movement: Movement) {
  const said = [movement.question, ...movement.turns.flatMap((t) => [t.label, t.note]), ...movement.arcs.flatMap((a) => [a.believes, a.becomes, a.breaks?.text ?? '']),
    ...movement.themes.map((t) => t.name), ...movement.unshaped.map((u) => u.question), ...movement.flags.map((f) => f.text)].join(' ');
  const names = new Set(movement.threads.flatMap((t) => t.name.split(/\s+/)));
  for (const m of said.matchAll(/\b[a-z][\w'’-]*[,;:]?\s+([A-Z][\w’'-]*)/g)) names.add(m[1].replace(/['’]s$/, ''));
  return names;
}
/** A phrase to run on in a sentence: its first letter small unless it starts with a name, its last stop gone. */
const runOn = (text: string, names: Set<string>) => {
  const first = text.match(/^[\w’'-]+/)?.[0].replace(/['’]s$/, '') ?? '';
  return (names.has(first) || first === 'I' ? text : text.replace(/^./, (c) => c.toLowerCase())).replace(/[.\s]+$/, '');
};

/** The chart's words, under it, for the layers that are on: kept off the drawing so it stays legible. */
function Notes({ movement, layers }: { movement: Movement; layers: Layers }) {
  const index = new Map(movement.threads.map((t, k) => [t.name, (k % 6) + 1]));
  const arcs = movement.arcs.filter((a) => layers.arcs.includes(a.thread));
  const names = namesIn(movement);
  return (
    <div className="uv-story__notes">
      {layers.story && movement.question && (
        <p className="uv-story__line"><span className="uv-story__key">The story's question</span> {movement.question}</p>
      )}
      {arcs.map((a) => (
        <p key={a.thread} className="uv-story__line">
          <span className="uv-story__key">{shortName(a.thread)}&rsquo;s arc</span>
          {a.believes && <> Believes {runOn(a.believes, names)}.</>}
          {a.breaks && (
            <>
              {' '}
              <svg className="uv-story__glyph" viewBox="0 0 12 12" aria-hidden="true">
                <rect className={`uv-mv__break uv-mv__s${index.get(a.thread) ?? 1}`} x="2.5" y="2.5" width="7" height="7" transform="rotate(45 6 6)" />
              </svg>
              In chapter {a.breaks.chapter}, {runOn(a.breaks.text, names)}.
            </>
          )}
          {a.becomes && <> Becomes {runOn(a.becomes, names)}.</>}
        </p>
      ))}
      {layers.themes && movement.themes.length > 0 && (
        <ul className="uv-story__themes" aria-label="Themes">
          {movement.themes.map((t) => (
            <li key={`${t.name}:${t.thread}`} className="uv-story__theme">
              <span className={`uv-story__swatch uv-story__swatch--${index.get(t.thread) ?? 1}`} aria-hidden="true" />
              {t.name} <span className="uv-story__aside">({shortName(t.thread)}, chapters {t.from} to {t.to})</span>
            </li>
          ))}
        </ul>
      )}
      {movement.unshaped.length > 0 && (
        <div className="uv-story__line">
          <span className="uv-story__key">Not shaped yet</span>
          <ul className="uv-story__list">{movement.unshaped.map((u) => <li key={u.question}>{u.question}</li>)}</ul>
        </div>
      )}
      {movement.flags.length > 0 && (
        <div className="uv-story__line">
          <span className="uv-story__key uv-story__key--flag">Continuity questions</span>
          <ul className="uv-story__list">{movement.flags.map((f) => <li key={`${f.chapter}:${f.text}`}>Chapter {f.chapter}: {f.text}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

export default function StoryMovement({ universeId, story, stories, picked, onPick }: Props) {
  const [kept, setKept] = useState<Kept | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<{ text: string; started: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [layers, setLayersState] = useState<Layers>(readLayers);
  const stop = useRef<AbortController | null>(null);
  const setLayers = (next: Layers) => {
    setLayersState(next);
    try { window.localStorage.setItem(LAYERS, JSON.stringify(next)); } catch { /* not kept */ }
  };

  const draw = useCallback(async () => {
    if (stop.current) return;
    const controller = new AbortController();
    stop.current = controller;
    setError(null);
    const started = Date.now();
    setNow(started);
    setDrawing({ text: `Reading the chapters of ${story.name}`, started });
    try {
      const drawn = await editorialApi.drawMovement(universeId, story.id, {
        signal: controller.signal,
        onStage: (stage) => { if ('text' in stage) setDrawing((d) => (d ? { ...d, text: stage.text } : d)); },
      });
      setKept(drawn);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'It could not be drawn.');
    } finally {
      stop.current = null;
      setDrawing(null);
    }
  }, [universeId, story.id, story.name]);

  // The movement kept with the story; a story with chapters and none kept yet is drawn now.
  useEffect(() => {
    const controller = new AbortController();
    editorialApi.getMovement(universeId, story.id, controller.signal).then((k) => {
      setKept(k);
      if (!k.movement && k.chapters.length) void draw();
    }, (e) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'It could not be opened.'); });
    return () => { controller.abort(); stop.current?.abort(); };
  }, [universeId, story.id, draw]);

  useEffect(() => {
    if (!drawing) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [drawing]);

  const movement = kept?.movement ?? null;
  const pick = (number: number) => {
    if (!movement || !kept) return;
    const chapter = kept.chapters.find((c) => c.number === number);
    if (!chapter) return;
    if (picked?.chapter.id === chapter.id) { onPick(null); return; }
    onPick({
      storyTitle: story.name,
      chapter,
      turns: movement.turns.filter((t) => t.chapter === number),
      threads: movement.threads.filter((t) => t.chapters.includes(number)).map((t) => t.name),
      flags: movement.flags.filter((f) => f.chapter === number).map((f) => f.text),
    });
  };
  const toggleArc = (thread: string) => setLayers({ ...layers, arcs: layers.arcs.includes(thread) ? layers.arcs.filter((a) => a !== thread) : [...layers.arcs, thread] });

  return (
    <section className="uv-story" aria-label={`${story.name}, zoomed out`}>
      <StoryShelf universeId={universeId} stories={stories} current={story.id} size="compact" />
      {movement && (
        <div className="uv-story__bar">
          <div className="uv-story__layers" role="group" aria-label="Layers">
            <span className="uv-story__label">Layers</span>
            <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={layers.turns} onClick={() => setLayers({ ...layers, turns: !layers.turns })}>Turning points</button>
            <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={layers.story} onClick={() => setLayers({ ...layers, story: !layers.story })}>Story arc</button>
            {movement.arcs.map((a) => (
              <button key={a.thread} type="button" className="editorial-button editorial-button--toggle" aria-pressed={layers.arcs.includes(a.thread)} onClick={() => toggleArc(a.thread)}>
                {shortName(a.thread)}&rsquo;s arc
              </button>
            ))}
            <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={layers.themes} onClick={() => setLayers({ ...layers, themes: !layers.themes })}>Themes</button>
          </div>
          <span className="uv-story__drawn">
            {kept?.stale ? 'Its chapters have changed since this was drawn.' : 'Drawn from its chapters.'}
            {' '}
            <button type="button" className="editorial-link" disabled={Boolean(drawing)} onClick={() => void draw()}>Draw it again</button>
          </span>
        </div>
      )}
      <div className="uv-story__chart">
        {drawing && (
          <div className="uv-working uv-story__working">
            <span className="uv-working__pulse" aria-hidden="true" />
            <div className="uv-working__words">
              <p className="uv-working__what" role="status">{drawing.text}</p>
              <p className="uv-working__clock" aria-hidden="true">{clock(now - drawing.started)}</p>
            </div>
            <button type="button" className="editorial-button editorial-button--ghost" onClick={() => stop.current?.abort()}>Stop</button>
          </div>
        )}
        {error && !drawing && (
          <div className="uv-story__note">
            <p className="uv-error" role="alert">{movement ? `It could not be drawn again, so this is the drawing from before. ${error}` : error}</p>
            {kept?.chapters.length ? <button type="button" className="editorial-button editorial-button--secondary" onClick={() => void draw()}>Draw it again</button> : null}
          </div>
        )}
        {!kept ? null : !kept.chapters.length ? (
          <p className="uv-story__note uv-muted">No chapters yet, so nothing to draw. Shape it in the conversation below; its seed and decisions are in the panel.</p>
        ) : movement ? (
          <>
            <MovementChart movement={movement} chapters={kept.chapters} layers={layers} picked={picked?.chapter.number ?? null} onPick={pick} />
            <p className="uv-story__hint">{picked ? `Chapter ${picked.chapter.number} is open beside. Choose it again, or press Escape, to close it.` : 'Choose a chapter or a turning point to open it beside.'}</p>
            <Notes movement={movement} layers={layers} />
          </>
        ) : !drawing && !error ? (
          <div className="uv-story__note">
            <p className="uv-muted">It has not been drawn yet.</p>
            <button type="button" className="editorial-button editorial-button--secondary" onClick={() => void draw()}>Draw it</button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
