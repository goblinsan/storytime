import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { editorialApi, type InspirationPicture } from '../api';
import { layersOf } from '../drift';
import { mediaUrl } from '../mediaUrl';

/**
 * A picture drifting slowly, for Inspiration (docs/story-shaping-intent.md,
 * "Inspiration"; the operator's Lake Tahoe desktop picture, which "gently pans
 * to the left for about 2 minutes"). Two minutes to the left and back; with
 * its layers made, the subject drifts twice as far as the background, which is
 * what gives it depth. Still for an author who has asked for less motion.
 *
 * In the gallery the picture is whole, at its own shape ("whole"), with a pan
 * wide enough to see; behind the universe page it covers its band ("cover"),
 * gently, with the subject placed in it. A new picture fades in over the one
 * before. `sweep` plays one quick pass first, to show what depth just did.
 *
 * The layers are made here from the picture and its mask (src/editorial/drift.ts).
 */

interface Props {
  universeId: string;
  picture: InspirationPicture;
  fit?: 'whole' | 'cover';
  sweep?: boolean;
  className?: string;
}

type Shown = { key: string; back: string; front: string | null; ratio: number; subject: { x: number; y: number } | null };
const forget = (shown: Shown | null) => { if (shown) [shown.back, shown.front].forEach((u) => { if (u) URL.revokeObjectURL(u); }); };

export default function Drift({ universeId, picture, fit = 'cover', sweep = false, className = '' }: Props) {
  const key = `${picture.id}:${picture.layered}`;
  const [shown, setShown] = useState<Shown | null>(null);
  const [leaving, setLeaving] = useState<Shown | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const current = useRef<Shown | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    const load = async (which: 'picture' | 'mask') => {
      const res = await fetch(editorialApi.inspirationFile(universeId, picture.id, which), { signal: stop.signal });
      if (!res.ok) throw new Error(`${which} ${res.status}`);
      return createImageBitmap(await res.blob());
    };
    (async () => {
      const whole = await load('picture');
      const mask = picture.layered ? await load('mask').catch(() => null) : null;
      const layers = await layersOf(whole, mask);
      const next: Shown = {
        key, back: URL.createObjectURL(layers.background), front: layers.foreground ? URL.createObjectURL(layers.foreground) : null,
        ratio: layers.width / layers.height, subject: layers.subject,
      };
      if (stop.signal.aborted) { forget(next); return; }
      // The picture before stays under the new one while it fades in.
      const before = current.current;
      current.current = next;
      setLeaving(before);
      setShown(next);
      setFailed(null);
    })().catch(() => { if (!stop.signal.aborted) setFailed(key); });
    return () => stop.abort();
  }, [universeId, picture.id, picture.layered, key]);

  // Once the new picture has faded in, the one before is let go.
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = window.setTimeout(() => { forget(leaving); setLeaving(null); }, 1400);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  useEffect(() => () => forget(current.current), []);

  const ratio = shown?.ratio ?? (picture.width && picture.height ? picture.width / picture.height : 1.5);
  // The new frame is put before the one leaving, which keeps its place (and its motion) while it is covered.
  const frame = (s: Shown, gone: boolean) => (
    <div key={s.key} aria-hidden="true" className={gone ? 'uv-drift__frame uv-drift__frame--leaving' : 'uv-drift__frame'}
      style={s.subject ? { '--uv-subject-x': s.subject.x, '--uv-subject-y': s.subject.y } as CSSProperties : undefined}>
      <img className="uv-drift__layer uv-drift__back" src={mediaUrl(s.back)} alt="" />
      {s.front && <img className="uv-drift__layer uv-drift__front" src={mediaUrl(s.front)} alt="" />}
    </div>
  );
  return (
    <div className={`uv-drift uv-drift--${fit}${sweep ? ' uv-drift--sweep' : ''}${shown?.subject ? ' uv-drift--placed' : ''} ${className}`}
      style={{ '--uv-drift-ratio': ratio } as CSSProperties}>
      {shown && frame(shown, false)}
      {leaving && leaving.key !== shown?.key && frame(leaving, true)}
      {failed === key && <p className="uv-drift__failed" role="alert">This picture could not be opened.</p>}
    </div>
  );
}
