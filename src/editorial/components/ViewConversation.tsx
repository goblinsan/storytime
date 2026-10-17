import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { editorialApi, type ViewRef } from '../api';
import { viewPath } from '../paths';
import { keepViewThread, readViewThread, threadForAgent, type ViewTurn } from '../viewThread';

/**
 * The one conversation of the universe's new view (docs/story-shaping-plan.md):
 * it follows whatever is in view. The author asks in plain words; the answer
 * keeps what the records say, with where it was found, apart from what is new.
 * Each exchange notes what it was about, and the whole conversation stays.
 */

interface Props {
  universeId: string;
  /** What is in view now, or null for the universe as a whole. */
  about: ViewRef | null;
}

const aboutKey = (a: ViewRef | null) => (a ? `${a.kind}:${a.id}` : 'universe');

export default function ViewConversation({ universeId, about }: Props) {
  const [turns, setTurnsState] = useState<ViewTurn[]>(() => readViewThread(universeId));
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(turns);
  const newest = useRef<HTMLDivElement>(null);
  const setTurns = (next: ViewTurn[]) => { latest.current = next; setTurnsState(next); keepViewThread(universeId, next); };

  // A new answer is read from its first line, not its last.
  useEffect(() => { newest.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, [turns.length]);

  async function send(text: string) {
    const message = text.trim();
    if (!message || thinking) return;
    const asked: ViewTurn[] = [...latest.current, { role: 'author', text: message, about }];
    setTurns(asked);
    setDraft('');
    setError(null);
    setThinking(about?.name ?? 'the universe');
    try {
      const answer = await editorialApi.viewConverse(universeId, {
        inView: about ? { kind: about.kind, id: about.id } : null,
        thread: threadForAgent(asked.slice(0, -1)),
        message,
      });
      setTurns([...latest.current, { role: 'agent', about, ...answer }]);
    } catch (e) {
      // Nothing answered, so the question goes back where it was written.
      setTurns(latest.current.slice(0, -1));
      setDraft(message);
      setError(e instanceof Error ? e.message : 'The agent could not be reached.');
    } finally {
      setThinking(null);
    }
  }

  return (
    <section className="uv-conversation" aria-label="Conversation">
      <div className="uv-thread" aria-live="polite">
        {turns.length === 0 && (
          <p className="uv-muted uv-thread__empty">Ask about {about ? about.name : 'anything in this universe'} in your own words.</p>
        )}
        {turns.map((t, i) => {
          const changed = i === 0 || aboutKey(turns[i - 1].about) !== aboutKey(t.about);
          return (
            <div key={i} ref={i === turns.length - 1 ? newest : undefined} className="uv-turn-wrap">
              {changed && t.role === 'author' && (
                <div className="uv-about">About {t.about
                  ? <Link className="editorial-link" to={viewPath(universeId, t.about.kind, t.about.id)}>{t.about.name}</Link>
                  : 'the universe'}</div>
              )}
              {t.role === 'author' ? (
                <p className="uv-turn uv-turn--author">{t.text}</p>
              ) : (
                <div className="uv-turn uv-turn--agent">
                  {t.written && (
                    <div className="uv-answer">
                      <span className="uv-answer__label">What's written</span>
                      <p className="uv-answer__prose">{t.written}</p>
                      {t.sources.length > 0 && (
                        <div className="uv-chips">{t.sources.map((s) => (
                          <Link key={`${s.kind}:${s.id}`} className="uv-chip" to={viewPath(universeId, s.kind, s.id)}>{s.name}</Link>
                        ))}</div>
                      )}
                    </div>
                  )}
                  {t.new && (
                    <div className="uv-answer uv-answer--new">
                      <span className="uv-answer__label">New <span className="uv-badge">a suggestion, not canon</span></span>
                      <p className="uv-answer__prose">{t.new}</p>
                    </div>
                  )}
                  {t.options.length > 0 && (
                    <ol className="uv-options">{t.options.map((o, n) => (
                      <li key={n} className="uv-option"><span className="uv-option__letter">{String.fromCharCode(65 + n)}</span>
                        <span><span className="uv-option__label">{o.label}</span> {o.text}</span></li>
                    ))}</ol>
                  )}
                  {t.ask && <p className="uv-answer__ask">{t.ask}</p>}
                </div>
              )}
            </div>
          );
        })}
        {thinking && <p className="uv-turn uv-turn--agent uv-muted">Looking at {thinking}…</p>}
      </div>
      {error && <p className="uv-error" role="alert">{error}</p>}
      <form className="uv-composer" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
        <textarea
          rows={2}
          value={draft}
          aria-label={`Ask about ${about ? about.name : 'the universe'}`}
          placeholder={`Ask about ${about ? about.name : 'anything in this universe'}`}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(draft); } }}
        />
        <button type="submit" className="editorial-button" disabled={Boolean(thinking) || !draft.trim()}>Send</button>
      </form>
    </section>
  );
}
