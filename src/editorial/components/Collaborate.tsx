import {
  useCallback, useEffect, useId, useRef, useState, type CSSProperties,
} from 'react';
import { Link } from 'react-router-dom';
import {
  editorialApi, type CollaborateTurn, type OfferedRecord, type PlannedChange,
} from '../api';
import { universeSectionPath } from '../paths';
import { kindWord, makeRecord, recordPath } from '../makeRecords';
import { announceFiled } from '../useAsync';

/** What a Collaborate is about: the record, and which of its fields. */
export interface CollaborateAbout {
  kind: string;
  id: string;
  fields?: string[];
}

const FIELD_WORDS: Record<string, string> = {
  content: 'the prose', summary: 'what it does', beats: 'the beats', throughline: 'the throughline',
  outOfScope: 'what it keeps out',
};
const fieldWords = (field: string, number: number, kind: string) => (field === 'description'
  ? (number === 0 && kind === 'arc' ? 'in brief' : number === 0 ? 'in brief' : 'what happens')
  : FIELD_WORDS[field] ?? field);

/**
 * What goes with the request when the author asks for changes: the
 * conversation they had first, so the proposal follows from it, and what
 * they want now.
 */
const briefFrom = (thread: CollaborateTurn[], now: string) => {
  if (!thread.length) return now;
  const talk = thread.slice(-10)
    .map((t) => `${t.role === 'author' ? 'Author' : 'You'}: ${t.text}`).join('\n');
  return [
    `You and the author talked this over before they asked:\n${talk}`,
    now ? `What they want now: ${now}` : 'Make the changes that conversation settled on.',
  ].join('\n\n').slice(-6000);
};

/**
 * Talking a record over with the agent, and asking it for changes.
 *
 * Every Collaborate asked for changes straight away, with at most a line of
 * instruction. Often what somebody wants first is an answer -- what is known
 * about her mother, whether the war is in this arc, what would fit here --
 * and only then a change. So the panel is a conversation: Ask puts a question
 * and the answer comes back in the panel, as many times as it takes. Propose
 * changes then files the usual request, carrying the conversation as its
 * brief, and what comes back is a proposal to put in force, send back or
 * refuse like any other. Nothing is changed by talking.
 *
 * Propose new records reads the conversation for things it calls for that
 * do not exist yet -- her sister, the dock she was raised on -- and offers
 * them, each ticked. Make creates the chosen ones the way each surface's New
 * does, and asks for their fields as proposals, carrying the conversation.
 *
 * Without `about` there is nothing to ask a question about, and it is the
 * plain instruction-then-ask panel.
 */
export default function Collaborate({
  onAsk, label = 'Collaborate', variant = 'link', disabled = false, placeholder, about, onFiled,
}: {
  /** Something was filed from the server side: the surface should look again. */
  onFiled?: () => void;
  /** Asks for changes, given the brief: an instruction, or a conversation and one. */
  onAsk: (brief: string) => unknown;
  label?: string;
  variant?: 'link' | 'button';
  disabled?: boolean;
  placeholder?: string;
  about?: CollaborateAbout;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [thread, setThread] = useState<CollaborateTurn[]>([]);
  const [busy, setBusy] = useState<'question' | 'proposal' | 'offer' | 'make' | null>(null);
  const [offer, setOffer] = useState<{
    projectId: string; records: Array<OfferedRecord & { on: boolean }>;
  } | null>(null);
  const [made, setMade] = useState<Array<{ name: string; kind: string; path: string }> | null>(null);
  const [passedOver, setPassedOver] = useState<string[]>([]);
  const [sent, setSent] = useState<{ projectId: string; asked: PlannedChange[] } | null>(null);
  // Where each asked-for change stands, by request id. The new prose lands on
  // the chapter itself, not in this panel, so without this the panel said
  // "asked" and never said it was done or where to look.
  const [progress, setProgress] = useState<Record<string, 'writing' | 'ready' | 'in force' | 'refused'>>({});

  useEffect(() => {
    const ids = (sent?.asked ?? []).flatMap((c) => c.requests ?? []);
    if (!ids.length) return undefined;
    const stop = new AbortController();
    const stateOf = (r: { status: string; payload: { proposed?: unknown } }) => {
      if (r.status === 'accepted') return 'in force' as const;
      if (r.status === 'rejected') return 'refused' as const;
      return r.payload?.proposed ? 'ready' as const : 'writing' as const;
    };
    const look = async () => {
      const seen = await Promise.all(ids.map((id) => editorialApi.getCanonRequest(id, stop.signal)
        .then((r) => [id, stateOf(r)] as const).catch(() => null)));
      if (stop.signal.aborted) return;
      const next = Object.fromEntries(seen.filter((x): x is NonNullable<typeof x> => x !== null));
      setProgress(next);
      // Keep looking while any is still being written or waiting to be put in force.
      if (ids.some((id) => next[id] === 'writing' || next[id] === 'ready' || next[id] === undefined)) {
        timer = setTimeout(look, 5000);
      }
    };
    let timer = setTimeout(look, 0);
    return () => { stop.abort(); clearTimeout(timer); };
  }, [sent]);

  /** One line for a change's requests, taken together. */
  const standing = (c: PlannedChange) => {
    const states = (c.requests ?? []).map((id) => progress[id]);
    if (!states.length) return null;
    if (states.some((s) => s === undefined || s === 'writing')) return 'writing';
    if (states.some((s) => s === 'ready')) return 'ready';
    if (states.every((s) => s === 'refused')) return 'refused';
    return 'in force';
  };
  const [failed, setFailed] = useState<string | null>(null);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLOListElement>(null);
  const [place, setPlace] = useState<CSSProperties>({});

  // Placed against the window, not inside the pane it opens from. Anchored in
  // the pane, it was cut off by the pane's own scrolling edge wherever its
  // button was not at the far right -- on a work's heading the Ask button sat
  // in the cut-off strip and could not be pressed. It lines up with its
  // button, stays inside the window, and opens upward when there is more
  // room above.
  const placePanel = useCallback(() => {
    const t = trigger.current;
    if (!t) return;
    const r = t.getBoundingClientRect();
    const width = Math.min(480, window.innerWidth * 0.88);
    const left = Math.min(Math.max(8, r.right - width), window.innerWidth - width - 8);
    const below = window.innerHeight - r.bottom - 16;
    const above = r.top - 16;
    setPlace(below >= 320 || below >= above
      ? { top: r.bottom + 8, left, maxHeight: Math.max(160, below) }
      : { bottom: window.innerHeight - r.top + 8, left, maxHeight: Math.max(160, above) });
  }, []);

  // It follows its button while it is open.
  useEffect(() => {
    if (!open) return undefined;
    window.addEventListener('resize', placePanel);
    window.addEventListener('scroll', placePanel, true);
    return () => {
      window.removeEventListener('resize', placePanel);
      window.removeEventListener('scroll', placePanel, true);
    };
  }, [open, placePanel]);

  // A click anywhere else closes it. The conversation stays, so reopening it
  // picks up where it was.
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  // The newest turn in view.
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [thread.length, busy]);

  const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

  const close = () => {
    setOpen(false);
    setFailed(null);
    trigger.current?.focus();
  };

  const question = async () => {
    const q = text.trim();
    if (!q || busy || !about) return;
    setBusy('question');
    setFailed(null);
    const asked: CollaborateTurn[] = [...thread, { role: 'author', text: q }];
    setThread(asked);
    setText('');
    try {
      const { answer } = await editorialApi.askAbout({ ...about, thread, question: q });
      setThread([...asked, { role: 'agent', text: answer }]);
    } catch (e) {
      // Put the question back, so a failure costs nothing but a retry.
      setThread(thread);
      setText(q);
      setFailed(`No answer: ${why(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const proposeNew = async () => {
    if (busy || !about) return;
    setBusy('offer');
    setFailed(null);
    setMade(null);
    try {
      const offered = await editorialApi.proposeRecords({
        kind: about.kind, id: about.id, thread, request: text.trim(),
      });
      const existing = (offered.dropped ?? []).filter((d) => d.why === 'already recorded').map((d) => d.name);
      if (!offered.records.length) {
        setFailed(existing.length
          ? `It only named records that already exist: ${existing.join(', ')}. Ask for something new, or tie those from their own records.`
          : 'Nothing new to make: the conversation does not call for anything that is not recorded.');
        return;
      }
      setPassedOver(existing);
      setOffer({ projectId: offered.projectId, records: offered.records.map((r) => ({ ...r, on: true })) });
      setText('');
    } catch (e) {
      setFailed(`No proposal: ${why(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const make = async () => {
    if (busy || !offer) return;
    setBusy('make');
    setFailed(null);
    const done: Array<OfferedRecord & { id: string }> = [];
    const refused: string[] = [];
    for (const r of offer.records.filter((x) => x.on)) {
      try {
        done.push({ ...r, id: await makeRecord(offer.projectId, r) });
      } catch (e) {
        refused.push(`${r.name}: ${why(e)}`);
      }
    }
    try {
      if (done.length) {
        await editorialApi.writeRecords(
          done.map((r) => ({ kind: r.kind, id: r.id, name: r.name, brief: r.brief, ties: r.ties })), thread,
        );
      }
    } catch (e) {
      refused.push(`they were made, but not sent to be written: ${why(e)}`);
    }
    setMade(done.map((r) => ({ name: r.name, kind: r.kind, path: recordPath(offer.projectId, r.kind, r.id, r.parentId) })));
    setOffer(null);
    if (refused.length) setFailed(`Not all made. ${refused.join('; ')}`);
    setBusy(null);
  };

  // A work's or an arc's own heading plans across its parts or acts: a review
  // of a story names chapters, and the story's brief is not where they change.
  const planned = Boolean(about && !about.fields && (about.kind === 'work' || about.kind === 'arc'));

  const propose = async () => {
    if (busy) return;
    setBusy('proposal');
    setFailed(null);
    if (planned && about) {
      try {
        const result = await editorialApi.proposeChanges({ kind: about.kind, id: about.id, thread, request: text.trim() });
        if (!result.asked.length) {
          setFailed('It found nothing in the conversation to change. Say what to change, and ask again.');
        } else {
          setSent(result);
          setText('');
          announceFiled();
          onFiled?.();
        }
      } catch (e) {
        setFailed(`Not asked: ${why(e)}`);
      } finally {
        setBusy(null);
      }
      return;
    }
    try {
      await onAsk(briefFrom(thread, text.trim()));
      setText('');
      setThread([]);
      setOpen(false);
    } catch (e) {
      setFailed(`Not asked: ${why(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <span className="editorial-collaborate" ref={box}>
      <button
        ref={trigger}
        type="button"
        className={variant === 'button' ? 'editorial-button editorial-button--secondary' : 'editorial-link'}
        disabled={disabled || busy === 'proposal'}
        aria-expanded={open}
        onClick={() => {
          setFailed(null);
          if (!open) placePanel();
          setOpen((was) => !was);
        }}
      >
        {busy === 'proposal' ? 'Asking…' : label}
      </button>
      {open && (
        <form
          className="editorial-collaborate__panel"
          style={place}
          onSubmit={(e) => { e.preventDefault(); void (about ? question() : propose()); }}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}
        >
          {thread.length > 0 && (
            <ol className="editorial-collaborate__thread" ref={log} aria-live="polite">
              {thread.map((turn, i) => (
                <li
                  // A conversation only grows, so a turn's place is its identity.
                  key={i}
                  className={turn.role === 'agent'
                    ? 'editorial-collaborate__turn editorial-collaborate__turn--agent'
                    : 'editorial-collaborate__turn'}
                >
                  <span className="editorial-collaborate__who">{turn.role === 'agent' ? 'The agent' : 'You'}</span>
                  <span className="editorial-collaborate__said">{turn.text}</span>
                </li>
              ))}
              {busy === 'question' && (
                <li className="editorial-collaborate__turn editorial-collaborate__turn--agent">
                  <span className="editorial-collaborate__who">The agent</span>
                  <span className="editorial-collaborate__said">Thinking…</span>
                </li>
              )}
            </ol>
          )}
          {offer && (
            <div className="editorial-collaborate__offer">
              <p className="editorial-collaborate__lead">It would make these. Untick any you do not want.</p>
              {passedOver.length > 0 && (
                <p className="editorial-collaborate__note">{`Already recorded, so not offered: ${passedOver.join(', ')}.`}</p>
              )}
              <ul className="editorial-collaborate__offers">
                {offer.records.map((r, i) => (
                  <li key={`${r.kind}-${r.name}`}>
                    <label className="editorial-collaborate__choice">
                      <input
                        type="checkbox"
                        className="editorial-collaborate__tick"
                        checked={r.on}
                        onChange={(e) => setOffer((o) => o && ({
                          ...o, records: o.records.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)),
                        }))}
                      />
                      <span className="editorial-collaborate__choice-text">
                        <span className="editorial-collaborate__choice-name">
                          {r.name}
                          <span className="editorial-collaborate__kind">
                            {`${kindWord(r.kind)}${r.parentName ? `, in ${r.parentName}` : ''}`}
                          </span>
                        </span>
                        {r.brief && <span className="editorial-collaborate__choice-detail">{r.brief}</span>}
                        {r.ties && r.ties.length > 0 && (
                          <span className="editorial-collaborate__choice-detail">
                            {r.ties.map((t) => `${t.reads} ${t.toName}`).join('; ')}
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="editorial-field__actions">
                <button
                  type="button"
                  className="editorial-button editorial-button--secondary"
                  disabled={Boolean(busy) || !offer.records.some((r) => r.on)}
                  onClick={() => void make()}
                >
                  {busy === 'make' ? 'Making…' : `Make ${offer.records.filter((r) => r.on).length}`}
                </button>
                <button type="button" className="editorial-link" onClick={() => setOffer(null)}>Not now</button>
              </div>
            </div>
          )}
          {sent && about && (
            <div className="editorial-collaborate__offer">
              <p className="editorial-collaborate__lead">
                {sent.asked.some((c) => standing(c) === 'writing')
                  ? 'The agent is writing these now. Each one appears on its own page as a proposal to review, then put in force, send back or refuse:'
                  : 'Written. Open each to review the new version on its page, then put it in force, send it back or refuse it:'}
              </p>
              <ul className="editorial-collaborate__offers">
                {sent.asked.map((c) => (
                  <li key={`${c.id}-${c.fields.join()}`} className="editorial-collaborate__choice-text">
                    <span className="editorial-collaborate__choice-name">
                      {c.number === 0 ? (
                        c.title
                      ) : (
                        <Link
                          className="editorial-link"
                          to={about.kind === 'arc'
                            ? `${universeSectionPath(sent.projectId, 'arcs')}?open=${encodeURIComponent(about.id)}`
                            : `${universeSectionPath(sent.projectId, 'works')}?open=${encodeURIComponent(c.id)}`}
                        >
                          {c.title}
                        </Link>
                      )}
                      <span className="editorial-collaborate__kind">{c.fields.map((f) => fieldWords(f, c.number, about.kind)).join(', ')}</span>
                    </span>
                    <span className="editorial-collaborate__choice-detail">{c.instruction}</span>
                    {(() => {
                      const state = standing(c);
                      if (!state) return null;
                      const where = about.kind === 'arc'
                        ? `${universeSectionPath(sent.projectId, 'arcs')}?open=${encodeURIComponent(about.id)}`
                        : `${universeSectionPath(sent.projectId, 'works')}?open=${encodeURIComponent(c.id)}`;
                      return (
                        <span className="editorial-collaborate__choice-detail" role="status">
                          {state === 'writing' && 'Writing…'}
                          {state === 'ready' && (
                            <>
                              {'Ready to review. '}
                              <Link className="editorial-link" to={where}>
                                {c.number === 0 ? 'Open it' : `Open ${c.title}`}
                              </Link>
                              {' to see the new version and put it in force.'}
                            </>
                          )}
                          {state === 'in force' && (
                            <>
                              {'Put in force. '}
                              <Link className="editorial-link" to={where}>See it</Link>
                            </>
                          )}
                          {state === 'refused' && 'Refused or not written. Open the page to see why.'}
                        </span>
                      );
                    })()}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {made && made.length > 0 && (
            <div className="editorial-collaborate__offer">
              <p className="editorial-collaborate__lead">
                Made. Their fields are being written, and arrive as proposals on each:
              </p>
              <ul className="editorial-collaborate__made">
                {made.map((m) => (
                  <li key={m.path}>
                    {/* A full load, so the page it opens lists the record just made. */}
                    <Link className="editorial-link" to={m.path} reloadDocument>{m.name}</Link>
                    {` (${kindWord(m.kind)})`}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <label className="editorial-collaborate__label" htmlFor={id}>
            {about
              ? 'Ask about it, or say what you want changed.'
              : 'Anything to steer it? Optional: it works from the record either way.'}
          </label>
          <textarea
            id={id}
            className="editorial-field__input"
            rows={3}
            autoFocus
            value={text}
            placeholder={placeholder ?? (about
              ? 'Who raised her? Is the war in this at all?'
              : 'Keep it short, and leave the war out of it.')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void (about ? question() : propose());
              }
            }}
          />
          {failed && <p className="editorial-field__failed" role="alert">{failed}</p>}
          <div className="editorial-field__actions">
            {about && (
              <button
                type="submit"
                className="editorial-button editorial-button--secondary"
                disabled={Boolean(busy) || !text.trim()}
              >
                {busy === 'question' ? 'Asking…' : 'Ask'}
              </button>
            )}
            <button
              type={about ? 'button' : 'submit'}
              className="editorial-button editorial-button--secondary"
              disabled={Boolean(busy)}
              onClick={about ? () => void propose() : undefined}
            >
              {busy === 'proposal' ? 'Asking…' : about ? 'Propose changes' : 'Ask'}
            </button>
            {about && (
              <button type="button" className="editorial-link" disabled={Boolean(busy)} onClick={() => void proposeNew()}>
                {busy === 'offer' ? 'Reading it…' : 'Propose new records'}
              </button>
            )}
            {(thread.length > 0 || offer || made || sent) && (
              <button
                type="button"
                className="editorial-link"
                onClick={() => { setThread([]); setOffer(null); setMade(null); setSent(null); setProgress({}); setFailed(null); }}
              >
                Start over
              </button>
            )}
            <button type="button" className="editorial-link" onClick={close}>Close</button>
          </div>
          {about && (
            <p className="editorial-collaborate__note">
              {planned
                ? 'Propose changes plans the changes this conversation settled on, across it and '
                  + 'any parts it named, and asks for each; propose new records offers things it calls '
                  + 'for that do not exist yet. Whatever is written comes back as proposals.'
                : 'Propose changes sends this conversation with the request for this record; propose '
                  + 'new records offers things it calls for that do not exist yet. Whatever is written '
                  + 'comes back as proposals, to put in force, send back or refuse.'}
            </p>
          )}
        </form>
      )}
    </span>
  );
}
