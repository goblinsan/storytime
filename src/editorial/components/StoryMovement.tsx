import { useCallback, useEffect, useRef, useState } from 'react';
import { editorialApi, type StoryMovement as Kept, type TreeStory, type ViewItem } from '../api';
import { NOTHING_DRAWN, type PickedChapter } from '../storyChart';
import MovementChart, { type Layers } from './MovementChart';
import StoryShelf from './StoryShelf';
import { shortName } from '../viewWords';

/**
 * A story zoomed out, in the middle of the universe's new view, above the
 * conversation (docs/story-shaping-plan.md, step 3): the stories side by side,
 * the layers to switch on, and the story's movement. What the layers mark is
 * read in the panel beside (FocusPanel, "On the chart"), so the middle keeps
 * the drawing. The movement is the one kept with the story; a story never
 * drawn is drawn on the way in, saying what it is doing while the agent draws,
 * and one whose chapters changed since can be drawn again. Choosing a chapter
 * opens it in the panel.
 *
 * The structure the story follows is chosen here too, beside the layers
 * ("include some of the common story structure patterns to help guide the
 * delivery of the story"): three-act, the hero's journey, the Fichtean curve,
 * the story circle, or none. It is a decision about the story, kept with it,
 * where the layers are only how it is looked at; its beats are a layer of the
 * drawing, and are placed on chapters in the panel beside. It can be chosen
 * before anything is drawn, and before there is a chapter.
 *
 * Beside it, how long the story is planned to be, in chapters ("a planned
 * length for a story, so the drawing can show chapters still to come and mark
 * a beat early or late"). Never fewer than the chapters it has: planned at the
 * number it has, it is all there; planned at more, the rest are drawn as still
 * to come. A story with no chapters and a planned length is drawn as that many
 * chapters to come, with its structure's beats where they usually fall.
 */

interface Props {
  universeId: string;
  story: ViewItem;
  stories: TreeStory[];
  picked: PickedChapter | null;
  /** The movement kept with this story, once read; the page holds it so the panel can read it too. */
  kept: Kept | null;
  onKept: (storyId: string, kept: Kept) => void;
  layers: Layers;
  onLayers: (next: Layers) => void;
  onPickChapter: (chapter: number) => void;
  onOpenChapter: (chapter: number) => void;
  onOpenThread: (character: string, name: string) => void;
}

const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export default function StoryMovement({ universeId, story, stories, picked, kept, onKept, layers, onLayers, onPickChapter, onOpenChapter, onOpenThread }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<{ text: string; started: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const stop = useRef<AbortController | null>(null);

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
      onKept(story.id, drawn);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'It could not be drawn.');
    } finally {
      stop.current = null;
      setDrawing(null);
    }
  }, [universeId, story.id, story.name, onKept]);

  // The movement kept with the story; a story with chapters and none kept yet is drawn now.
  useEffect(() => {
    const controller = new AbortController();
    editorialApi.getMovement(universeId, story.id, controller.signal).then((k) => {
      onKept(story.id, k);
      if (!k.movement && k.chapters.length) void draw();
    }, (e) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'It could not be opened.'); });
    return () => { controller.abort(); stop.current?.abort(); };
  }, [universeId, story.id, draw, onKept]);

  // The story read again (something about it was kept in the conversation, or set in the panel): what is kept
  // with it is read again too, so a beat the conversation placed shows on the drawing. Never drawn again by this.
  const seen = useRef<{ id: string; item: ViewItem } | null>(null);
  useEffect(() => {
    const was = seen.current;
    seen.current = { id: story.id, item: story };
    if (!was || was.id !== story.id || was.item === story) return undefined;
    const controller = new AbortController();
    editorialApi.getMovement(universeId, story.id, controller.signal).then((k) => onKept(story.id, k), () => {});
    return () => controller.abort();
  }, [universeId, story, onKept]);

  useEffect(() => {
    if (!drawing) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [drawing]);

  const movement = kept?.movement ?? null;
  const structure = kept?.structure ?? null;
  const written = Boolean(kept?.chapters.length);
  // The acts of the story's own plan that hold a chapter: a layer of the drawing, like the structure's beats.
  const acts = (story.plan?.acts ?? []).filter((a) => a.chapters.length > 0);
  const planned = kept?.planned ?? null;
  // Whether a beat is drawn at all: the hint under the drawing only offers what is there to choose.
  const beats = Boolean(structure && layers.structure && (planned || structure.beats.some((b) => b.chapter !== null)));
  const toggleArc = (thread: string) => onLayers({ ...layers, arcs: layers.arcs.includes(thread) ? layers.arcs.filter((a) => a !== thread) : [...layers.arcs, thread] });
  // Choosing the structure it follows: kept with the story at once, and the drawing and the panel read it back.
  const [choosing, setChoosing] = useState(false);
  const [notChosen, setNotChosen] = useState<string | null>(null);
  const set = async (what: () => Promise<Kept>, failed: string) => {
    setChoosing(true);
    setNotChosen(null);
    try {
      onKept(story.id, await what());
    } catch (e) {
      setNotChosen(e instanceof Error ? e.message : failed);
    } finally {
      setChoosing(false);
    }
  };
  // Choosing a structure switches its beats on: chosen with them remembered as off, it would show nowhere.
  const choose = (key: string | null) => {
    if (key && !layers.structure) onLayers({ ...layers, structure: true });
    return set(() => editorialApi.setStructure(universeId, story.id, key), 'Its structure could not be changed.');
  };
  const plan = (chapters: number | null) => set(() => editorialApi.setPlannedLength(universeId, story.id, chapters), 'Its length could not be changed.');
  // The lengths it can be planned at: from the chapters it has (it is all there) upward.
  const has = kept?.chapters.length ?? 0;
  const lengths = Array.from({ length: 40 }, (_, i) => Math.max(has, 1) + i);
  if (planned && !lengths.includes(planned)) lengths.push(planned);

  return (
    <section className="uv-story" aria-label={`${story.name}, zoomed out`}>
      <StoryShelf universeId={universeId} stories={stories} current={story.id} size="compact" />
      {kept && (
        <div className="uv-story__bar">
          {(movement || ((structure || acts.length > 0) && written)) && (
            <div className="uv-story__layers" role="group" aria-label="Layers">
              <span className="uv-story__label">Layers</span>
              {movement && (
                <>
                  <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={layers.turns} onClick={() => onLayers({ ...layers, turns: !layers.turns })}>Turning points</button>
                  <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={layers.story} onClick={() => onLayers({ ...layers, story: !layers.story })}>Story arc</button>
                  {movement.arcs.map((a) => (
                    <button key={a.thread} type="button" className="editorial-button editorial-button--toggle" aria-pressed={layers.arcs.includes(a.thread)} onClick={() => toggleArc(a.thread)}>
                      {shortName(a.thread)}&rsquo;s arc
                    </button>
                  ))}
                  <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={layers.themes} onClick={() => onLayers({ ...layers, themes: !layers.themes })}>Themes</button>
                </>
              )}
              {/* The acts of its plan, and the structure's beats, as layers like the others: there once it has them. */}
              {acts.length > 0 && written && (
                <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={layers.acts} onClick={() => onLayers({ ...layers, acts: !layers.acts })}>Acts</button>
              )}
              {structure && written && (
                <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={layers.structure} onClick={() => onLayers({ ...layers, structure: !layers.structure })}>Beats</button>
              )}
            </div>
          )}
          <label className="uv-story__structure">
            <span className="uv-story__label">Structure</span>
            <select className="uv-select uv-story__pick" value={structure?.key ?? ''} disabled={choosing} onChange={(e) => void choose(e.target.value || null)}>
              <option value="">None</option>
              {kept.structures.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
            </select>
            {/* On a telling the structure is its story's, said in words: a tooltip alone told nobody that changing it here changes it there. */}
            {story.telling && <span className="uv-story__from">{story.telling.of.name}&rsquo;s: changing it here changes it there</span>}
          </label>
          <label className="uv-story__structure" title="How many chapters it is meant to have. With a length, the drawing shows the chapters still to come, and a beat carried early or late is marked.">
            <span className="uv-story__label">Length</span>
            <select className="uv-select" value={planned ?? ''} disabled={choosing} onChange={(e) => void plan(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Not set</option>
              {lengths.map((k) => <option key={k} value={k}>{k} {k === 1 ? 'chapter' : 'chapters'}</option>)}
            </select>
          </label>
          {movement && (
            <span className="uv-story__drawn">
              {kept?.stale ? 'Its chapters have changed since this was drawn.' : 'Drawn from its chapters.'}
              {' '}
              <button type="button" className="editorial-link" disabled={Boolean(drawing)} onClick={() => void draw()}>Draw it again</button>
            </span>
          )}
        </div>
      )}
      {notChosen && <p className="uv-error" role="alert">{notChosen}</p>}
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
        {!kept ? null : !kept.chapters.length && !planned ? (
          <p className="uv-story__note uv-muted">
            No chapters yet, so nothing to draw.
            {structure ? ` It follows ${structure.name}: its beats are set out in the panel, and the collaborator works from them. Set a length, and they are drawn where they usually fall.` : ''}
            {' '}Shape it in the conversation below; its seed and decisions are in the panel.
          </p>
        ) : movement || structure || acts.length > 0 || planned ? (
          <>
            {/* With a structure and nothing drawn yet, the chapters are drawn with its beats over them: the
                structure needs no thread, and no agent. */}
            <MovementChart movement={movement ?? NOTHING_DRAWN} chapters={kept.chapters} layers={layers} structure={structure} acts={acts} planTitle={story.plan?.title} planned={planned}
              picked={picked?.chapter.number ?? null} onPick={onPickChapter} onOpenChapter={onOpenChapter} onOpenThread={onOpenThread} />
            <p className="uv-story__hint">
              {picked
                ? `Chapter ${picked.chapter.number} is open beside. Choose it again, or press Escape, to close it.`
                : !written
                  ? 'None of its chapters is written yet: these are the ones planned.'
                  : movement
                    ? `Choose a chapter, a turning point${beats ? ', a beat' : ''} or a name to open it beside. Double-click to go into a chapter.`
                    : `Choose a chapter${beats ? ' or a beat' : ''} to open it beside. Double-click to go into it.`}
              {written && !movement && !drawing && !error && (
                <> Its threads have not been drawn yet. <button type="button" className="editorial-link" onClick={() => void draw()}>Draw them</button></>
              )}
            </p>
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
