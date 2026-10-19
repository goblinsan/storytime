import { useEffect, useState, type CSSProperties } from 'react';
import { editorialApi, type InspirationPicture } from '../api';
import { layersOf } from '../drift';
import { mediaUrl } from '../mediaUrl';

/**
 * A picture drifting slowly, for Inspiration (docs/story-shaping-intent.md,
 * "Inspiration"; the operator's Lake Tahoe desktop picture, which "gently pans
 * to the left for about 2 minutes"). Two minutes to the left and back, growing
 * a little so no edge shows; with its layers made, the subject drifts twice as
 * far as the background, which is what gives it depth. Still for an author who
 * has asked for less motion.
 *
 * The layers are made here from the picture and its mask (src/editorial/drift.ts)
 * and laid in one frame sized to cover the space at the picture's own shape, so
 * the subject never meets the edge of its own layer.
 */

interface Props {
  universeId: string;
  picture: InspirationPicture;
  className?: string;
}

export default function Drift({ universeId, picture, className = '' }: Props) {
  const [shown, setShown] = useState<{ key: string; back: string; front: string | null; ratio: number } | null>(null);
  const key = `${picture.id}:${picture.layered}`;
  useEffect(() => {
    const stop = new AbortController();
    const made: string[] = [];
    const load = async (which: 'picture' | 'mask') => {
      const res = await fetch(editorialApi.inspirationFile(universeId, picture.id, which), { signal: stop.signal });
      if (!res.ok) throw new Error(`${which} ${res.status}`);
      return createImageBitmap(await res.blob());
    };
    (async () => {
      const whole = await load('picture');
      const mask = picture.layered ? await load('mask').catch(() => null) : null;
      const layers = await layersOf(whole, mask);
      if (stop.signal.aborted) return;
      const back = URL.createObjectURL(layers.background);
      const front = layers.foreground ? URL.createObjectURL(layers.foreground) : null;
      made.push(back, ...(front ? [front] : []));
      setShown({ key, back, front, ratio: layers.width / layers.height });
    })().catch(() => { /* the picture stays as it was */ });
    return () => { stop.abort(); made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [universeId, picture.id, picture.layered, key]);

  const ready = shown?.key === key ? shown : null;
  return (
    <div className={`uv-drift ${className}`} aria-hidden="true" style={{ '--uv-drift-ratio': ready?.ratio ?? (picture.width && picture.height ? picture.width / picture.height : 1.5) } as CSSProperties}>
      {ready && (
        <div className="uv-drift__frame">
          <img className="uv-drift__layer uv-drift__back" src={mediaUrl(ready.back)} alt="" />
          {ready.front && <img className="uv-drift__layer uv-drift__front" src={mediaUrl(ready.front)} alt="" />}
        </div>
      )}
    </div>
  );
}
