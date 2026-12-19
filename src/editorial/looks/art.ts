import { createContext } from 'react';
import type { MediaAsset, TreeStory } from '../api';

export const PreviewArt = createContext<MediaAsset[]>([]);

// Prefer a real cover, then a character named in the premise. A work's
// illustration is a fallback only when it belongs to this story.
export function storyArt(story: TreeStory, assets: MediaAsset[]) {
  const text = (story.title + ' ' + (story.premise ?? '').slice(0, 220)).toLowerCase();
  const named = (type: string) => assets.find(({ subject }) =>
    subject?.type === type && subject.name && text.includes(subject.name.toLowerCase()));
  const illustration = assets.filter(a => a.kind === 'panel' && a.work &&
    story.tellings.some(t => t.id === a.work?.id)).at(-1);
  return assets.find(a => a.kind === 'cover' && a.work?.id === story.id)
    ?? illustration ?? named('character') ?? named('location');
}
