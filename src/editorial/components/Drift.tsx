import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { editorialApi, type InspirationPicture } from '../api';
import { layersOf } from '../drift';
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
  fit?: 'whole' | 'cover';
  sweep?: boolean;
  className?: string;
}

type Shown = { key: string; far: string; near: string | null; ratio: number; subject: { x: number; y: number } | null; anchored: boolean };
const forget = (shown: Shown | null) => { if (shown) [shown.far, shown.near].forEach((u) => { if (u) URL.revokeObjectURL(u); }); };

export default function Drift({ universeId, picture, fit = 'cover', sweep = false, className = '' }: Props) {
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
    const load = async (which: 'picture' | 'outline' | 'far') => {
      const res = await fetch(editorialApi.inspirationFile(universeId, picture.id, which), { signal: stop.signal });
      if (!res.ok) throw new Error(`${which} ${res.status}`);
      return createImageBitmap(await res.blob());
    };
    (async () => {
      const whole = await load('picture');
      // Without its depth (not kept here, say), the picture still drifts, whole.
      const depth = layered
        ? await Promise.all([load('outline'), load('far')]).then(([outline, far]) => ({ outline, far })).catch(() => null)
        : null;
      const layers = await layersOf(whole, depth);
      const next: Shown = {
        key, far: URL.createObjectURL(layers.far), near: layers.near ? URL.createObjectURL(layers.near) : null,
        ratio: layers.width / layers.height, subject: layers.subject, anchored: layers.anchored,
      };
      if (stop.signal.aborted) { forget(next); return; }
      // Another picture fades in over the one before. The same picture given depth takes its place at once: faded,
      // the flat picture, zoomed and still drifting, shows through the still layer as a double image.
      const before = current.current;
      current.current = next;
      const same = before?.key.split(':')[0] === picture.id;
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
  // A portrait behind the universe page shows its upper part, where a face usually is, not its middle.
  const tall = ratio < 1;
  // The new frame is put before the one leaving, which keeps its place (and its motion) while it is covered.
  const frame = (s: Shown, gone: boolean) => (
    <div key={s.key} aria-hidden="true"
      className={`uv-drift__frame${s.near && s.anchored ? ' uv-drift__frame--anchored' : ''}${s.near && sweep ? ' uv-drift__frame--sweep' : ''}${gone ? ' uv-drift__frame--leaving' : ''}`}
      style={s.subject ? { '--uv-subject-x': s.subject.x, '--uv-subject-y': s.subject.y } as CSSProperties : undefined}>
      <img className="uv-drift__layer uv-drift__back" src={mediaUrl(s.far)} alt="" />
      {s.near && <img className="uv-drift__layer uv-drift__front" src={mediaUrl(s.near)} alt="" />}
    </div>
  );
  return (
    <div className={`uv-drift uv-drift--${fit}${shown?.subject ? ' uv-drift--placed' : ''}${tall ? ' uv-drift--tall' : ''} ${className}`}
      style={{ '--uv-drift-ratio': ratio } as CSSProperties}>
      {shown ? frame(shown, false) : (
        // The picture itself, still, while its layers are made, so the stage is never empty.
        <div aria-hidden="true" className="uv-drift__frame uv-drift__frame--waiting">
          <img className="uv-drift__layer uv-drift__still" src={mediaUrl(picture.url)} alt="" />
        </div>
      )}
      {leaving && leaving.key !== shown?.key && frame(leaving, true)}
      {failed === key && <p className="uv-drift__failed" role="alert">This picture could not be opened.</p>}
    </div>
  );
}
