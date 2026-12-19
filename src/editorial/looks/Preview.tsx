import { useEffect, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMoon, faSun } from '@fortawesome/free-solid-svg-icons';
import { editorialApi } from '../api';
import { useAsync } from '../useAsync';
import { PreviewArt } from './art';
import studio from './studio.svg';
import folio from './folio.svg';
import vector from './vector.svg';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/fraunces';
import '@fontsource-variable/source-sans-3';
import '@fontsource-variable/ibm-plex-sans';
import '@fontsource/barlow-condensed/latin-600.css';
import './looks.css';

const looks = ['Studio', 'Folio', 'Vector'] as const;
const icons = { Studio: studio, Folio: folio, Vector: vector };
type Look = typeof looks[number];
type Mode = 'light' | 'dark';
const query = new URLSearchParams(window.location.search);
let lastLook = looks.find(name => name.toLowerCase() === query.get('look')) ?? 'Studio';
let lastMode: Mode = document.documentElement.dataset.editorialAppearance === 'dark' ? 'dark' : 'light';

// Keep the comparison local to this tab. A route change can remount the
// preview, so remember the two choices for the module's lifetime.
export default function Preview({ children }: { children: ReactNode }) {
  const { id = '', kind } = useParams();
  const [look, setLook] = useState<Look>(lastLook);
  const [mode, setMode] = useState<Mode>(lastMode);
  useEffect(() => {
    const icon = document.createElement('link');
    icon.rel = 'icon';
    icon.type = 'image/svg+xml';
    icon.sizes.add('any');
    icon.href = icons[look];
    document.head.append(icon);
    return () => icon.remove();
  }, [look]);
  const shelf = !kind;
  const { data } = useAsync(signal => shelf ? editorialApi.listMedia(id, signal) : Promise.resolve([]), [id, shelf]);
  const pictures = shelf ? (data ?? []).filter(a => a.universeId === id && a.url && a.kind !== 'map') : [];

  return (
    <div className="look" data-look={look} data-mode={mode}>
      <div className="look-tools" role="group" aria-label="Preview style">
        {looks.map(name => <button type="button" key={name} className="editorial-button editorial-button--toggle"
          aria-pressed={look === name} onClick={() => { lastLook = name; setLook(name); }}>{name}</button>)}
        <button type="button" className="editorial-button editorial-button--icon"
          aria-label={mode === 'dark' ? 'Preview light mode' : 'Preview dark mode'}
          title={mode === 'dark' ? 'Preview light mode' : 'Preview dark mode'}
          onClick={() => { lastMode = mode === 'dark' ? 'light' : 'dark'; setMode(lastMode); }}>
          <FontAwesomeIcon icon={mode === 'light' ? faMoon : faSun} />
        </button>
      </div>
      <PreviewArt.Provider value={pictures}>{children}</PreviewArt.Provider>
    </div>
  );
}
