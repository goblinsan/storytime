import { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faChevronLeft, faChevronRight, faMoon, faSun, faXmark, faImage } from '@fortawesome/free-solid-svg-icons';
import { editorialApi, type MediaAsset, type UniverseDirectionResponse, type TreeStory } from '../api';
import { PUBLIC_BUILD } from '../account';
import { mediaUrl } from '../mediaUrl';
import { useAsync } from '../useAsync';
import { bodies, colorsFor, family, headings, orbit, palettes, resolveChoice, treatment, withChoice, type Choice } from './choices';
import type { Appearance } from '../themes';
import { sampleImage } from './imagePalette';
import studio from './studio.svg';

type Props = {
  id: string;
  storyId?: string;
  initialMode: Appearance;
  setMode: (mode: Appearance) => void;
  close: () => void;
};

const tabs = ['Colors', 'Headings', 'Body', 'Art'] as const;
type Tab = typeof tabs[number];
const colors = Object.keys(palettes) as Choice['palette'][];
const swatches = ['ink', 'accent', 'second', 'rail', 'paper'];

type ArtProps = { pictures: MediaAsset[]; busy: boolean; sample: (source: File | string) => void };
function Artwork({ pictures, busy, sample }: ArtProps) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input hidden type="file" accept="image/png,image/jpeg,image/webp,image/avif" ref={input}
      onChange={e => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = '';
        if (file) void sample(file);
      }} />
    <button type="button" className="editorial-button editorial-button--secondary" disabled={busy} onClick={() => input.current?.click()}>
      <FontAwesomeIcon icon={faImage} /> Choose local image
    </button>
    {busy && <span role="status">Sampling colors...</span>}
    <div className="study-art">
      {pictures.map(pic => <button key={pic.id} type="button" disabled={busy}
        className="editorial-button editorial-button--toggle" onClick={() => sample(mediaUrl(pic.url))}
        title={pic.title} aria-label={pic.title || 'Use picture'}>
        <img src={mediaUrl(pic.url)} loading="lazy" alt="" onError={e => { e.currentTarget.parentElement!.hidden = true; }} />
      </button>)}
    </div>
  </>;
}

function Picker({ choice, change, title, prose, mode, ...art }: ArtProps & {
  choice: Choice; change: (next: Choice) => void; title: string; prose?: string; mode: Appearance;
}) {
  const [tab, setTab] = useState<Tab>('Colors');
  const fonts = tab === 'Headings' ? headings : bodies;
  return (
    <aside className="study-picker">
      <div className="study-tabs" role="group" aria-label="Style settings">
        {tabs.map(name => <button type="button" key={name} className="editorial-button editorial-button--toggle"
          aria-pressed={name === tab} onClick={() => setTab(name)}>{name}</button>)}
      </div>
      {tab === 'Headings' && <label className="study-weight">Weight
        <input type="range" min="400" max="700" step="50" value={choice.weight}
          onChange={e => change({ ...choice, weight: e.target.valueAsNumber })} />
        <output>{choice.weight}</output>
      </label>}
      <div className="study-options" key={tab} role="group" aria-label={tab}>
        {tab === 'Art' ? <Artwork {...art} /> : tab === 'Colors' ? (choice.seeds ? ['Artwork' as const, ...colors] : colors).map(name => (
          <button key={name} type="button" className="editorial-button editorial-button--toggle study-option"
            style={colorsFor({ ...choice, palette: name }, mode) as React.CSSProperties} aria-pressed={choice.palette === name}
            onClick={() => change({ ...choice, palette: name })}>
            {name}
            <span className="study-swatches">{swatches.map(role =>
              <i key={role} style={{ background: `var(--${role})` }} />)}</span>
            {choice.palette === name && <FontAwesomeIcon icon={faCheck} />}
          </button>
        )) : fonts.map(name => {
          const heading = tab === 'Headings';
          const selected = name === (heading ? choice.heading : choice.body);
          return (
            <button key={name} type="button" className="editorial-button editorial-button--toggle study-option"
              aria-pressed={selected} aria-label={name} onClick={() => change({ ...choice, [heading ? 'heading' : 'body']: name })}>
              <span>{name}
                <span className={heading ? 'study-heading' : 'study-body'} style={{ fontFamily: family(name) }}>
                  {heading ? title : prose || title}
                </span>
              </span>
              {selected && <FontAwesomeIcon icon={faCheck} />}
            </button>
          );
        })}
      </div>
    </aside>
  );
}


type Theme = NonNullable<UniverseDirectionResponse['theme']>;

// The public profile has the works index, but not the universe-view routes.
async function examples(id: string, signal: AbortSignal) {
  if (!PUBLIC_BUILD) return editorialApi.getUniverseTree(id, signal);
  const [universe, { works }] = await Promise.all([
    editorialApi.getUniverse(id, signal), editorialApi.listWorkTree(id, signal),
  ]);
  const roots = works.filter(w => !w.parentId);
  const stories: TreeStory[] = roots.filter(w => !roots.some(r => r.id === w.adaptedFromId)).map(w => ({
    ...w, premise: w.description, tellings: [],
    chapters: works.filter(p => p.parentId === w.id).map(p => ({ ...p, number: p.partNumber })),
  }));
  return { universe, stories };
}

export default function Study(props: Props) {
  const { id, storyId, close, initialMode, setMode } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const { data, error, retry } = useAsync(signal => examples(id, signal), [id]);
  const settings = useAsync(signal => editorialApi.getDirection(id, signal), [id]);
  const media = useAsync(signal => editorialApi.listMedia(id, signal), [id]);
  const pictures = (media.data ?? []).filter(a => a.universeId === id && a.url);
  const [index, setIndex] = useState(0);
  const [scope, setScope] = useState(storyId);
  const [draft, setDraft] = useState<Choice | null>();
  const [mode, previewMode] = useState(initialMode);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<string>();
  useEffect(() => () => {
    if (source?.startsWith('blob:')) URL.revokeObjectURL(source);
  }, [source]);
  const stories = data?.stories ?? [];
  const story = scope ? stories.find(s => s.id === scope) : stories[index];
  const theme = settings.data?.theme;
  const saved = resolveChoice(theme, scope);
  const current = draft === null ? resolveChoice(theme) : draft ?? saved;
  const picture = source ?? ((scope && pictures.find(a => a.subject?.id === scope || a.work?.id === scope))
    || pictures.find(a => a.subject?.type === 'universe'))?.url;
  async function sample(image: File | string) {
    setBusy(true);
    setMessage('');
    const url = typeof image === 'string' ? image : URL.createObjectURL(image);
    try {
      const seeds = await sampleImage(url);
      if (!dialog.current) {
        if (typeof image !== 'string') URL.revokeObjectURL(url);
        return;
      }
      setSource(url);
      setDraft({ ...current, palette: 'Artwork', seeds });
    } catch {
      if (typeof image !== 'string') URL.revokeObjectURL(url);
      setMessage('Could not read this image. Try a local PNG or JPEG.');
    } finally { setBusy(false); }
  }
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  async function save(snapshot: Theme) {
    setSaving(true);
    setMessage('');
    try {
      if (draft !== undefined) {
        await editorialApi.saveTheme(id, {
          themeId: scope ? undefined : 'orbit',
          overrides: withChoice(snapshot, scope, draft),
          previousOverrides: snapshot.overrides,
        });
        window.dispatchEvent(new Event('contesora:theme'));
      }
      setMode(mode);
      close();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save theme.');
      setSaving(false);
    }
  }
  const toggle = mode === 'light' ? 'Dark mode' : 'Light mode';
  return (
    <dialog ref={dialog} className="study" style={{ colorScheme: mode }} aria-label="Theme"
      onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); if (!saving) close(); }}>
      <header>
        <strong><img src={mediaUrl(studio)} alt="" />Contesora</strong>
        <span>Theme</span>
        <button type="button" className="editorial-button editorial-button--icon" aria-label={toggle}
          title={toggle} onClick={() => previewMode(mode === 'light' ? 'dark' : 'light')}>
          <FontAwesomeIcon icon={mode === 'light' ? faMoon : faSun} />
        </button>
        <button type="button" className="editorial-button study-open" disabled={!theme || busy || saving || !data || (scope !== undefined && !story)}
          onClick={() => theme && save(theme)}>{saving ? 'Saving...' : 'Save theme'}</button>
        <button type="button" className="editorial-button editorial-button--icon" title="Cancel" aria-label="Cancel" disabled={saving} onClick={close}>
          <FontAwesomeIcon icon={faXmark} />
        </button>
      </header>
      <div className="study-grid" inert={saving || busy || !theme && !settings.error}>
        <div className="study-controls">
          <div className="study-bar">
            <select aria-label="Apply to" value={scope ?? ''} onChange={e => {
              setScope(e.target.value || undefined);
              setDraft(undefined);
              setSource(undefined);
              setMessage('');
            }}>
              <option value="">Universe: {data?.universe.title}</option>
              {stories.map(s => <option value={s.id} key={s.id}>Story: {s.title}</option>)}
            </select>
          </div>
          {message && <span role="alert">{message}</span>}
          {settings.error && <button type="button" className="editorial-button editorial-button--secondary"
            onClick={settings.retry}>Retry loading theme</button>}
          <Picker choice={current} change={setDraft} title={story?.title ?? data?.universe.title ?? 'Contesora'}
            prose={story?.premise || story?.seed} mode={mode} pictures={pictures} busy={busy} sample={sample} />
          <button type="button" className="editorial-button editorial-button--secondary study-default"
            onClick={() => { setDraft(scope ? null : orbit); setSource(undefined); }}>
            {scope ? draft === null ? 'Using universe theme' : 'Use universe theme' : 'Reset to Orbit'}
          </button>
        </div>
        <section className="study-comparison" aria-label="Compare themes">
          <div className="study-bar">
            <span>{scope ? story?.title : data?.universe.title ?? (error ? 'Could not load stories' : 'Loading stories...')}</span>
            {error && <button type="button" className="editorial-button editorial-button--secondary" onClick={retry}>Retry</button>}
            {!scope && stories.length > 1 && <>
              <button type="button" className="editorial-button editorial-button--icon" title="Previous story" aria-label="Previous story"
                onClick={() => setIndex((index + stories.length - 1) % stories.length)}><FontAwesomeIcon icon={faChevronLeft} /></button>
              <small>{index + 1} / {stories.length}</small>
              <button type="button" className="editorial-button editorial-button--icon" title="Next story" aria-label="Next story"
                onClick={() => setIndex((index + 1) % stories.length)}><FontAwesomeIcon icon={faChevronRight} /></button>
            </>}
          </div>
          <div className="study-spread">
            {[saved, current].map((sample, i) => (
              <div key={i} className="study-sample" style={treatment(sample, mode)}>
                <div className="study-caption">
                  <span>{i === 0 ? 'Current' : 'Preview'} · {sample.palette}
                    <small>{sample.heading} {sample.weight} / {sample.body}</small>
                  </span>
                  <span className="study-swatches">{swatches.map(role =>
                    <i key={role} style={{ background: `var(--${role})` }} />)}</span>
                </div>
              <span className="study-page">
                {picture && <img key={picture} src={mediaUrl(picture)} alt="" onError={e => { e.currentTarget.hidden = true; }} />}
                <span className="study-title">{story?.title ?? data?.universe.title ?? 'Contesora'}</span>
                {story && <span className="study-prose">
                  <span className="study-counts">
                    <span><b>{story.chapters.length}</b> {story.chapters.length === 1 ? 'Chapter' : 'Chapters'}</span>
                    <span><b>{story.openQuestions ?? 0}</b> {story.openQuestions === 1 ? 'Open question' : 'Open questions'}</span>
                  </span>
                  {story.premise || story.seed}
                  {story.chapters.slice(0, 3).map((chapter, i) =>
                    <span key={chapter.id} className="study-chapter">
                      <b>{String(chapter.number ?? i + 1).padStart(2, '0')}</b>{chapter.title}
                    </span>)}
                </span>}
              </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </dialog>
  );
}
