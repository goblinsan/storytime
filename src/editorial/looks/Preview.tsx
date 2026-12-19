import { useEffect, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMoon, faSliders, faSun } from '@fortawesome/free-solid-svg-icons';
import { editorialApi } from '../api';
import { useAsync } from '../useAsync';
import { PreviewArt } from './art';
import studio from './studio.svg';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/roboto-slab';
import '@fontsource-variable/ibm-plex-sans';
import '@fontsource-variable/outfit';
import '@fontsource-variable/source-serif-4';
import '@fontsource-variable/source-sans-3';
import '@fontsource-variable/atkinson-hyperlegible-next';
import '@fontsource-variable/exo-2';
import '@fontsource-variable/fraunces';
import { defaults, describe, treatment, type Slot } from './choices';
import Study from './Study';
import './looks.css';
import './study.css';

type Mode = 'light' | 'dark';
const query = new URLSearchParams(window.location.search);
// Keep both samples across route remounts without touching saved themes.
let preview = {
  choices: defaults,
  slot: (query.has('study') ? 'B' : 'A') as Slot,
  mode: (document.documentElement.dataset.editorialAppearance === 'dark' ? 'dark' : 'light') as Mode,
  open: query.has('study'),
};

export default function Preview({ children }: { children: ReactNode }) {
  const { id = '', kind } = useParams();
  const [state, setState] = useState(preview);
  const { choices, slot, mode, open } = state;
  function update(change: Partial<typeof state>) {
    preview = { ...state, ...change };
    setState(preview);
  }
  useEffect(() => {
    const icon = document.createElement('link');
    icon.rel = 'icon';
    icon.type = 'image/svg+xml';
    icon.sizes.add('any');
    icon.href = studio;
    document.head.append(icon);
    return () => icon.remove();
  }, []);
  const shelf = !kind || open;
  const { data } = useAsync(signal => shelf ? editorialApi.listMedia(id, signal) : Promise.resolve([]), [id, shelf]);
  const pictures = shelf ? (data ?? []).filter(a => a.universeId === id && a.url && a.kind !== 'map') : [];

  const toggle = mode === 'dark' ? 'Preview light mode' : 'Preview dark mode';
  const appearance = (
    <button type="button" className="editorial-button editorial-button--icon" aria-label={toggle} title={toggle}
      onClick={() => update({ mode: mode === 'dark' ? 'light' : 'dark' })}>
      <FontAwesomeIcon icon={mode === 'light' ? faMoon : faSun} />
    </button>
  );
  return (
    <div className="look" data-mode={mode} style={treatment(choices[slot])}>
      <div className="look-tools" role="group" aria-label="Style preview">
        <button type="button" className="editorial-button editorial-button--secondary" onClick={() => update({ open: true })}>
          <FontAwesomeIcon icon={faSliders} /> Style study
        </button>
        {(['A', 'B'] as const).map(key => <button type="button" key={key} className="editorial-button editorial-button--toggle"
          aria-pressed={slot === key} title={describe(choices[key])} onClick={() => update({ slot: key })}>{key}</button>)}
        <span>{describe(choices[slot])}</span>
        {appearance}
      </div>
      <PreviewArt.Provider value={pictures}>{children}</PreviewArt.Provider>
      {open && <Study id={id} picture={pictures.find(a => a.subject?.type === 'universe')?.url}
        choices={choices} slot={slot} mode={mode} appearance={appearance}
        select={key => update({ slot: key })} close={() => update({ open: false })}
        change={choice => update({ choices: { ...choices, [slot]: choice } })} />}
    </div>
  );
}
