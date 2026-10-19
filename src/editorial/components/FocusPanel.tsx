import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { editorialApi, type ViewAnswer, type ViewItem, type ViewRef } from '../api';
import type { PickedChapter } from './StoryMovement';
import { mediaUrl } from '../mediaUrl';
import { viewPath } from '../paths';
import type { ViewTurn } from '../viewThread';
import { KIND_WORD } from '../viewWords';
import InView from './InView';

/**
 * The focus beside the conversation (docs/story-shaping-intent.md, "The focus
 * beside the conversation"): whatever is in view, in a panel to the right, with
 * two views of it and a switch between them. "The record" is its record as it
 * reads. "For your question" is arranged around the latest answer about it:
 * the records the answer drew on come first, each opening in place, then its
 * other ties, what of its record the answer quoted, the others who share its
 * name, and the rest of the record a tap away.
 *
 * Choosing something new opens its record. A new answer about it moves the
 * panel to the arranged view, unless the author chose the record, in which case
 * it stays and the switch marks that there is something new. Nothing moves
 * while the author reads.
 */

interface Props {
  universeId: string;
  universeTitle: string;
  item: ViewItem | null;
  thread: ViewTurn[];
  /** A chapter chosen on a story's movement: shown here instead, until the author goes back to the story. */
  picked?: PickedChapter | null;
  onUnpick?: () => void;
}

type Mode = 'question' | 'record';
type Answer = Extract<ViewTurn, { role: 'agent' }>;

/** The latest answer about the thing in view, where it is, and the question it answered. */
function latestAbout(thread: ViewTurn[], kind: string, id: string): { at: number; answer: Answer; question: string } | null {
  for (let i = thread.length - 1; i >= 0; i -= 1) {
    const t = thread[i];
    if (t.role === 'agent' && t.about?.kind === kind && t.about.id === id) {
      const asked = thread.slice(0, i).reverse().find((x) => x.role === 'author');
      return { at: i, answer: t, question: asked?.role === 'author' ? asked.text : '' };
    }
  }
  return null;
}

/** A character's first name, as prose calls them (and as others may share it). */
const firstName = (name: string) => name.replace(/^(Lord|Lady|Sir|Captain|Commander)\s+/i, '').split(/\s+/)[0];
const clip = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
const firstSentence = (text: string) => clip((text.replace(/\s+/g, ' ').trim().match(/^.+?[.!?](?=\s|$)/)?.[0] ?? text).trim(), 220);

/** The phrases an answer quotes, long enough to find again in the record. */
const quotesIn = (answer: ViewAnswer) => [...`${answer.written} ${answer.new}`.matchAll(/[“"]([^”"]{12,})[”"]/g)].map((m) => m[1].trim());

/** A passage with the phrases it was quoted for marked. */
function marked(text: string, phrases: string[]): ReactNode {
  const lower = text.toLowerCase();
  const spans = phrases.flatMap((p) => {
    const at = lower.indexOf(p.toLowerCase());
    return at >= 0 ? [[at, at + p.length] as const] : [];
  }).sort((a, b) => a[0] - b[0]);
  const out: ReactNode[] = [];
  let from = 0;
  for (const [a, b] of spans) {
    if (a < from) continue;
    out.push(text.slice(from, a), <mark key={a} className="uv-quote">{text.slice(a, b)}</mark>);
    from = b;
  }
  out.push(text.slice(from));
  return out;
}

export default function FocusPanel({ universeId, universeTitle, item, thread, picked = null, onUnpick }: Props) {
  const key = item ? `${item.kind}:${item.id}` : 'universe';
  const latest = item ? latestAbout(thread, item.kind, item.id) : null;
  const at = latest?.at ?? -1;
  // What the panel shows follows the author: new things open as their record; a new
  // answer arranges it, unless the author is holding the record. Kept as state, and
  // moved on here when the thing in view or its latest answer changes.
  const [track, setTrack] = useState({ key, at, mode: 'record' as Mode, held: false, fresh: false });
  let view = track;
  if (track.key !== key) {
    view = { key, at, mode: 'record', held: false, fresh: false };
    setTrack(view);
  } else if (track.at !== at) {
    view = track.held ? { ...track, at, fresh: at >= 0 } : { ...track, at, mode: at >= 0 ? 'question' : 'record' };
    setTrack(view);
  }
  const choose = (mode: Mode) => setTrack((t) => ({ ...t, mode, held: mode === 'record', fresh: mode === 'question' ? false : t.fresh }));

  if (picked) return <PickedPanel universeId={universeId} picked={picked} onUnpick={onUnpick} />;

  if (!item) {
    return (
      <aside className="uv-focus" aria-label={universeTitle}>
        <header className="uv-focus__head">
          <div className="uv-focus__who"><span className="uv-kind">Universe</span><h1 className="uv-focus__title">{universeTitle}</h1></div>
        </header>
        <p className="uv-focus__hint">Choose anything on the left to put it here, or ask about the universe in the conversation.</p>
      </aside>
    );
  }

  const arranged = view.mode === 'question' && latest;
  const picture = item.pictures?.[0];
  return (
    <aside className="uv-focus" aria-label={`In view: ${item.name}`}>
      <header className="uv-focus__head">
        {arranged && picture ? <img className="uv-focus__thumb" src={mediaUrl(picture.url)} alt="" /> : null}
        <div className="uv-focus__who">
          <span className="uv-kind">
            {KIND_WORD[item.kind] ?? item.kind}
            {item.detail && item.detail.toLowerCase() !== (KIND_WORD[item.kind] ?? item.kind).toLowerCase() ? ` · ${item.detail.replace(/_/g, ' ')}` : ''}
          </span>
          <h1 className="uv-focus__title">{item.name}</h1>
        </div>
      </header>
      {latest ? (
        <div className="uv-focus__switch" role="group" aria-label="How this panel shows it">
          <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={view.mode === 'question'} onClick={() => choose('question')}>
            For your question
            {view.fresh && view.mode === 'record' ? <><span className="uv-focus__fresh" aria-hidden="true" /><span className="uv-hidden">, a new answer</span></> : null}
          </button>
          <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={view.mode === 'record'} onClick={() => choose('record')}>The record</button>
        </div>
      ) : (
        <p className="uv-focus__hint">Ask about it, and this panel also arranges itself around your question.</p>
      )}
      <div className="uv-focus__body">
        {arranged
          ? <Arranged key={latest.at} universeId={universeId} item={item} answer={latest.answer} question={latest.question} onRecord={() => choose('record')} />
          : <InView item={item} universeId={universeId} />}
      </div>
    </aside>
  );
}

/** A chapter chosen on the movement: what turns in it, who is in it, its open questions, what happens. */
function PickedPanel({ universeId, picked, onUnpick }: { universeId: string; picked: PickedChapter; onUnpick?: () => void }) {
  const [chapter, setChapter] = useState<ViewItem | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    editorialApi.getViewItem(universeId, 'chapter', picked.chapter.id, stop.signal).then(setChapter, () => {});
    return () => stop.abort();
  }, [universeId, picked.chapter.id]);
  const title = picked.chapter.title.replace(/^Chapter \d+:\s*/i, '');
  return (
    <aside className="uv-focus" aria-label={`Chapter ${picked.chapter.number}: ${title}`}>
      <header className="uv-focus__head">
        <div className="uv-focus__who">
          <span className="uv-kind">Chapter {picked.chapter.number} · {picked.storyTitle}</span>
          <h1 className="uv-focus__title">{title}</h1>
        </div>
      </header>
      <div className="uv-focus__body">
        <div className="uv-arranged">
          {picked.turns.length > 0 && (
            <section className="uv-section">
              <h2 className="uv-section__label">What turns</h2>
              {picked.turns.map((t) => (
                <p key={`${t.thread}:${t.label}`} className="uv-arranged__field"><span className="uv-arranged__name">{t.label}</span> <span className="uv-arranged__label">({t.thread})</span> {t.note}</p>
              ))}
            </section>
          )}
          {picked.threads.length > 0 && (
            <section className="uv-section">
              <h2 className="uv-section__label">Who is in it</h2>
              <p className="uv-arranged__field">{picked.threads.join(', ')}</p>
            </section>
          )}
          {picked.flags.length > 0 && (
            <section className="uv-section">
              <h2 className="uv-section__label">Open questions</h2>
              {picked.flags.map((f) => <p key={f} className="uv-arranged__field"><span className="uv-arranged__flag">continuity</span> {f}</p>)}
            </section>
          )}
          {chapter?.summary && (
            <section className="uv-section">
              <h2 className="uv-section__label">What happens</h2>
              <p className="uv-arranged__field">{chapter.summary}</p>
            </section>
          )}
          <span className="uv-arranged__acts">
            <Link className="editorial-link" to={viewPath(universeId, 'chapter', picked.chapter.id)}>Read the chapter</Link>
            {onUnpick && <button type="button" className="editorial-link" onClick={onUnpick}>Back to the story</button>}
          </span>
        </div>
      </div>
    </aside>
  );
}

interface ArrangedProps {
  universeId: string;
  item: ViewItem;
  answer: Answer;
  question: string;
  onRecord: () => void;
}

/** The panel arranged around one answer. */
function Arranged({ universeId, item, answer, question, onRecord }: ArrangedProps) {
  const others = answer.sources.filter((s) => !(s.kind === item.kind && s.id === item.id));
  const [loaded, setLoaded] = useState<Record<string, ViewItem | null>>({});
  const tieOf = new Map((item.ties ?? []).map((t) => [`${t.other.kind}:${t.other.id}`, t]));
  // A person the answer drew on with no tie to this one is the first worth opening.
  const untied = (s: ViewRef) => item.kind === 'character' && s.kind === 'character' && !tieOf.has(`${s.kind}:${s.id}`);
  const [open, setOpen] = useState<Set<string>>(() => new Set(others.filter(untied).slice(0, 1).map((s) => `${s.kind}:${s.id}`)));
  const [whole, setWhole] = useState<Set<string>>(() => new Set());

  // What the answer drew on, read once each, to say what it is and open it in place.
  useEffect(() => {
    const stop = new AbortController();
    for (const s of answer.sources) {
      if (s.kind === item.kind && s.id === item.id) continue;
      const k = `${s.kind}:${s.id}`;
      editorialApi.getViewItem(universeId, s.kind, s.id, stop.signal)
        .then((v) => setLoaded((m) => ({ ...m, [k]: v })), () => { if (!stop.signal.aborted) setLoaded((m) => ({ ...m, [k]: null })); });
    }
    return () => stop.abort();
  }, [universeId, answer.sources, item.kind, item.id]);

  const quoted = quotesIn(answer);
  const quotedFields = (item.written ?? []).filter((f) => quoted.some((q) => f.value.toLowerCase().includes(q.toLowerCase())));
  const restTies = (item.ties ?? []).filter((t) => !others.some((s) => s.kind === t.other.kind && s.id === t.other.id));
  const rest = (item.written ?? []).filter((f) => !quotedFields.includes(f));
  const flipIn = (set: Set<string>, k: string) => { const n = new Set(set); if (n.has(k)) n.delete(k); else n.add(k); return n; };
  const flip = (k: string) => setOpen((o) => flipIn(o, k));
  const relation = (s: ViewRef) => tieOf.get(`${s.kind}:${s.id}`)?.type.replace(/_/g, ' ') ?? null;

  return (
    <div className="uv-arranged">
      {question && <p className="uv-arranged__why">For “{clip(question, 110)}”</p>}

      {others.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">What the answer drew on</h2>
          <ul className="uv-arranged__list">
            {others.map((s) => {
              const k = `${s.kind}:${s.id}`;
              const v = loaded[k];
              // Opened in place: its first two parts (its role is already beside its name), all on request.
              const parts = (v?.written ?? []).filter((f) => f.label !== 'Role' && f.label !== 'Kind');
              const lead = parts.find((f) => f.label !== 'When')?.value ?? '';
              return (
                <li key={k} className="uv-arranged__row">
                  <span className="uv-arranged__name">{s.name}</span>
                  <span className="uv-arranged__rel">{relation(s) ?? (v?.detail || KIND_WORD[s.kind]?.toLowerCase() || '')}</span>
                  {untied(s) && <span className="uv-arranged__flag">no tie recorded</span>}
                  {v && lead && !open.has(k) && <p className="uv-arranged__summary">{firstSentence(lead)}</p>}
                  {open.has(k) && v && (
                    <div className="uv-arranged__open">
                      {(whole.has(k) ? parts : parts.slice(0, 2)).map((f) => (
                        <p key={f.label} className="uv-arranged__field"><span className="uv-arranged__label">{f.label}.</span> {f.value}</p>
                      ))}
                      {v.mentionedIn?.length ? <p className="uv-arranged__field"><span className="uv-arranged__label">Appears in</span> {v.mentionedIn.map((m) => m.title).join(', ')}</p> : null}
                      {parts.length > 2 && (
                        <button type="button" className="editorial-link" onClick={() => setWhole((w) => flipIn(w, k))}>
                          {whole.has(k) ? 'Show less' : `Show all of it (${parts.length} parts)`}
                        </button>
                      )}
                    </div>
                  )}
                  <span className="uv-arranged__acts">
                    {v && <button type="button" className="editorial-link" aria-expanded={open.has(k)} onClick={() => flip(k)}>{open.has(k) ? 'Close' : 'Open here'}</button>}
                    <Link className="editorial-link" to={viewPath(universeId, s.kind, s.id)}>Put in view</Link>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {restTies.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">Ties</h2>
          <ul className="uv-arranged__list">
            {restTies.map((t, n) => (
              <li key={`${t.other.kind}:${t.other.id}:${n}`} className="uv-arranged__row">
                <Link className="uv-arranged__name uv-arranged__name--link" to={viewPath(universeId, t.other.kind, t.other.id)}>{t.other.name}</Link>
                <span className="uv-arranged__rel">{t.type.replace(/_/g, ' ')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {quotedFields.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">What the record says that the answer quoted</h2>
          {quotedFields.map((f) => (
            <p key={f.label} className="uv-arranged__field"><span className="uv-arranged__label">{f.label}.</span> {marked(f.value, quoted)}</p>
          ))}
        </section>
      )}

      {item.namesakes && item.namesakes.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">Others called {firstName(item.name)}</h2>
          <ul className="uv-arranged__list">
            {item.namesakes.map((n) => (
              <li key={n.id} className="uv-arranged__row">
                <Link className="uv-arranged__name uv-arranged__name--link" to={viewPath(universeId, n.kind, n.id)}>{n.name}</Link>
                {n.detail && <span className="uv-arranged__rel">{n.detail}</span>}
                {n.summary && <p className="uv-arranged__summary">{n.summary}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {rest.length > 0 && (
        <section className="uv-section">
          <h2 className="uv-section__label">The rest of the record</h2>
          <div className="uv-chips">
            {rest.map((f) => <button key={f.label} type="button" className="editorial-button editorial-button--secondary" onClick={onRecord}>{f.label}</button>)}
          </div>
        </section>
      )}
    </div>
  );
}
