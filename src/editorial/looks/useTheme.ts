import { useEffect } from 'react';
import { editorialApi } from '../api';
import { useAsync } from '../useAsync';
import { resolveChoice, treatment } from './choices';
import { themeStyle, type Appearance } from '../themes';

export function useTheme(id?: string | null) {
  const loaded = useAsync(signal => id ? editorialApi.getDirection(id, signal) : Promise.resolve(null), [id]);
  const { retry } = loaded;
  useEffect(() => {
    window.addEventListener('contesora:theme', retry);
    return () => window.removeEventListener('contesora:theme', retry);
  }, [retry]);
  return { ...loaded, theme: loaded.data?.universeId === id ? loaded.data?.theme : undefined };
}

export function contextStyle(theme: ReturnType<typeof useTheme>['theme'], mode: Appearance, storyId?: string) {
  // Keep explicit older presets in effect until the owner chooses a new one.
  if (theme && !['neutral-codex', 'orbit'].includes(theme.id) && !theme.overrides.universe &&
      !(storyId && theme.overrides[`story:${storyId}`])) {
    return themeStyle(theme.id, null, mode);
  }
  return treatment(resolveChoice(theme, storyId), mode);
}
