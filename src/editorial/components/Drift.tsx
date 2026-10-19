import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { editorialApi, type InspirationPicture } from '../api';
import { layersOf, type Layers } from '../drift';
import { mediaUrl } from '../mediaUrl';

/**
 * A picture drifting slowly, for Inspiration (docs/story-shaping-intent.md,
 * "Inspiration"; the operator's Lake Tahoe desktop picture, which "gently pans
 * to the left for about 2 minutes"). Two minutes to the left and back. Given
 * depth, it is two layers: what is near holds still while the far scene
 * drifts behind it, when what is near reaches the picture's edges; otherwise
 * what is near drifts twice as far as the far scene. Still for an author who
 * has asked for less motion.
 *
 * In the gallery the picture is whole, at its own shape ("whole"), with a pan
 * wide enough to see; behind the universe page it covers its band ("cover"),
 * gently, with what is near placed in it. A new picture fades in over the one
 * before. `sweep` plays one quick pass first, to show what depth just did.
 *
 * The layers are made here from the picture, its outline and its far scene (src/editorial/drift.ts).
 */

interface Props {
  universeId: string;
  picture: InspirationPicture;
  /** What the picture is, for a screen reader: it is one picture, however many layers it moves in. */
  label?: string;
  fit?: 'whole' | 'cover';
  sweep?: boolean;
  className?: string;
}

type Shown = { key: string; far: string; near: string | null; ratio: number; subject: { x: number; y: number } | null; anchored: boolean; instant: boolean };
const forget = (shown: Shown | null) => { if (shown) [shown.far, shown.near].forEach((u) => { if (u) URL.revokeObjectURL(u); }); };

/**
 * The layers made lately, by picture, so stepping back to a picture does not make them again (lining a painting up
 * holds the page for a tenth of a second or more). A few are kept; each frame makes its own links to them.
 */
const made = new Map<string, Promise<Layers>>();
const KEEP = 6;
function layersFor(key: string, make: () => Promise<Layers>): Promise<Layers> {
  const known = made.get(key);
  if (known) {
    made.delete(key);
    made.set(key, known);
    return known;
  }
  const next = make();
  made.set(key, next);
  next.catch(() => made.delete(key));
  while (made.size > KEEP) made.delete(made.keys().next().value as string);
  return next;
}

export default function Drift({ universeId, picture, fit = 'cover', sweep = false, label, className = '' }: Props) {
  // Without motion there is nothing for depth to do: the picture itself, as the author made it.
  const still = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const layered = picture.layered && !still;
  const key = `${picture.id}:${layered}`;
  const [shown, setShown] = useState<Shown | null>(null);
  const [leaving, setLeaving] = useState<Shown | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const current = useRef<Shown | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    // Not stopped when this frame goes: the layers are kept for the next visit, which may already be waiting on them.
    const load = async (which: 'picture' | 'outline' | 'far') => {
      const res = await fetch(editorialApi.inspirationFile(universeId, picture.id, which));
      if (!res.ok) throw new Error(`${which} ${res.status}`);
      return createImageBitmap(await res.blob());
    };
    (async () => {
      const layers = await layersFor(`${universeId}:${key}`, async () => {
        const whole = await load('picture');
        // Without its depth (not kept here, say), the picture still drifts, whole.
        const depth = layered
          ? await Promise.all([load('outline'), load('far')]).then(([outline, far]) => ({ outline, far })).catch(() => null)
          : null;
        return layersOf(whole, depth);
      });
      if (stop.signal.aborted) return;
      // Another picture fades in over the one before. With nothing before it (the picture itself was showing while
      // the layers were made), or for the same picture given depth, it takes its place at once: a fade from nothing
      // blinked to the bare page, and over the flat picture, zoomed and still drifting, it showed a double image.
      const before = current.current;
      const same = before?.key.split(':')[0] === picture.id;
      const next: Shown = {
        key, far: URL.createObjectURL(layers.far), near: layers.near ? URL.createObjectURL(layers.near) : null,
        ratio: layers.width / layers.height, subject: layers.subject, anchored: layers.anchored, instant: !before || same,
      };
      current.current = next;
      if (same) forget(before);
      setLeaving(same ? null : before);
      setShown(next);
      setFailed(null);
    })().catch(() => { if (!stop.signal.aborted) setFailed(key); });
    return () => stop.abort();
  }, [universeId, picture.id, layered, key]);

  // Once the new picture has faded in, the one before is let go.
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = window.setTimeout(() => { forget(leaving); setLeaving(null); }, 1400);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  useEffect(() => () => forget(current.current), []);

  const ratio = shown?.ratio ?? (picture.width && picture.height ? picture.width / picture.height : 1.5);
  // A portrait, or a square picture, behind the universe page shows its top, where a face usually is, not its middle.
  const tall = ratio <= 1.05;
  // The new frame is put before the one leaving, which keeps its place (and its motion) while it is covered.
  const frame = (s: Shown, gone: boolean) => (
    <div key={s.key} aria-hidden="true"
      className={`uv-drift__frame${s.near && s.anchored ? ' uv-drift__frame--anchored' : ''}${s.near && sweep ? ' uv-drift__frame--sweep' : ''}${s.instant ? ' uv-drift__frame--instant' : ''}${gone ? ' uv-drift__frame--leaving' : ''}`}
      style={s.subject ? { '--uv-subject-x': s.subject.x, '--uv-subject-y': s.subject.y } as CSSProperties : undefined}>
      <img className="uv-drift__layer uv-drift__back" src={mediaUrl(s.far)} alt="" />
      {s.near && <img className="uv-drift__layer uv-drift__front" src={mediaUrl(s.near)} alt="" />}
    </div>
  );
  return (
    <div className={`uv-drift uv-drift--${fit}${shown?.subject ? ' uv-drift--placed' : ''}${tall ? ' uv-drift--tall' : ''} ${className}`}
      style={{ '--uv-drift-ratio': ratio } as CSSProperties} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {shown ? frame(shown, false) : (
        // The picture itself, still, while its layers are made, so the stage is never empty.
        <div aria-hidden="true" className={`uv-drift__frame uv-drift__frame--waiting${layered ? ' uv-drift__frame--waiting-depth' : ''}`}>
          <img className="uv-drift__layer uv-drift__still" src={mediaUrl(picture.url)} alt="" />
        </div>
      )}
      {leaving && leaving.key !== shown?.key && frame(leaving, true)}
      {failed === key && <p className="uv-drift__failed" role="alert">This picture could not be opened.</p>}
    </div>
  );
}
