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
 * gently, with what is near placed in it. `sweep` plays one quick pass first,
 * to show what depth just did.
 *
 * Moving between pictures nothing blinks or snaps: a new picture shows at
 * once, as itself, standing where its drift begins, while its layers are made
 * (src/editorial/drift.ts); the layers come in over it, already decoded; and
 * a picture given depth comes in over itself, the flat picture holding still
 * underneath.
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

type Shown = {
  key: string; pictureId: string; far: string; near: string | null; ratio: number;
  subject: { x: number; y: number } | null; anchored: boolean; margins: Layers['margins'];
  /** Where the flat picture stood when this frame came in over it (the same picture given depth). */
  settleFrom?: string | null;
  /** Under a picture of another shape: shown whole within the new frame, never squeezed into it. */
  otherShape?: boolean;
};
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

/** An image fully decoded, so the frame that shows it paints it at once (a frame shown before its images were ready painted the bare page for a moment). */
const decoded = async (url: string) => {
  const image = new Image();
  image.src = url;
  await image.decode().catch(() => {});
};

/**
 * How much more the far layer is zoomed so the side edges the lined-up painting does not reach never come into view
 * as it pans: for its pan and zoom as the keyframes in universe-view.css have them, at the end of the drift that
 * shows most. Not for a band along the top or bottom: zooming to hide one moved the far scene's horizon away from
 * the author's; that band takes a soft fill instead (src/editorial/drift.ts).
 */
function fartherZoom(m: Layers['margins'], fit: 'whole' | 'cover', anchored: boolean): number {
  const [pan, zoom] = fit === 'whole' ? (anchored ? [0.05, 1.12] : [0.04, 1.09]) : (anchored ? [0.02, 1.08] : [0.015, 1.07]);
  // With room for the few pixels over which the painting's edge fades into the band (drift.ts), so neither shows.
  const room = (edge: number) => Math.max(0.05, 0.5 - (edge > 0 ? edge + 0.015 : 0));
  const need = Math.max((0.5 + pan) / room(m.left), (0.5 + pan) / room(m.right));
  // Never more than a little: zoomed further, the far scene looks magnified; what little of a band shows is soft.
  return Math.min(1.08, Math.max(1, need / zoom));
}

/** How long a frame takes to come in (the `uv-drift-in` animation), and then what was under it goes. */
const COMING_IN_MS = 450;

export default function Drift({ universeId, picture, fit = 'cover', sweep = false, label, className = '' }: Props) {
  // Without motion there is nothing for depth to do: the picture itself, as the author made it.
  const still = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const layered = picture.layered && !still;
  const key = `${picture.id}:${layered}`;
  const [shown, setShown] = useState<Shown | null>(null);
  const [under, setUnder] = useState<Shown | null>(null);
  const [waiting, setWaiting] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const current = useRef<Shown | null>(null);
  const frames = useRef<HTMLDivElement | null>(null);
  const wanted = picture.width && picture.height ? picture.width / picture.height : null;

  useEffect(() => {
    const stop = new AbortController();
    const before = current.current;
    const samePicture = before?.pictureId === picture.id;
    if (before && !samePicture) {
      // Another picture: it shows at once, as itself, over the one before, while its layers are made. The one before
      // stays under it until the new picture has loaded, fitted whole within the frame if it is another shape:
      // filling the frame it showed squeezed or stretched, under the new picture's name; taken away, nothing showed.
      const sameShape = wanted !== null && Math.abs(before.ratio - wanted) / wanted < 0.01;
      setUnder((u) => {
        if (u && u !== before) forget(u);
        return sameShape ? before : { ...before, otherShape: true };
      });
      setShown(null);
      current.current = null;
    }
    if (!samePicture) setWaiting(true);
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
      const next: Shown = {
        key, pictureId: picture.id, far: URL.createObjectURL(layers.far), near: layers.near ? URL.createObjectURL(layers.near) : null,
        ratio: layers.width / layers.height, subject: layers.subject, anchored: layers.anchored, margins: layers.margins,
      };
      await Promise.all([next.far, next.near].filter((u): u is string => Boolean(u)).map(decoded));
      if (stop.signal.aborted) { forget(next); return; }
      // The same picture given depth comes in over itself, which holds still underneath; what is near starts where
      // the flat picture stood and settles into place, so it is never seen twice while the layers come in.
      const prior = current.current;
      if (prior) {
        const flat = frames.current?.querySelector<HTMLImageElement>(`[data-frame="${CSS.escape(prior.key)}"] .uv-drift__back`);
        const stood = flat ? getComputedStyle(flat).transform : null;
        if (prior.pictureId === next.pictureId && stood && stood !== 'none') next.settleFrom = stood;
        setUnder((u) => { if (u && u !== prior) forget(u); return prior; });
      }
      current.current = next;
      setShown(next);
      setFailed(null);
    })().catch(() => { if (!stop.signal.aborted) setFailed(key); });
    return () => stop.abort();
  }, [universeId, picture.id, layered, key, wanted]);

  // Once the new frame has come in, what was under it, and the picture itself, go.
  useEffect(() => {
    if (!shown) return undefined;
    const timer = window.setTimeout(() => {
      setWaiting(false);
      setUnder((u) => { if (u) forget(u); return null; });
    }, COMING_IN_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);
  useEffect(() => () => { forget(current.current); }, []);

  const ratio = shown?.ratio ?? (picture.width && picture.height ? picture.width / picture.height : 1.5);
  // A portrait behind the universe page shows its top, where a face usually is, not its middle; so does a square
  // picture of a character (a square emblem keeps its middle).
  const tall = ratio < 0.9 || (ratio <= 1.05 && picture.subject === 'character');
  const frame = (s: Shown, place: 'top' | 'under') => {
    const settle = place === 'top' && s.near && s.anchored && Boolean(s.settleFrom);
    return (
    <div key={s.key} aria-hidden="true" data-frame={s.key}
      className={`uv-drift__frame${s.near && s.anchored ? ' uv-drift__frame--anchored' : ''}${s.near && sweep && place === 'top' ? ' uv-drift__frame--sweep' : ''}${settle ? ' uv-drift__frame--settle' : ''}${place === 'under' ? ' uv-drift__frame--under' : ''}${place === 'under' && s.otherShape ? ' uv-drift__frame--other-shape' : ''}`}
      style={{
        '--uv-far-extra': s.near ? fartherZoom(s.margins, fit, s.anchored) : 1,
        ...(settle ? { '--uv-settle-from': s.settleFrom } : {}),
        ...(s.subject ? { '--uv-subject-x': s.subject.x, '--uv-subject-y': s.subject.y } : {}),
      } as CSSProperties}>
      <img className="uv-drift__layer uv-drift__back" src={mediaUrl(s.far)} alt="" />
      {s.near && <img className="uv-drift__layer uv-drift__front" src={mediaUrl(s.near)} alt="" />}
    </div>
    );
  };
  return (
    <div ref={frames} className={`uv-drift uv-drift--${fit}${shown?.subject ? ' uv-drift--placed' : ''}${tall ? ' uv-drift--tall' : ''} ${className}`}
      style={{ '--uv-drift-ratio': ratio } as CSSProperties} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {under && frame(under, 'under')}
      {waiting && (
        // The picture itself, while its layers are made, standing where its drift begins.
        <div aria-hidden="true" className={`uv-drift__frame uv-drift__frame--waiting${layered ? ' uv-drift__frame--waiting-depth' : ''}`}>
          <img className="uv-drift__layer uv-drift__still" src={mediaUrl(picture.url)} alt=""
            onLoad={() => setUnder((u) => { if (u && u.pictureId !== picture.id) { forget(u); return null; } return u; })} />
        </div>
      )}
      {shown && frame(shown, 'top')}
      {failed === key && <p className="uv-drift__failed" role="alert">This picture could not be opened.</p>}
    </div>
  );
}
