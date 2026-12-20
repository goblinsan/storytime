import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck } from '@fortawesome/free-solid-svg-icons';
import { KeepRefused, changeKey, editorialApi, isTieChange, type ViewChange, type ViewRef } from '../api';
import { viewPath } from '../paths';
import { authorWords, keepViewThread, readViewThread, threadForAgent, withoutIds, type ViewTurn } from '../viewThread';
import ViewChanges from './ViewChanges';

/**
 * The conversation of the universe's new view (docs/story-shaping-plan.md):
 * each thing in view has its own, and the others are named as links. The
 * author asks in plain words; the answer keeps what the records say, with where
 * it was found, apart from what is new. Arriving at something, its newest
 * exchange is in view.
 *
 * While an answer is on its way it says what is happening and for how long,
 * from what the server reports, and when it is taking long or has gone quiet;
 * Stop ends the wait (and the agent with it) and puts the question back in the
 * box. A question that got no answer stays where it was asked, with Ask again.
 * After an answer, the agent's suggested next message about the thing in view
 * waits in the box for Tab, as in Claude Code; Escape puts it away.
 *
 * An answer's options can each be chosen with a button, which sends exactly
 * that option, so "go with A" never means the wrong A; the one chosen is
 * marked. Or several can be checked and put in the box, labeled, as words the
 * author edits (the first part of A, all of C and D) before sending. Only the
 * newest answer's options wait on the author, and "Leave these open" stops
 * them waiting (and the suggestion that would ask the same again).
 *
 * An answer that would change the records says it is not kept yet, and lists
 * each change to keep, all at once, with Undo; a field kept from one answer is
 * marked as changed in the others, which were written against what it said
 * before. An older answer's changes not kept are one line, not a second Keep.
 */

/** Time as a clock: 0:07, 1:42. */
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
/** The server says it is still waiting every five seconds; this long without a word is worth saying. */
const QUIET_MS = 20_000;
/** Most answers come back within a minute and a half; past that, it is worth saying so. */
const LONG_MS = 90_000;
/** Scrolling glides, unless the author has asked for less motion. */
const glide = (): ScrollBehavior => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

interface Working { text: string; started: number; heard: number; stop: AbortController }

interface Props {
  universeId: string;
  /** What is in view now, or null for the universe as a whole. */
  about: ViewRef | null;
  /** Called once records have changed (kept or undone), so what is in view can be read again. */
  onChanged?: () => void;
  /** Hears the conversation as it changes, for the panel arranged around the latest answer. */
  onThread?: (turns: ViewTurn[]) => void;
  /** Opens beside the answer the one record it is about ("where did Mara live?"), for the conversation about `at`. */
  onOpen?: (ref: ViewRef, at: string) => void;
  /** Words to send on arriving at one thing, once: what the author wrote when they started it by describing it. */
  ask?: { kind: string; id: string; text: string } | null;
  onAsked?: () => void;
}

const aboutKey = (a: ViewRef | null) => (a ? `${a.kind}:${a.id}` : 'universe');
/** Command on a Mac, Control elsewhere. */
const onMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** Options' letters as words: "A", "A and C", "A, C and D". */
const listedLetters = (picked: number[]) => {
  const letters = picked.map((n) => String.fromCharCode(65 + n));
  return letters.length > 1 ? `${letters.slice(0, -1).join(', ')} and ${letters.at(-1)}` : letters[0] ?? '';
};

export default function ViewConversation({ universeId, about, onChanged, onThread, onOpen, ask = null, onAsked }: Props) {
  const [turns, setTurnsState] = useState<ViewTurn[]>(() => readViewThread(universeId));
  const [draft, setDraft] = useState('');
  const [mixing, setMixing] = useState<{ turn: number; picked: number[] } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // Which answer's options are in the box, so the ones still there when it is sent can be marked chosen.
  const mixedFrom = useRef<{ turn: number; picked: number[] } | null>(null);
  const [working, setWorking] = useState<Working | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [heard, setHeard] = useState('');
  const [putAway, setPutAway] = useState<number | null>(null);
  const [keeping, setKeeping] = useState<number | null>(null);
  const [keepError, setKeepError] = useState<{ turn: number; message: string } | null>(null);
  // Where options were last left open, so its note stays with that conversation.
  const [leftOpen, setLeftOpen] = useState<string | null>(null);
  const latest = useRef(turns);
  const newest = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const hint = useId();
  const waiting = working !== null;
  const setTurns = (next: ViewTurn[]) => { latest.current = next; setTurnsState(next); keepViewThread(universeId, next); };

  useEffect(() => { onThread?.(turns); }, [turns, onThread]);

  // The box grows with what is in it (up to a good part of the window), so a long draft can be read and trimmed.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, Math.max(120, window.innerHeight * 0.45))}px`;
  }, [draft]);

  // A new answer is read from its first line, not its last.
  useEffect(() => { newest.current?.scrollIntoView({ block: 'start', behavior: glide() }); }, [turns.length]);
  // Arriving at something, its newest exchange is in view (not the oldest).
  const here = aboutKey(about);
  useEffect(() => { newest.current?.scrollIntoView({ block: 'start', behavior: 'auto' }); }, [here]);

  // While an answer is on its way the clock runs: the wait is never a blank.
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);
  // And the card stays in sight as what it says grows.
  const saying = working?.text;
  useEffect(() => { if (saying) status.current?.scrollIntoView({ block: 'nearest', behavior: glide() }); }, [saying]);

  async function send(text: string, askedAbout: ViewRef | null = about, option?: { label: string; text: string }, from?: number) {
    const shown = option ? `Go with “${option.label}”` : text.trim();
    const message = authorWords(option, text.trim());
    if (!message || working) return;
    const before = latest.current;
    const at = before.length;
    setTurns([...before, { role: 'author', text: shown, about: askedAbout, pending: true, ...(option ? { option } : {}) }]);
    // The box is emptied only when it is what was sent; an option sent with a button leaves the author's draft alone.
    if (!option) setDraft('');
    setMixing(null);
    // Options put in the box and still in what was sent are the ones gone with.
    const mixed = !option && mixedFrom.current ? mixedFrom.current : null;
    const t0 = mixed ? before[mixed.turn] : null;
    const kept = t0 && t0.role === 'agent' && mixed
      ? mixed.picked.filter((n) => t0.options[n] && message.includes(`${String.fromCharCode(65 + n)}. ${t0.options[n].label}`)).map((n) => t0.options[n].label)
      : [];
    if (!option) mixedFrom.current = null;
    setError(null);
    setNote(null);
    setHeard('');
    const stop = new AbortController();
    const started = Date.now();
    setNow(started);
    setWorking({ text: `Sending your question about ${askedAbout?.name ?? 'the universe'}`, started, heard: started, stop });
    const settle = (patch: { pending: false; failed?: boolean }) => latest.current.map((t, i) => (i === at && t.role === 'author' ? { ...t, ...patch } : t));
    try {
      const answer = await editorialApi.viewConverse(universeId, {
        inView: askedAbout ? { kind: askedAbout.kind, id: askedAbout.id } : null,
        thread: threadForAgent(before.filter((t) => aboutKey(t.about) === aboutKey(askedAbout))),
        message,
      }, {
        signal: stop.signal,
        onStage: (stage) => setWorking((w) => (w ? { ...w, heard: Date.now(), ...('text' in stage ? { text: stage.text } : {}) } : w)),
      });
      const answered: ViewTurn[] = [...settle({ pending: false }), { role: 'agent', about: askedAbout, ...answer }];
      // The option gone with, or the ones mixed, are marked on the answer that offered them.
      const marking = option && from !== undefined ? { turn: from, labels: [option.label] } : mixed && kept.length ? { turn: mixed.turn, labels: kept } : null;
      setTurns(marking
        ? answered.map((x, j) => (j === marking.turn && x.role === 'agent' ? { ...x, chosen: [...new Set([...(x.chosen ?? []), ...marking.labels])] } : x))
        : answered);
      setHeard('The answer is in.');
      // An answer about one particular thing opens it beside, where the author can look before going there.
      if (answer.open && aboutKey(answer.open) !== aboutKey(askedAbout)) onOpen?.(answer.open, aboutKey(askedAbout));
    } catch (e) {
      if (stop.signal.aborted) {
        // The author stopped it: the question goes back where it was written.
        setTurns(latest.current.filter((_, i) => i !== at));
        // Back in the box, unless the author has started something else there meanwhile.
        if (!option) setDraft((d) => (d.trim() ? d : message));
        setNote(option ? "Stopped. Choose it again when you're ready." : 'Stopped. Your question is back in the box.');
      } else {
        // Nothing answered: the question stays where it was asked, to ask again.
        setTurns(settle({ pending: false, failed: true }));
        setError(e instanceof Error ? e.message : 'The agent could not be reached.');
      }
    } finally {
      setWorking(null);
    }
  }

  const askAgain = (i: number) => {
    const t = latest.current[i];
    if (!t || t.role !== 'author') return;
    setTurns(latest.current.filter((_, j) => j !== i));
    void send(t.text, t.about, t.option);
  };

  /** Marks changes as stale: in one answer (the ones a keep refused), or in every answer but one not kept yet. */
  const markStale = (keys: Set<string>, only: number | null, except: number | null = null) => latest.current.map((x, j) => {
    if (x.role !== 'agent' || !x.changes?.length || j === except || (only !== null && j !== only) || (x.kept && !x.kept.undone)) return x;
    return { ...x, changes: x.changes.map((c) => (!isTieChange(c) && keys.has(changeKey(c)) ? { ...c, stale: true } : c)) };
  });

  /** Keeps the changes ticked on one answer, and notes it there, with Undo. */
  async function keep(i: number, chosen: ViewChange[]) {
    const t = latest.current[i];
    if (!t || t.role !== 'agent' || keeping !== null) return;
    setKeeping(i);
    setKeepError(null);
    try {
      const { kept } = await editorialApi.viewKeep(universeId, chosen, t.about);
      const keys = chosen.map(changeKey);
      // Other answers were written against what these fields said before.
      const marked = markStale(new Set(keys.filter((k) => !k.startsWith('tie:'))), null, i);
      setTurns(marked.map((x, j) => (j === i && x.role === 'agent' ? { ...x, kept: { id: kept.id, count: kept.count, keys } } : x)));
      onChanged?.();
    } catch (e) {
      if (e instanceof KeepRefused && e.refused.length) setTurns(markStale(new Set(e.refused), i));
      setKeepError({ turn: i, message: e instanceof Error ? e.message : 'Nothing was kept.' });
    } finally {
      setKeeping(null);
    }
  }

  async function undo(i: number) {
    const t = latest.current[i];
    if (!t || t.role !== 'agent' || !t.kept || keeping !== null) return;
    setKeeping(i);
    setKeepError(null);
    try {
      const { leftAsIs } = await editorialApi.viewUndoKeep(universeId, t.kept.id);
      setTurns(latest.current.map((x, j) => (j === i && x.role === 'agent' && x.kept ? { ...x, kept: { ...x.kept, undone: true, leftAsIs } } : x)));
      onChanged?.();
    } catch (e) {
      setKeepError({ turn: i, message: e instanceof Error ? e.message : 'Nothing was undone.' });
    } finally {
      setKeeping(null);
    }
  }

  /** Checks or unchecks one option of one answer, for mixing; another answer's start afresh. */
  const pick = (turn: number, n: number) => setMixing((m) => {
    const picked = m?.turn === turn ? m.picked : [];
    const next = picked.includes(n) ? picked.filter((x) => x !== n) : [...picked, n].sort((a, b) => a - b);
    return next.length ? { turn, picked: next } : null;
  });

  /**
   * Puts the checked options in the box, labeled, as the author's own words to trim or add to.
   * Whatever is in the box already stays: the options go after it.
   */
  /** The author leaves an answer's options undecided: they stop waiting, and the agent is told not to raise them again. */
  const leaveOpen = (turn: number) => {
    setMixing(null);
    setTurns(latest.current.map((x, j) => (j === turn && x.role === 'agent' ? { ...x, setAside: true } : x)));
    setLeftOpen(here);
  };
  /** Puts the checked options in the box, labeled, for the author to trim before sending. */
  const putInBox = (turn: number) => {
    const t = latest.current[turn];
    if (!t || t.role !== 'agent' || mixing?.turn !== turn) return;
    const lines = mixing.picked.map((n) => `${String.fromCharCode(65 + n)}. ${t.options[n].label}: ${t.options[n].text}`);
    const text = draft.trim()
      ? `${draft.replace(/\s+$/, '')}\n\n${lines.join('\n\n')}`
      : `Go with these, as I have them here:\n\n${lines.join('\n\n')}`;
    mixedFrom.current = { turn, picked: [...new Set([...(mixedFrom.current?.turn === turn ? mixedFrom.current.picked : []), ...mixing.picked])] };
    setDraft(text);
    setMixing(null);
    // After the box has the words: the keyboard there, at their end, in sight.
    window.setTimeout(() => {
      const el = box.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
      el.scrollTop = el.scrollHeight;
    }, 0);
  };

  const longDraft = draft.includes('\n');
  // The conversation about what is in view: its exchanges, and where the others are, the latest first.
  const shown = turns.flatMap((t, i) => (aboutKey(t.about) === here ? [i] : []));
  const lastShown = shown.at(-1) ?? -1;
  const others = [...new Map([...turns].reverse().filter((t) => aboutKey(t.about) !== here).map((t) => [aboutKey(t.about), t.about])).values()];
  const elsewhere = others.slice(0, 6);
  // The fields each answer's changes touch, to say when a later answer changes the same ones.
  const touched = (t: ViewTurn) => (t.role === 'agent' && t.changes ? new Set(t.changes.map(changeKey)) : new Set<string>());
  const laterChanges = (i: number) => shown.some((j) => j > i && [...touched(turns[j])].some((k) => touched(turns[i]).has(k)));
  const last = lastShown >= 0 ? turns[lastShown] : undefined;
  // Only a suggestion about the thing in view, and not one the author put away.
  const suggestion = !working && !draft && last?.role === 'agent' && !last.setAside && aboutKey(last.about) === aboutKey(about) && putAway !== turns.length
    ? (last.next ?? '').trim() : '';
  // Something just made by describing it: what the author wrote is asked once, when the thing itself has arrived
  // in view (the address changes first, the record a moment later).
  const askedFor = useRef<string | null>(null);
  const askKey = ask ? `${ask.kind}:${ask.id}:${ask.text}` : '';
  const arrived = Boolean(ask && about && about.kind === ask.kind && about.id === ask.id);
  useEffect(() => {
    if (!ask || !arrived || askedFor.current === askKey) return;
    askedFor.current = askKey;
    void send(ask.text, about);
    onAsked?.();
    // Only when what is to be asked, or its arrival, changes: `send` and `about` are this render's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey, arrived]);
  // Gone quiet: the dot stops and the words say so, plainly, where the eye already is.
  const quiet = working !== null && now - working.heard > QUIET_MS;
  const long = working !== null && !quiet && now - working.started > LONG_MS;

  return (
    <section className="uv-conversation" aria-label="Conversation">
      <div className="uv-thread">
        {shown.length === 0 && (
          <p className="uv-muted uv-thread__empty">Ask about {about ? about.name : 'anything in this universe'} in your own words.</p>
        )}
        {elsewhere.length > 0 && (
          <p className="uv-thread__elsewhere">
            Other conversations:{' '}
            {elsewhere.map((a, n) => (
              <span key={a ? `${a.kind}:${a.id}` : 'universe'}>
                {n > 0 && ', '}
                {a
                  ? <Link className="editorial-link" to={viewPath(universeId, a.kind, a.id)}>{a.name}</Link>
                  : <Link className="editorial-link" to={viewPath(universeId)} state={{ whole: true }}>the universe as a whole</Link>}
              </span>
            ))}
            {others.length > elsewhere.length && `, and ${others.length - elsewhere.length} more`}
          </p>
        )}
        {shown.map((i) => {
          const t = turns[i];
          // Only the newest answer's options wait on the author, and only until they leave them open.
          const open = t.role === 'agent' && i === lastShown && !t.setAside;
          return (
            <div key={i} ref={i === lastShown ? newest : undefined} className="uv-turn-wrap">
              {t.role === 'author' ? (
                <>
                  <p className="uv-turn uv-turn--author">{t.text}</p>
                  {t.failed && (
                    <p className="uv-unanswered">
                      No answer came back.
                      <button type="button" className="editorial-button editorial-button--ghost" disabled={waiting} onClick={() => askAgain(i)}>Ask again</button>
                    </p>
                  )}
                </>
              ) : (
                <div className="uv-turn uv-turn--agent">
                  {t.written && (
                    <div className="uv-answer">
                      <span className="uv-answer__label">
                        What's written
                        {t.changes && t.changes.length > 0 && <span className="uv-badge">{t.kept && !t.kept.undone ? 'Kept' : 'Not kept yet'}</span>}
                      </span>
                      <p className="uv-answer__prose">{withoutIds(t.written)}</p>
                      {/* The records it drew on, but not the thing in view: that is what the conversation is about. */}
                      {t.sources.some((s) => `${s.kind}:${s.id}` !== here) && (
                        <div className="uv-chips">{t.sources.filter((s) => `${s.kind}:${s.id}` !== here).map((s) => (
                          <Link key={`${s.kind}:${s.id}`} className="uv-chip" to={viewPath(universeId, s.kind, s.id)}>{s.name}</Link>
                        ))}</div>
                      )}
                    </div>
                  )}
                  {t.open && aboutKey(t.open) !== here && (
                    <p className="uv-answer__open">
                      {onOpen && <button type="button" className="editorial-link" onClick={() => onOpen(t.open!, here)}>Show {t.open.name} beside</button>}
                      <Link className="editorial-link" to={viewPath(universeId, t.open.kind, t.open.id)}>Go to {t.open.name}</Link>
                    </p>
                  )}
                  {t.new && (
                    <div className="uv-answer uv-answer--new">
                      <span className="uv-answer__label">New <span className="uv-badge">a suggestion, not canon</span></span>
                      <p className="uv-answer__prose">{withoutIds(t.new)}</p>
                    </div>
                  )}
                  {t.options.length > 0 && !open && (
                    <div className="uv-options__past">
                      <span className="uv-answer__label">{t.setAside ? 'Options, left open' : 'Options offered'}</span>
                      <ul className="uv-options__pastlist">{t.options.map((o, n) => (
                        <li key={n}>
                          {String.fromCharCode(65 + n)}. <span className="uv-option__label">{withoutIds(o.label)}</span> {withoutIds(o.text)}
                          {t.chosen?.includes(o.label) && <span className="uv-option__chosen"><FontAwesomeIcon icon={faCheck} aria-hidden="true" />Chosen</span>}
                        </li>
                      ))}</ul>
                    </div>
                  )}
                  {t.options.length > 0 && open && (
                    <>
                    <span id={`${hint}-mix-${i}`} className="uv-hidden">Check options to put several in the box together.</span>
                    <ol className="uv-options" aria-describedby={`${hint}-mix-${i}`}>{t.options.map((o, n) => {
                      const chosen = t.chosen?.includes(o.label);
                      const letter = String.fromCharCode(65 + n);
                      const mixingHere = mixing?.turn === i;
                      const picked = mixingHere && mixing.picked.includes(n);
                      return (
                        <li key={n} className={`uv-option${chosen ? ' uv-option--chosen' : ''}${picked ? ' uv-option--picked' : ''}`}>
                          <label className="uv-option__pickwrap">
                            <input type="checkbox" className="uv-option__pick" checked={picked} aria-label={`${letter}, ${o.label}`} onChange={() => pick(i, n)} />
                            <span className="uv-option__letter">{letter}</span>
                          </label>
                          <span><span className="uv-option__label">{o.label}</span> {o.text}</span>
                          {chosen
                            ? <span className="uv-option__chosen"><FontAwesomeIcon icon={faCheck} aria-hidden="true" />Chosen</span>
                            : mixingHere ? <span /> : (
                              // While options are being checked, the box is the one way on, so nothing is sent by surprise.
                              <button type="button" className="editorial-button editorial-button--secondary uv-option__go" aria-disabled={waiting}
                                aria-label={`Go with this: ${o.label}`} onClick={() => { if (!waiting) void send('', t.about, o, i); }}>Go with this</button>
                            )}
                        </li>
                      );
                    })}</ol>
                    {mixing?.turn !== i && (
                      <button type="button" className="editorial-button editorial-button--ghost uv-options__leave" disabled={waiting} onClick={() => leaveOpen(i)}>Leave these open</button>
                    )}
                    </>
                  )}
                  {mixing?.turn === i && (
                    <div className="uv-options__mix">
                      <span className="uv-hidden" role="status">{listedLetters(mixing.picked)} checked</span>
                      <button type="button" className="editorial-button" onClick={() => putInBox(i)}>Put {listedLetters(mixing.picked)} in the box</button>
                      <button type="button" className="editorial-button editorial-button--ghost" onClick={() => setMixing(null)}>Clear</button>
                    </div>
                  )}
                  {t.ask && <p className="uv-answer__ask">{t.ask}</p>}
                  {t.changes && t.changes.length > 0 && (i === lastShown || t.kept) ? (
                    <ViewChanges universeId={universeId} changes={t.changes} kept={t.kept} busy={keeping === i}
                      error={keepError?.turn === i ? keepError.message : null}
                      onKeep={(chosen) => void keep(i, chosen)} onUndo={() => void undo(i)} />
                  ) : t.changes && t.changes.length > 0 ? (
                    <p className="uv-changes__past">
                      {t.changes.length === 1 ? '1 change' : `${t.changes.length} changes`} offered, not kept{laterChanges(i) ? '; a later answer changes the same fields' : ''}.
                    </p>
                  ) : null}
                </div>
              )}
            </div>
          );
        })}
        {working && (
          <div className={quiet ? 'uv-working uv-working--quiet' : 'uv-working'} ref={status}>
            <span className="uv-working__pulse" aria-hidden="true" />
            <div className="uv-working__words">
              <p className="uv-working__what" role="status">
                {quiet ? 'Nothing has come back for a while, so it may have stopped. Stop it and ask again.' : working.text}
              </p>
              {long && <p className="uv-working__long" role="status">This is taking longer than usual. You can stop it and ask again.</p>}
              <p className="uv-working__clock" aria-hidden="true">{clock(now - working.started)}</p>
            </div>
          </div>
        )}
      </div>
      <p className="uv-hidden" role="status">{heard}</p>
      {error && <p className="uv-error" role="alert">{error}</p>}
      {note && <p className="uv-note" role="status">{note}</p>}
      {leftOpen === here && <p className="uv-note" role="status">Left open. The agent won&rsquo;t raise them again unless you ask.</p>}
      <form className="uv-composer" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
        {suggestion && <span id={hint} className="uv-hidden">Press Tab to use the suggested message.</span>}
        <div className="uv-composer__field">
          <textarea
            ref={box}
            className={suggestion || longDraft ? 'uv-composer__input uv-composer__input--hinted' : 'uv-composer__input'}
            rows={2}
            value={draft}
            aria-label={`Ask about ${about ? about.name : 'the universe'}`}
            aria-describedby={suggestion ? hint : undefined}
            placeholder={suggestion || `Ask about ${about ? about.name : 'anything in this universe'}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // The suggestion is taken with Tab, as in Claude Code; with nothing suggested, Tab moves on as usual.
              if (e.key === 'Tab' && !e.shiftKey && suggestion) { e.preventDefault(); setDraft(suggestion); return; }
              if (e.key === 'Escape' && suggestion) { e.preventDefault(); setPutAway(turns.length); return; }
              // A draft of several lines is being edited: Enter makes a new line, and Command-Enter sends it.
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(draft); return; }
              if (e.key === 'Enter' && !e.shiftKey && !longDraft) { e.preventDefault(); void send(draft); }
            }}
          />
          {longDraft && !suggestion && (
            <span className="uv-sendhint"><kbd className="uv-kbd">{onMac ? '⌘' : 'Ctrl'} Enter</kbd> to send</span>
          )}
          {suggestion && (
            <button type="button" className="editorial-button editorial-button--ghost uv-suggest" onClick={() => setDraft(suggestion)}>
              <span className="uv-suggest__keys"><kbd className="uv-kbd">Tab</kbd> to use</span>
              <span className="uv-suggest__touch">Use it</span>
            </button>
          )}
        </div>
        {waiting
          ? <button type="button" className="editorial-button" onClick={() => working?.stop.abort()}>Stop</button>
          : <button type="submit" className="editorial-button" disabled={!draft.trim()}>Send</button>}
      </form>
    </section>
  );
}
