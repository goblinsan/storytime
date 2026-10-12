import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faBook, faBuildingColumns, faChevronDown, faChevronRight, faClockRotateLeft, faDragon, faEarthAmericas,
  faMicrochip, faPhotoFilm, faUsers, type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { editorialApi, type ShapeFocus, type ShapeStory, type ShapeUniverse } from '../api';
import ShapeConversation from '../components/ShapeConversation';
import { readThread, type Turn } from '../shapeThread';
import { ErrorState, LoadingState } from '../components/StateViews';
import { readerPath, universePath, universeSectionPath, type UniverseSection } from '../paths';
import { themeStyle } from '../themes';
import { useAsync } from '../useAsync';
import { formName } from '../workFormats';
import '../styles/shape.css';

/**
 * Shape (docs/story-shaping-intent.md): a story from the top down, worked out
 * in conversation with the author's agent. A trial, beside today's pages.
 *
 * The bar says where the author is (universe, story, what is in focus); the
 * rail reaches the universe's dimensions; the navigator lays the story out by
 * its narrative (seed, premise, themes, arcs and their acts, the outline, the
 * tellings, the story's own maps) and choosing a piece of it sets what the
 * conversation is about. Opening Shape lands where the author left off.
 */

const appearanceNow = (): 'light' | 'dark' => {
  try {
    const stored = window.localStorage.getItem('editorial.appearance');
    if (stored === 'dark' || stored === 'light') return stored;
  } catch { /* fall through to the system */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

type Placement = 'right' | 'left' | 'hidden';
const PLACEMENT_KEY = 'contesora.shape.navigator';
const LAST_KEY = 'contesora.shape.last';
const readPlacement = (): Placement => {
  try {
    const v = window.localStorage.getItem(PLACEMENT_KEY);
    return v === 'left' || v === 'hidden' ? v : 'right';
  } catch { return 'right'; }
};
const store = (key: string, value: string) => { try { window.localStorage.setItem(key, value); } catch { /* not kept */ } };
const lastStoryIn = (universeId: string): string | null => {
  try {
    const last = JSON.parse(window.localStorage.getItem(LAST_KEY) ?? '{}');
    return typeof last?.[universeId] === 'string' ? last[universeId] : null;
  } catch { return null; }
};
const rememberStory = (universeId: string, storyId: string) => {
  try {
    const last = JSON.parse(window.localStorage.getItem(LAST_KEY) ?? '{}');
    window.localStorage.setItem(LAST_KEY, JSON.stringify({ ...(last && typeof last === 'object' ? last : {}), [universeId]: storyId }));
  } catch { /* not kept */ }
};

const DIMENSIONS: Array<{ key: keyof ShapeUniverse['dimensions']; label: string; icon: IconDefinition; section: UniverseSection }> = [
  { key: 'characters', label: 'Characters', icon: faUsers, section: 'characters' },
  { key: 'places', label: 'Places and maps', icon: faEarthAmericas, section: 'geography' },
  { key: 'timeline', label: 'Timeline', icon: faClockRotateLeft, section: 'timeline' },
  { key: 'societies', label: 'Societies', icon: faBuildingColumns, section: 'societies' },
  { key: 'creatures', label: 'Creatures', icon: faDragon, section: 'bestiary' },
  { key: 'technologies', label: 'Technologies', icon: faMicrochip, section: 'technologies' },
  { key: 'pictures', label: 'Pictures', icon: faPhotoFilm, section: 'media' },
];

function focusLabel(story: ShapeStory, focus: ShapeFocus): string {
  switch (focus.kind) {
    case 'story': return 'the whole story';
    case 'seed': case 'premise': case 'themes': return `the ${focus.kind}`;
    case 'outline': return 'the outline';
    case 'arc': return story.arcs.find((a) => a.id === focus.id)?.title ?? 'an arc';
    case 'act': {
      for (const arc of story.arcs) {
        const act = arc.acts.find((a) => a.id === focus.id);
        if (act) return `act ${act.actNumber}${act.title ? `, ${act.title}` : ''}`;
      }
      return 'an act';
    }
    case 'chapter': {
      const part = story.outline.find((p) => p.id === focus.id);
      return part ? `chapter ${part.partNumber}, ${part.title}` : 'a chapter';
    }
    default: return 'the story';
  }
}

const sameFocus = (a: ShapeFocus, b: ShapeFocus) => a.kind === b.kind && ('id' in a ? a.id : '') === ('id' in b ? b.id : '');

function promptsFor(story: ShapeStory, focus: ShapeFocus): string[] {
  const blank = !story.shape.seed && !story.shape.premise && !story.shape.themes.length && !story.arcs.length && !story.outline.length;
  if (blank) return ['I have no idea yet. Give me a few different seeds.', 'Here is a vague idea, help me find the story in it'];
  switch (focus.kind) {
    case 'story': return ['What most needs refining next?', 'What is this story about, underneath?'];
    case 'seed': case 'premise': case 'themes': return [`Give me options for the ${focus.kind}`, `What is weak about the ${focus.kind}?`];
    case 'arc': return ['Give me three ways this arc could turn', 'Where does this arc thin out?'];
    case 'act': return ['Give me options for this act', 'What should happen at its turning point?'];
    case 'chapter': return ['Draft three openings, different in tone', 'Does this chapter serve its act?'];
    case 'outline': return ['What is missing from the outline?', 'Propose an outline from the arcs'];
    default: return [];
  }
}

export default function Shape() {
  const { id: universeId = '', storyId: routeStory } = useParams();
  const navigate = useNavigate();
  const where = useAsync((signal) => editorialApi.getShapeUniverse(universeId, signal), [universeId]);
  const universe = useAsync((signal) => editorialApi.getUniverse(universeId, signal), [universeId]);
  const storyId = routeStory
    ?? (where.data && (where.data.stories.find((s) => s.id === lastStoryIn(universeId))?.id ?? where.data.stories[0]?.id))
    ?? null;
  const loaded = useAsync((signal) => (storyId ? editorialApi.getShapeStory(storyId, signal) : Promise.resolve(null)), [storyId]);
  const [fresh, setFresh] = useState<ShapeStory | null>(null);
  const story = fresh && fresh.id === loaded.data?.id ? fresh : loaded.data;
  const [focus, setFocus] = useState<ShapeFocus>({ kind: 'story' });
  const [turnsFor, setTurnsFor] = useState<{ id: string; turns: Turn[] } | null>(null);
  const turns = story ? (turnsFor?.id === story.id ? turnsFor.turns : readThread(story.id)) : [];
  const setTurns = useCallback((next: Turn[]) => { if (story) setTurnsFor({ id: story.id, turns: next }); }, [story]);
  const [placement, setPlacement] = useState<Placement>(readPlacement);
  const [onlyThin, setOnlyThin] = useState(false);
  const [openArcs, setOpenArcs] = useState<Record<string, boolean>>({});
  const [starting, setStarting] = useState(false);
  const [seedLine, setSeedLine] = useState('');
  const [opening, setOpening] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const clearOpening = useCallback(() => setOpening(null), []);
  const appearance = appearanceNow();

  if (story && storyId === story.id) rememberStory(universeId, story.id);

  const place = (p: Placement) => { setPlacement(p); store(PLACEMENT_KEY, p); };
  const choose = (next: ShapeFocus) => setFocus(next);
  const goStory = (id: string) => { setFocus({ kind: 'story' }); setReading(false); navigate(`${universeSectionPath(universeId, 'shape')}/${encodeURIComponent(id)}`); };

  async function startStory() {
    const line = seedLine.trim();
    const { id } = await editorialApi.createWork(universeId, { title: 'Untitled story', type: 'story' });
    if (line) await editorialApi.shapeTake({ storyId: id, for: 'seed', text: line, label: 'your seed' });
    setStarting(false);
    setSeedLine('');
    setOpening(line
      ? `Here is my seed: "${line}". Help me find the story in it, and give me a few directions it could go.`
      : 'I have no idea yet. Give me a few different seeds for a story in this universe, as options for the seed.');
    where.retry();
    goStory(id);
  }

  const label = story ? focusLabel(story, focus) : '';
  const prompts = useMemo(() => (story ? promptsFor(story, focus) : []), [story, focus]);

  if (where.error) return <div className="editorial-app shape"><ErrorState title="This universe could not be opened" error={where.error} onRetry={where.retry} /></div>;
  if (!where.data) return <div className="editorial-app shape"><LoadingState label="Opening the universe" /></div>;
  const w = where.data;

  const nav = story && placement !== 'hidden' ? (
    <nav className={`shape-nav shape-nav--${placement}`} aria-label="The story">
      <div className="shape-nav__head">
        <span className="shape-nav__title">The story</span>
        <span className="shape-nav__place" role="group" aria-label="Where the navigator sits">
          {(['left', 'right', 'hidden'] as Placement[]).map((p) => (
            <button key={p} type="button" className="editorial-button editorial-button--toggle" aria-pressed={placement === p} onClick={() => place(p)}>{p === 'hidden' ? 'Hide' : p[0].toUpperCase() + p.slice(1)}</button>
          ))}
        </span>
      </div>
      <button type="button" className="editorial-button editorial-button--row shape-node" aria-pressed={focus.kind === 'story'} onClick={() => choose({ kind: 'story' })}><span />The whole story</button>
      {(['seed', 'premise', 'themes'] as const).filter((k) => !onlyThin || !(k === 'themes' ? story.shape.themes.length : story.shape[k])).map((k) => {
        const written = k === 'themes' ? story.shape.themes.length > 0 : Boolean(story.shape[k] || (k === 'premise' && story.description));
        return (
          <button key={k} type="button" className="editorial-button editorial-button--row shape-node" aria-pressed={focus.kind === k} onClick={() => choose({ kind: k })}>
            <span className={`shape-dot${written ? ' shape-dot--written' : ''}`} aria-label={written ? 'written' : 'blank'} />
            {k[0].toUpperCase() + k.slice(1)}
          </button>
        );
      })}
      <div className="shape-nav__group">Arcs</div>
      {story.arcs.length === 0 && <p className="shape-nav__none">No arcs yet</p>}
      {story.arcs.map((arc) => {
        const open = openArcs[arc.id] ?? true;
        const thin = !arc.throughline && !arc.description;
        if (onlyThin && !thin && arc.acts.every((a) => a.summary)) return null;
        return (
          <div key={arc.id}>
            <div className="shape-node--parent">
              <button type="button" className="editorial-button editorial-button--icon shape-node__fold" aria-expanded={open} aria-label={`${open ? 'Fold' : 'Open'} ${arc.title}`} onClick={() => setOpenArcs({ ...openArcs, [arc.id]: !open })}>
                <FontAwesomeIcon icon={open ? faChevronDown : faChevronRight} />
              </button>
              <button type="button" className="editorial-button editorial-button--row shape-node" aria-pressed={sameFocus(focus, { kind: 'arc', id: arc.id })} onClick={() => choose({ kind: 'arc', id: arc.id })}>
                <span className={`shape-dot${thin ? '' : ' shape-dot--written'}`} />{arc.title}
              </button>
            </div>
            {open && arc.acts.length === 0 && <p className="shape-nav__none shape-indent">No acts yet</p>}
            {open && arc.acts.filter((a) => !onlyThin || !a.summary).map((act) => (
              <div key={act.id} className="shape-indent">
                <button type="button" className="editorial-button editorial-button--row shape-node" aria-pressed={sameFocus(focus, { kind: 'act', id: act.id })} onClick={() => choose({ kind: 'act', id: act.id })}>
                  <span className={`shape-dot${act.summary ? ' shape-dot--written' : ''}`} />Act {act.actNumber}{act.title ? `, ${act.title}` : ''}
                </button>
                {!onlyThin && story.outline.filter((p) => p.actId === act.id).map((p) => (
                  <button key={p.id} type="button" className="editorial-button editorial-button--row shape-node shape-node--chapter shape-indent" aria-pressed={sameFocus(focus, { kind: 'chapter', id: p.id })} onClick={() => choose({ kind: 'chapter', id: p.id })}>
                    <span />{p.partNumber}. {p.title}
                  </button>
                ))}
              </div>
            ))}
          </div>
        );
      })}
      <div className="shape-nav__group shape-nav__group--action">
        <button type="button" className="editorial-button editorial-button--row shape-node" aria-pressed={focus.kind === 'outline'} onClick={() => choose({ kind: 'outline' })}><span />Outline</button>
      </div>
      {story.outline.length === 0 && <p className="shape-nav__none">No chapters yet</p>}
      {story.outline.filter((p) => !onlyThin || !p.actId || !p.proseLength).map((p) => (
        <button key={p.id} type="button" className="editorial-button editorial-button--row shape-node shape-node--chapter" aria-pressed={sameFocus(focus, { kind: 'chapter', id: p.id })} onClick={() => choose({ kind: 'chapter', id: p.id })}>
          <span className={`shape-dot${p.proseLength ? ' shape-dot--written' : ''}`} />
          {p.partNumber}. {p.title}{!p.actId && <span className="shape-loose">loose</span>}
        </button>
      ))}
      {story.maps.length > 0 && (
        <>
          <div className="shape-nav__group">The story's maps</div>
          {story.maps.map((m) => <span key={m.id} className="shape-node shape-node--static">{m.title || 'A map'}</span>)}
        </>
      )}
      <div className="shape-nav__group">Tellings</div>
      {story.tellings.map((t) => (
        <Link key={t.id} className="shape-node shape-node--link" to={readerPath(universeId, t.id)}>{formName(t.type)}: {t.title}</Link>
      ))}
      <label className="shape-nav__thin"><input type="checkbox" checked={onlyThin} onChange={(e) => setOnlyThin(e.target.checked)} /> Show only what is thin</label>
    </nav>
  ) : null;

  return (
    <div className="editorial-app shape" style={themeStyle(universe.data?.themeId ?? 'neutral-codex', null, appearance)} data-appearance={appearance}>
      <header className="shape-bar">
        <label className="shape-crumb">
          <span className="shape-visually-hidden">Universe</span>
          <select value={universeId} onChange={(e) => navigate(universeSectionPath(e.target.value, 'shape'))}>
            {w.universes.map((u) => <option key={u.id} value={u.id}>{u.title}</option>)}
          </select>
        </label>
        <span className="shape-crumb__sep" aria-hidden="true">›</span>
        <label className="shape-crumb">
          <span className="shape-visually-hidden">Story</span>
          <select value={starting ? '__new' : (story?.id ?? '')} onChange={(e) => (e.target.value === '__new' ? setStarting(true) : goStory(e.target.value))}>
            {!story && <option value="">No story yet</option>}
            {w.stories.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            <option value="__new">Start a new story…</option>
          </select>
        </label>
        {story && !starting && (
          <>
            <span className="shape-crumb__sep" aria-hidden="true">›</span>
            <span className="shape-crumb shape-crumb--focus">{label}</span>
          </>
        )}
        <span className="shape-bar__end">
          {placement === 'hidden' && story && <button type="button" className="editorial-link" onClick={() => place('right')}>Show the story navigator</button>}
          <Link className="editorial-link" to={universePath(universeId)}>Today's pages</Link>
        </span>
      </header>
      <div className={`shape-body shape-body--${placement}`}>
        <nav className="shape-rail" aria-label="The universe">
          {DIMENSIONS.map((d) => (
            <Link key={d.key} className="shape-rail__item" to={universeSectionPath(universeId, d.section)} title={`${d.label}: ${w.dimensions[d.key]}`}>
              <FontAwesomeIcon icon={d.icon} />
              <span className="shape-rail__count">{w.dimensions[d.key]}</span>
              <span className="shape-visually-hidden">{d.label}</span>
            </Link>
          ))}
          <Link className="shape-rail__item" to={universeSectionPath(universeId, 'encyclopedia')} title="Encyclopedia"><FontAwesomeIcon icon={faBook} /><span className="shape-visually-hidden">Encyclopedia</span></Link>
        </nav>
        {placement === 'left' && nav}
        <main className="shape-main">
          {starting || (!story && loaded.status !== 'loading') ? (
            <section className="shape-start">
              <h1 className="shape-start__title">Start a story</h1>
              <p className="shape-start__lede">A line is enough, however vague. Or leave it empty and ask for a few ideas.</p>
              <textarea rows={3} value={seedLine} onChange={(e) => setSeedLine(e.target.value)} placeholder="A girl maps a coastline that won't stay still." aria-label="Your idea" />
              <div className="shape-start__actions">
                <button type="button" className="editorial-button" onClick={() => void startStory()}>{seedLine.trim() ? 'Start from this' : 'Give me a few ideas'}</button>
                {story && <button type="button" className="editorial-link" onClick={() => setStarting(false)}>Cancel</button>}
              </div>
              {w.ideas.length > 0 && <p className="shape-start__ideas">Arcs not yet in a story: {w.ideas.map((i) => i.title).join(', ')}</p>}
            </section>
          ) : loaded.error ? <ErrorState title="This story could not be opened" error={loaded.error} onRetry={loaded.retry} />
            : !story ? <LoadingState label="Opening the story" /> : (
              <>
                {!reading && <FocusPanel story={story} focus={focus} universeId={universeId} />}
                <ShapeConversation
                  key={story.id}
                  story={story}
                  focus={focus}
                  focusLabel={label}
                  turns={turns}
                  setTurns={setTurns}
                  onStory={setFresh}
                  opening={opening}
                  onOpened={clearOpening}
                  prompts={prompts}
                  onReading={setReading}
                />
              </>
            )}
        </main>
        {placement === 'right' && nav}
      </div>
    </div>
  );
}

/** What is in focus, as it stands: the part of the story the conversation is about. */
function FocusPanel({ story, focus, universeId }: { story: ShapeStory; focus: ShapeFocus; universeId: string }) {
  const [folded, setFolded] = useState(false);
  let title = story.title;
  let body: ReactNode = null;
  if (focus.kind === 'story') {
    body = (
      <dl className="shape-focus__facts">
        <dt>Seed</dt><dd>{story.shape.seed || <em>None yet</em>}</dd>
        <dt>Premise</dt><dd>{story.shape.premise || story.description || <em>None yet</em>}</dd>
        <dt>Themes</dt><dd>{story.shape.themes.length ? story.shape.themes.join(' · ') : <em>None yet</em>}</dd>
        <dt>Shape</dt><dd>{story.arcs.length} arc{story.arcs.length === 1 ? '' : 's'}, {story.outline.length} chapter{story.outline.length === 1 ? '' : 's'}{story.outline.some((p) => !p.actId) ? `, ${story.outline.filter((p) => !p.actId).length} not placed in an act` : ''}</dd>
      </dl>
    );
  } else if (focus.kind === 'seed' || focus.kind === 'premise') {
    title = focus.kind === 'seed' ? 'Seed' : 'Premise';
    const text = story.shape[focus.kind] || (focus.kind === 'premise' ? story.description : '');
    body = text ? <p className="shape-focus__prose">{text}</p> : <p className="shape-focus__none">Nothing yet. Ask for options, or say it in your own words.</p>;
  } else if (focus.kind === 'themes') {
    title = 'Themes';
    body = story.shape.themes.length ? <ul className="shape-focus__list">{story.shape.themes.map((t) => <li key={t}>{t}</li>)}</ul> : <p className="shape-focus__none">No themes yet. Ask what the story is about underneath.</p>;
  } else if (focus.kind === 'arc') {
    const arc = story.arcs.find((a) => a.id === focus.id);
    title = arc?.title ?? 'Arc';
    body = arc ? (
      <>
        <p className="shape-focus__prose">{arc.throughline || arc.description || <em>No throughline yet.</em>}</p>
        <ol className="shape-focus__list">{arc.acts.map((a) => <li key={a.id}><strong>Act {a.actNumber}{a.title ? `, ${a.title}` : ''}.</strong> {a.summary || <em>No summary yet.</em>}</li>)}</ol>
      </>
    ) : null;
  } else if (focus.kind === 'act') {
    const arc = story.arcs.find((a) => a.acts.some((x) => x.id === focus.id));
    const act = arc?.acts.find((x) => x.id === focus.id);
    title = act ? `Act ${act.actNumber}${act.title ? `, ${act.title}` : ''}` : 'Act';
    const chapters = story.outline.filter((p) => p.actId === focus.id);
    body = act ? (
      <>
        <p className="shape-focus__prose">{act.summary || <em>No summary yet.</em>}</p>
        {act.beats.length > 0 && <ul className="shape-focus__list">{act.beats.map((b, i) => <li key={i}>{b}</li>)}</ul>}
        <p className="shape-focus__meta">Told in: {chapters.length ? chapters.map((p) => `${p.partNumber}. ${p.title}`).join(' · ') : 'no chapters yet'}</p>
      </>
    ) : null;
  } else if (focus.kind === 'chapter') {
    const part = story.outline.find((p) => p.id === focus.id);
    title = part ? `${part.partNumber}. ${part.title}` : 'Chapter';
    body = part ? (
      <>
        <p className="shape-focus__meta">{part.actLabel ? `In ${part.actLabel}` : 'Not placed in an act'} · {part.proseLength ? `${part.proseLength.toLocaleString()} characters of prose` : 'no prose yet'} · <Link className="editorial-link" to={readerPath(universeId, part.id)}>Read it</Link></p>
        <p className="shape-focus__prose">{part.description || <em>Nothing says what happens yet.</em>}</p>
        {part.opening && <p className="shape-focus__opening">{part.opening}{part.proseLength > part.opening.length ? '…' : ''}</p>}
      </>
    ) : null;
  } else if (focus.kind === 'outline') {
    title = 'Outline';
    body = story.outline.length ? (
      <ol className="shape-focus__list">{story.outline.map((p) => <li key={p.id}>{p.title} <span className="shape-focus__meta">{p.actLabel ?? 'loose'}</span></li>)}</ol>
    ) : <p className="shape-focus__none">No chapters yet. Ask for an outline from the arcs.</p>;
  }
  return (
    <section className={`shape-focus${folded ? ' shape-focus--folded' : ''}`} aria-label={`In focus: ${title}`}>
      <header className="shape-focus__head">
        <h1 className="shape-focus__title">{title}</h1>
        <button type="button" className="editorial-link" aria-expanded={!folded} onClick={() => setFolded(!folded)}>{folded ? 'Show' : 'Fold'}</button>
      </header>
      {!folded && <div className="shape-focus__body">{body}</div>}
    </section>
  );
}
