import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowRight, faCheck, faChevronLeft, faChevronRight, faClone, faCopy, faRotateLeft } from '@fortawesome/free-solid-svg-icons';
import { editorialApi } from '../api';
import { mediaUrl } from '../mediaUrl';
import { useAsync } from '../useAsync';
import { bodies, defaults, describe, family, headings, palettes, treatment, type Choice, type Slot } from './choices';
import studio from './studio.svg';

type Props = {
  id: string;
  picture?: string | null;
  choices: Record<Slot, Choice>;
  slot: Slot;
  mode: string;
  appearance: ReactNode;
  select: (slot: Slot) => void;
  change: (choice: Choice) => void;
  close: () => void;
};

const tabs = ['Colors', 'Headings', 'Body'] as const;
type Tab = typeof tabs[number];
const colors = Object.keys(palettes) as Choice['palette'][];
const swatches = ['ink', 'accent', 'second', 'rail', 'paper'];

function Picker({ choice, change, title, prose }: { choice: Choice; change: Props['change']; title: string; prose?: string }) {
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
        {tab === 'Colors' ? colors.map(name => (
          <button key={name} type="button" className="editorial-button editorial-button--toggle study-option"
            style={treatment({ ...choice, palette: name })} aria-pressed={choice.palette === name}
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

export default function Study({ id, picture, choices, slot, mode, appearance, select, change, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { data, error, retry } = useAsync(signal => editorialApi.getUniverseTree(id, signal), [id]);
  const [index, setIndex] = useState(0);
  const stories = data?.stories ?? [];
  const story = stories[index] ?? stories[0];
  const current = choices[slot];
  const other = slot === 'A' ? 'B' : 'A';
  const [copied, setCopied] = useState('');
  const summary = `Contesora ${mode}: ${describe(current)}`;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(''), 2200);
    return () => clearTimeout(timeout);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(summary);
    } catch {
      window.prompt('Copy selection', summary);
    }
  }
  return (
    <dialog ref={dialog} className="study" aria-label="Style study" onCancel={close}>
      <header>
        <strong><img src={mediaUrl(studio)} alt="" />Contesora</strong>
        <span>Style study</span>
        {appearance}
        <button type="button" className="editorial-button editorial-button--secondary" onClick={copy}
          aria-label="Copy selection" title={summary}>
          <FontAwesomeIcon icon={copied === summary ? faCheck : faCopy} />
          <span aria-live="polite">{copied === summary ? 'Copied' : 'Copy selection'}</span>
        </button>
        <button type="button" className="editorial-button study-open" onClick={close}>
          Preview {slot} <FontAwesomeIcon icon={faArrowRight} />
        </button>
      </header>
      <div className="study-grid">
        <div className="study-controls">
          <div className="study-bar">Editing {slot}
            <button type="button" className="editorial-button editorial-button--secondary"
              title={`Copy all settings from ${other} to ${slot}`} onClick={() => change(choices[other])}>
              <FontAwesomeIcon icon={faClone} /> Match {other}
            </button>
            <button type="button" className="editorial-button editorial-button--icon"
              aria-label={`Reset ${slot}`} title={`Reset ${slot}`} onClick={() => change(defaults[slot])}>
              <FontAwesomeIcon icon={faRotateLeft} />
            </button>
          </div>
          <Picker choice={current} change={change} title={story?.title ?? data?.universe.title ?? 'Contesora'}
            prose={story?.premise || story?.seed} />
        </div>
        <section className="study-comparison" aria-label="Compare styles">
          <div className="study-bar">
            <span>{data?.universe.title ?? (error ? 'Could not load stories' : 'Loading stories...')}</span>
            {error && <button type="button" className="editorial-button editorial-button--secondary" onClick={retry}>Retry</button>}
            {stories.length > 1 && <>
              <button type="button" className="editorial-button editorial-button--icon" title="Previous story" aria-label="Previous story"
                onClick={() => setIndex((index + stories.length - 1) % stories.length)}><FontAwesomeIcon icon={faChevronLeft} /></button>
              <small>{index + 1} / {stories.length}</small>
              <button type="button" className="editorial-button editorial-button--icon" title="Next story" aria-label="Next story"
                onClick={() => setIndex((index + 1) % stories.length)}><FontAwesomeIcon icon={faChevronRight} /></button>
            </>}
          </div>
          <div className="study-spread">
            {(['A', 'B'] as const).map(key => {
              const sample = choices[key];
              return (
                <button type="button" key={key} className="editorial-button editorial-button--toggle study-sample"
                  aria-label={`Edit ${key}: ${describe(sample)}`} aria-pressed={key === slot}
                  style={treatment(sample)} onClick={() => select(key)}>
                  <span className="study-caption">
                    <b>{key}</b>
                    <span>{sample.palette}<small>{sample.heading} {sample.weight} / {sample.body}</small></span>
                    {slot === key && <FontAwesomeIcon icon={faCheck} />}
                  </span>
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
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </dialog>
  );
}
