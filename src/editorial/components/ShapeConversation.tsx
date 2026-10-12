import { useEffect, useRef, useState } from 'react';
import {
  editorialApi, type ShapeFocus, type ShapeOption, type ShapeOptionKind, type ShapeOptionSet, type ShapeStory,
} from '../api';
import { keepThread, type Turn } from '../shapeThread';

/**
 * The conversation at the middle of Shape (docs/story-shaping-intent.md): the
 * author talks the story over with their agent, about whatever is in focus,
 * and the agent answers in words and, when a choice is the next step, with a
 * set of options. A set arrives compact; long or many options open in a
 * reading view that takes the main area, with the conversation kept as one
 * line beneath it. Taking an option saves it where it belongs, undoably.
 */

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
const letter = (n: number) => String.fromCharCode(65 + n);
const SHORT = 360;

const TAKE_AS: Record<ShapeOptionKind, string> = {
  seed: 'the seed',
  premise: 'the premise',
  themes: 'the themes',
  arc: 'the arc\'s throughline',
  act: 'the act\'s summary',
  'chapter-summary': 'what happens in the chapter',
  'chapter-prose': 'the chapter\'s prose',
  none: '',
};

/** What an option set applies to: what it names, else what is in focus. */
function targetFor(set: ShapeOptionSet, focus: ShapeFocus): string | null {
  if (set.targetId) return set.targetId;
  if (set.for === 'arc' && focus.kind === 'arc') return focus.id;
  if (set.for === 'act' && focus.kind === 'act') return focus.id;
  if ((set.for === 'chapter-summary' || set.for === 'chapter-prose') && focus.kind === 'chapter') return focus.id;
  return null;
}

interface Props {
  story: ShapeStory;
  focus: ShapeFocus;
  focusLabel: string;
  turns: Turn[];
  setTurns: (turns: Turn[]) => void;
  onStory: (story: ShapeStory) => void;
  /** A first message to send as soon as the conversation opens (a new story's seed). */
  opening?: string | null;
  onOpened?: () => void;
  prompts: string[];
  /** Told when a set opens to read and closes, so what is in focus can step aside. */
  onReading?: (reading: boolean) => void;
}

export default function ShapeConversation({ story, focus, focusLabel, turns, setTurns, onStory, opening, onOpened, prompts, onReading }: Props) {
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReadingState] = useState<{ turn: number; shown: number[]; kept: string[] } | null>(null);
  const setReading = (next: { turn: number; shown: number[]; kept: string[] } | null) => {
    if (Boolean(next) !== Boolean(reading)) onReading?.(Boolean(next));
    setReadingState(next);
  };
  const [confirming, setConfirming] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const latest = useRef(turns);
  latest.current = turns;

  const update = (next: Turn[]) => { setTurns(next); keepThread(story.id, next); };

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [turns.length, thinking]);

  async function send(message: string) {
    const text = message.trim();
    if (!text || thinking) return;
    const about = focus;
    const asked: Turn[] = [...latest.current, { role: 'author', text, about: focusLabel }];
    update(asked);
    setDraft('');
    setError(null);
    setThinking(true);
    try {
      const thread = asked.filter((t): t is Extract<Turn, { role: 'author' | 'agent' }> => t.role !== 'note').slice(0, -1).map((t) => ({
        role: t.role,
        text: t.role === 'agent' && t.options ? `${t.text}\n[Offered: ${t.options.title}: ${t.options.items.map((i) => i.label).join('; ')}]` : t.text,
      }));
      const answer = await editorialApi.shapeConverse({ storyId: story.id, focus, thread, message: text });
      update([...latest.current, { role: 'agent', text: answer.reply, options: answer.options, focus: about }]);
    } catch (e) {
      // Nothing answered, so the question goes back where it was written
      // rather than staying in the thread with no reply under it.
      update(latest.current.slice(0, -1));
      setDraft(text);
      setError(e instanceof Error ? e.message : 'The agent could not be reached.');
    } finally {
      setThinking(false);
    }
  }

  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (!opening) return;
    onOpened?.();
    void sendRef.current(opening);
  }, [opening, onOpened]);

  async function take(set: ShapeOptionSet, item: ShapeOption, index: number, turnIndex: number) {
    const key = `${turnIndex}:${index}`;
    // What the set was asked about, then what is in focus now.
    const asked = turns[turnIndex];
    const targetId = targetFor(set, asked?.role === 'agent' && asked.focus ? asked.focus : focus) ?? targetFor(set, focus);
    if (['arc', 'act', 'chapter-summary', 'chapter-prose'].includes(set.for) && !targetId) {
      setError(`Choose the ${set.for.startsWith('chapter') ? 'chapter' : set.for} it is for in the story navigator, then take it.`);
      return;
    }
    const replacing = set.for === 'chapter-prose' ? story.outline.find((p) => p.id === targetId)?.proseLength ?? 0 : 0;
    if (replacing > 0 && confirming !== key) { setConfirming(key); return; }
    setConfirming(null);
    setError(null);
    try {
      const label = `${set.title}: ${item.label}`;
      const { story: fresh } = await editorialApi.shapeTake({ storyId: story.id, for: set.for, targetId, text: item.text, label });
      onStory(fresh);
      update([...latest.current, { role: 'note', text: `Took ${letter(index)}, "${item.label}", as ${TAKE_AS[set.for]}.`, undo: true }]);
      setReading(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  }

  async function undo() {
    try {
      const { story: fresh, undid } = await editorialApi.shapeUndo(story.id);
      onStory(fresh);
      update([...latest.current.map((t) => (t.role === 'note' ? { ...t, undo: false } : t)), { role: 'note', text: `Put back what "${undid}" replaced.` }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'There is nothing to undo.');
    }
  }

  const composer = (compact: boolean) => (
    <form
      className={`shape-composer${compact ? ' shape-composer--line' : ''}`}
      onSubmit={(e) => { e.preventDefault(); void send(draft); }}
    >
      <textarea
        aria-label={`Talk about ${focusLabel}`}
        rows={compact ? 1 : 2}
        value={draft}
        placeholder={compact ? 'Say what to change, or ask about these' : `Ask, ideate, or change the subject (about ${focusLabel})`}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(draft); } }}
      />
      <button type="submit" className="editorial-button" disabled={thinking || !draft.trim()}>Send</button>
    </form>
  );

  if (reading) {
    const turn = turns[reading.turn];
    const set = turn?.role === 'agent' ? turn.options : null;
    if (set) {
      const keep = () => {
        const chosen = window.getSelection()?.toString().trim();
        if (chosen) setReading({ ...reading, kept: [...reading.kept, chosen] });
      };
      const toggle = (n: number) => {
        const shown = reading.shown.includes(n) ? reading.shown.filter((x) => x !== n) : [...reading.shown, n].slice(-2);
        setReading({ ...reading, shown: shown.length ? shown : [n] });
      };
      return (
        <section className="shape-reading" aria-label={set.title}>
          <header className="shape-reading__bar">
            <button type="button" className="editorial-link" onClick={() => setReading(null)}>Back to the conversation</button>
            <h2 className="shape-reading__title">{set.title}</h2>
            <div className="shape-reading__tabs" role="group" aria-label="Options shown">
              {set.items.map((item, n) => (
                <button key={item.label} type="button" aria-pressed={reading.shown.includes(n)} className="editorial-button editorial-button--toggle" onClick={() => toggle(n)}>
                  {letter(n)} · {item.label}
                </button>
              ))}
            </div>
            <span className="shape-reading__hint">{reading.shown.length > 1 ? 'Comparing two' : 'Choose two to compare'}</span>
          </header>
          <div className={`shape-reading__columns shape-reading__columns--${reading.shown.length}`}>
            {reading.shown.map((n) => {
              const item = set.items[n];
              const key = `${reading.turn}:${n}`;
              return (
                <article key={n} className="shape-reading__option" onMouseUp={keep}>
                  <p className="shape-reading__gist">{letter(n)} · {item.gist || item.label} · {words(item.text)} words</p>
                  {item.text.split(/\n{2,}/).map((para, i) => <p key={i} className="shape-reading__text">{para}</p>)}
                  {set.for !== 'none' && (
                    <button type="button" className="editorial-button editorial-button--secondary" onClick={() => void take(set, item, n, reading.turn)}>
                      {confirming === key ? `Replace the chapter's prose with ${letter(n)}? It can be undone` : `Take ${letter(n)} as ${TAKE_AS[set.for]}`}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
          <footer className="shape-reading__kept">
            {reading.kept.length ? (
              <>
                <span>Keeping {reading.kept.length} passage{reading.kept.length === 1 ? '' : 's'}</span>
                {reading.shown.map((n) => (
                  <button key={n} type="button" className="editorial-button editorial-button--secondary" disabled={thinking} onClick={() => {
                    const into = set.items[n];
                    setReading(null);
                    void send(`Rewrite option ${letter(n)}, "${into.label}", working these passages in:\n${reading.kept.map((k) => `"${k}"`).join('\n')}`);
                  }}>Work them into {letter(n)}</button>
                ))}
                <button type="button" className="editorial-link" onClick={() => setReading({ ...reading, kept: [] })}>Clear</button>
              </>
            ) : <span className="shape-reading__hint">Select a passage in any option to keep it.</span>}
          </footer>
          {error && <p className="shape-error" role="alert">{error}</p>}
          {composer(true)}
        </section>
      );
    }
  }

  return (
    <section className="shape-conversation" aria-label="Conversation">
      <div className="shape-thread" aria-live="polite">
        {turns.length === 0 && (
          <div className="shape-empty">
            <p>Talk about {focusLabel}: what it is, what it could be, what it needs next.</p>
          </div>
        )}
        {turns.map((turn, ti) => {
          if (turn.role === 'author') {
            return <div key={ti} className="shape-turn shape-turn--author"><p>{turn.text}</p>{turn.about && <span className="shape-turn__about">About {turn.about}</span>}</div>;
          }
          if (turn.role === 'note') {
            return (
              <div key={ti} className="shape-turn shape-turn--note">
                <span>{turn.text}</span>
                {turn.undo && story.canUndo && <button type="button" className="editorial-link" onClick={() => void undo()}>Undo</button>}
              </div>
            );
          }
          const set = turn.options;
          const long = set ? set.items.some((i) => i.text.length > SHORT) : false;
          return (
            <div key={ti} className="shape-turn shape-turn--agent">
              {turn.text.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)}
              {set && (
                <div className="shape-set">
                  <div className="shape-set__head">
                    <span className="shape-set__title">{set.title}</span>
                    {set.for !== 'none' && <span className="shape-set__for">for {TAKE_AS[set.for]}</span>}
                  </div>
                  <ol className="shape-set__items">
                    {set.items.map((item, n) => {
                      const key = `${ti}:${n}`;
                      return (
                        <li key={n} className="shape-set__item">
                          <span className="shape-set__letter">{letter(n)}</span>
                          <div className="shape-set__body">
                            <span className="shape-set__label">{item.label}</span>
                            {item.gist && <span className="shape-set__gist">{item.gist}</span>}
                            <span className={long ? 'shape-set__line' : 'shape-set__text'}>{long ? item.text.split('\n')[0] : item.text}</span>
                            {long && <span className="shape-set__gist">{words(item.text)} words</span>}
                          </div>
                          {set.for !== 'none' && (
                            <button type="button" className="editorial-button editorial-button--secondary" onClick={() => void take(set, item, n, ti)}>
                              {confirming === key ? 'Replace? Undoable' : 'Take'}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                  <div className="shape-set__actions">
                    {long && <button type="button" className="editorial-button editorial-button--secondary" onClick={() => setReading({ turn: ti, shown: [0], kept: [] })}>Read them</button>}
                    <button type="button" className="editorial-link" disabled={thinking} onClick={() => void send(`Three more options like "${set.title}", different from these.`)}>Three more</button>
                    {set.items.length > 1 && (
                      <button type="button" className="editorial-link" disabled={thinking} onClick={() => void send(`Merge ${set.items[0].label} and ${set.items[1].label} into one option.`)}>Merge A and B</button>
                    )}
                    <button type="button" className="editorial-link" disabled={thinking} onClick={() => void send(`Push "${set.items[0].label}" further.`)}>Push A further</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {thinking && <div className="shape-turn shape-turn--agent shape-turn--thinking"><p>Thinking about {focusLabel}…</p></div>}
        <div ref={end} />
      </div>
      {error && <p className="shape-error" role="alert">{error}</p>}
      <div className="shape-prompts">
        {prompts.map((p) => <button key={p} type="button" className="editorial-button editorial-button--ghost" disabled={thinking} onClick={() => void send(p)}>{p}</button>)}
      </div>
      {composer(false)}
    </section>
  );
}
