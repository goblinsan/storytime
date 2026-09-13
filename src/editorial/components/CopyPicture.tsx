import { useEffect, useState } from 'react';
import { mediaUrl } from '../mediaUrl';

/**
 * Put a kept picture on the clipboard, so it can be pasted somewhere else.
 *
 * The somewhere is usually a chat with an image model: a character's portrait
 * pasted in as the reference for the next drawing of them, which is the one way
 * a picture reaches a GPT, since an action cannot hand it one.
 *
 * Always as PNG, because that is the one image type every browser's clipboard
 * takes. The picture is fetched and redrawn inside the click: Safari only
 * allows a clipboard write that starts in the gesture, so the ClipboardItem is
 * made at once and handed the drawing still to come.
 */
export default function CopyPicture({ url, label = 'Copy picture' }: { url: string; label?: string }) {
  const [said, setSaid] = useState<string | null>(null);

  useEffect(() => {
    if (!said) return undefined;
    const t = setTimeout(() => setSaid(null), 2500);
    return () => clearTimeout(t);
  }, [said]);

  const copy = async () => {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      setSaid('This browser cannot copy pictures');
      return;
    }
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': asPng(url) })]);
      setSaid('Copied');
    } catch (e) {
      setSaid(e instanceof Error && e.name === 'NotAllowedError' ? 'Copying was not allowed' : 'Could not copy it');
    }
  };

  return (
    <button type="button" className="editorial-link" aria-live="polite" onClick={copy}>{said ?? label}</button>
  );
}

async function asPng(url: string): Promise<Blob> {
  const response = await fetch(mediaUrl(url), { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`could not read the picture (${response.status})`);
  const blob = await response.blob();
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('could not redraw the picture'))), 'image/png');
  });
}
