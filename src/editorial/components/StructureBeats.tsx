import { useEffect, useRef, useState } from 'react';
import { editorialApi, type StoryMovement, type StoryStructure } from '../api';

/**
 * The structure a story follows, in the panel beside its drawing: the pattern
 * in order, part by part, and for each beat what it is, where in a story it
 * usually falls, and the chapter that carries it.
 *
 * The drawing shows the beats at their chapters; this is where they are put
 * there. The author sets a beat's chapter by hand, or asks the collaborator to
 * read the chapters and place the ones not placed by hand. What the author
 * places stays where they put it. A beat with no chapter yet is the gap the
 * structure is there to show, so it is said as plainly as one that has one.
 *
 * With a length planned for the story, each beat's usual place is said as a
 * chapter, and a beat carried earlier or later than that says so; one with no
 * chapter says whether the chapters where it usually falls are written or
 * still to come. With no length planned none of that is judged, and it says
 * where a length is set.
 */

interface Props {
  universeId: string;
  storyId: string;
  structure: StoryStructure;
  chapters: Array<{ id: string; number: number; title: string }>;
  /** The story as kept, after a beat was placed. */
  onKept: (kept: StoryMovement) => void;
  /** Opens a chapter beside, as choosing it on the drawing does. */
  onPickChapter?: (chapter: number) => void;
}

const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const titleOf = (title: string) => title.replace(/^Chapter \d+:\s*/i, '');

export default function StructureBeats({ universeId, storyId, structure, chapters, onKept, onPickChapter }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [placing, setPlacing] = useState<{ text: string; started: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => {
    if (!placing) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [placing]);

  const place = async (beat: string, chapterId: string | null) => {
    setSaving(beat);
    setError(null);
    try {
      onKept(await editorialApi.placeBeat(universeId, storyId, beat, chapterId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be kept.');
    } finally {
      setSaving(null);
    }
  };
  const placeRest = async () => {
    if (stop.current) return;
    const controller = new AbortController();
    stop.current = controller;
    setError(null);
    const started = Date.now();
    setNow(started);
    setPlacing({ text: 'Reading the chapters', started });
    try {
      onKept(await editorialApi.placeBeats(universeId, storyId, {
        signal: controller.signal,
        onStage: (stage) => { if ('text' in stage) setPlacing((p) => (p ? { ...p, text: stage.text } : p)); },
      }));
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Its beats could not be placed.');
    } finally {
      stop.current = null;
      setPlacing(null);
    }
  };

  const placed = structure.beats.filter((b) => b.chapter !== null).length;
  const total = structure.beats.length;
  // What is left for the collaborator: every beat the author has not placed on a chapter.
  const open = structure.beats.filter((b) => !(b.by === 'author' && b.chapter !== null)).length;
  const idOf = new Map(chapters.map((c) => [c.number, c.id]));

  return (
    <section className="uv-section">
      <h2 className="uv-section__label">Structure</h2>
      <p className="uv-arranged__field"><span className="uv-arranged__name">{structure.name}</span></p>
      <p className="uv-arranged__field uv-muted">{structure.summary}</p>
      {structure.of && <p className="uv-arranged__field uv-muted">Chosen for {structure.of.title}, which this retells. Where its beats land here is this telling&rsquo;s own.</p>}
      {chapters.length > 0 ? (
        <>
          <p className="uv-arranged__field">
            {placed === 0 ? `None of its ${total} beats is placed on a chapter yet.` : `${placed} of its ${total} beats ${placed === 1 ? 'is' : 'are'} placed on a chapter.`}
            {structure.stale ? ' The chapters have changed since the collaborator placed the ones it placed.' : ''}
          </p>
          {/* What early and late are measured against, or that nothing is, and where that is set. */}
          <p className="uv-arranged__field uv-muted">
            {structure.planned
              ? `Measured against the ${structure.planned} ${structure.planned === 1 ? 'chapter' : 'chapters'} it is planned to have${structure.planned > chapters.length ? `, ${structure.planned - chapters.length} of them still to come` : ''}.`
              : 'No length is set for it, so no beat is marked early or late. Set one beside Structure, above the drawing.'}
          </p>
          {placing ? (
            <div className="uv-working uv-beats__working">
              <span className="uv-working__pulse" aria-hidden="true" />
              <div className="uv-working__words">
                <p className="uv-working__what" role="status">{placing.text}</p>
                <p className="uv-working__clock" aria-hidden="true">{clock(now - placing.started)}</p>
              </div>
              <button type="button" className="editorial-button editorial-button--ghost" onClick={() => stop.current?.abort()}>Stop</button>
            </div>
          ) : open > 0 ? (
            <div className="uv-beats__ask">
              <button type="button" className="editorial-button editorial-button--secondary" onClick={() => void placeRest()}>
                {placed === 0 ? 'Place them from the chapters' : structure.stale ? 'Place them again from the chapters' : 'Place the rest from the chapters'}
              </button>
              <span className="uv-beats__aside">The collaborator reads the chapters. Any you place yourself stay where you put them.</span>
            </div>
          ) : null}
        </>
      ) : (
        <p className="uv-arranged__field">
          It has no chapters yet, so none of its {total} beats has one. The collaborator works from them as the story is shaped.
          {structure.planned ? ` At the ${structure.planned} ${structure.planned === 1 ? 'chapter' : 'chapters'} planned, each says below where it usually falls.` : ''}
        </p>
      )}
      {error && <p className="uv-beats__failed" role="alert">{error}</p>}
      {/* Side by side where the panel is wide (under the drawing, in a narrow window), so the whole pattern is in
          sight at once; one under another where it is a column beside the drawing. */}
      <div className="uv-beats__parts">
      {structure.parts.map((part) => (
        <div key={part.key} className="uv-beats__part">
          <h3 className="uv-beats__parthead">{part.name}</h3>
          <p className="uv-beats__aside">Usually {part.usually}.</p>
          <ol className="uv-beats__list">
            {structure.beats.filter((b) => b.part === part.key).map((beat) => (
              <li key={beat.key} className={beat.chapter === null ? 'uv-beats__beat uv-beats__beat--waiting' : 'uv-beats__beat'}>
                <div className="uv-beats__row">
                  <span className="uv-beats__name"><span className="uv-beats__mark" aria-hidden="true" />{beat.name}</span>
                  {chapters.length > 0 ? (
                    <select className="uv-select uv-beats__where" aria-label={`The chapter that carries ${beat.name}`} disabled={saving !== null || placing !== null}
                      value={beat.chapter === null ? '' : idOf.get(beat.chapter) ?? ''} onChange={(e) => void place(beat.key, e.target.value || null)}>
                      <option value="">No chapter yet</option>
                      {chapters.map((c) => <option key={c.id} value={c.id}>{c.number}. {titleOf(c.title)}</option>)}
                    </select>
                  ) : <span className="uv-beats__aside">No chapter yet</span>}
                </div>
                <p className="uv-beats__what">
                  {beat.what}{' '}
                  <span className="uv-beats__aside">
                    Usually {beat.usually}{beat.usual && structure.planned ? `: ${beat.usual.from === beat.usual.to ? `chapter ${beat.usual.from}` : `chapters ${beat.usual.from} to ${beat.usual.to}`} of ${structure.planned}` : ''}.
                  </span>
                </p>
                {/* Against the length planned: carried away from its usual place, or not carried and where that leaves it. */}
                {beat.timing === 'early' || beat.timing === 'late' ? (
                  <p className="uv-beats__what uv-beats__flag">Carried {beat.timing === 'early' ? 'earlier' : 'later'} than usual.</p>
                ) : beat.due === 'passed' ? (
                  <p className="uv-beats__what uv-beats__flag">The chapters where it usually falls are written, and none carries it.</p>
                ) : beat.due === 'ahead' ? (
                  <p className="uv-beats__what"><span className="uv-beats__aside">Still to come.</span></p>
                ) : null}
                {beat.chapter !== null && (beat.how || beat.by === 'agent') ? (
                  <p className="uv-beats__what">
                    {beat.how ? <>In{' '}{onPickChapter
                      ? <button type="button" className="editorial-link" onClick={() => onPickChapter(beat.chapter!)}>chapter {beat.chapter}</button>
                      : <>chapter {beat.chapter}</>}: {beat.how}{/[.!?]$/.test(beat.how) ? '' : '.'}{' '}</> : null}
                    {beat.by === 'agent' ? <span className="uv-beats__aside">Placed by the collaborator.</span> : null}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      ))}
      </div>
    </section>
  );
}
