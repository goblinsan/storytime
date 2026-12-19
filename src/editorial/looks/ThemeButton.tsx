import { useState } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPalette } from '@fortawesome/free-solid-svg-icons';
import type { Appearance } from '../themes';
import Study from './Study';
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
import './looks.css';
import './study.css';

export default function ThemeButton({ id, storyId, mode, setMode, label }: {
  id: string;
  storyId?: string;
  mode: Appearance;
  setMode: (mode: Appearance) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="editorial-button editorial-button--ghost" title="Theme" aria-label="Theme"
      onClick={() => setOpen(true)}>
      <FontAwesomeIcon icon={faPalette} />{label}
    </button>
    {open && createPortal(<Study id={id} storyId={storyId} initialMode={mode} setMode={setMode}
      close={() => setOpen(false)} />, document.body)}
  </>;
}
