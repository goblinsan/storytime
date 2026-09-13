import { useEffect, useRef, useState } from 'react';
import Collaborate, { type CollaborateAbout } from '../components/Collaborate';
import { useParams } from 'react-router-dom';
import { editorialApi, type CanonRequest, type UniverseDirectionResponse } from '../api';
import { useAsync, useRefreshOnFiled, useRefreshWhile } from '../useAsync';
import { ErrorState, LoadingState } from '../components/StateViews';
import Surface from '../components/Surface';
import SurfaceMasthead from '../components/SurfaceMasthead';

/**
 * What this universe is for, and what agents may do inside it.
 *
 * It was a settings form: three textareas the full width of the page, a
 * fieldset of native radios, and one Save button for all of it. Every field on
 * it is read by an agent before it drafts, which makes this a document that
 * happens to be editable rather than a form that happens to be read -- so it
 * reads first and edits in place, one section at a time, the way a character
 * record does.
 *
 * The guardrails are the clearest case. They are stored as a list, enforced one
 * at a time, and quoted individually in an agent's prompt; editing the third of
 * five inside a textarea was the only shape that made them look like prose.
 */

type Mode = UniverseDirectionResponse['autonomyMode'];

/**
 * The modes, described by what they permit rather than by how they feel.
 *
 * "Assisted" and "Autonomous explore" are adjectives; an author deciding
 * between them needs to know which one lets something change canon while they
 * are not looking.
 */
const AUTONOMY: Array<{ key: Mode; label: string; permits: string }> = [
  {
    key: 'manual',
    label: 'Manual',
    permits: 'Nothing is generated unless you ask. A request you file waits until you run an agent yourself.',
  },
  {
    key: 'assisted',
    label: 'Assisted',
    permits: 'Agents answer when asked, and every answer is a draft. Nothing enters canon until you accept it.',
  },
  {
    key: 'autonomous_explore',
    label: 'Autonomous explore',
    permits: 'Agents write unprotected records straight into canon, with nobody reading them first. Protected records still wait for you.',
  },
];

/**
 * One field of the direction, read until somebody edits it.
 *
 * The editor takes the section's own place rather than opening elsewhere, and
 * carries a measure: these are paragraphs, and a textarea 1232px wide sets
 * about 160 characters to the line.
 */
function Field({
  label, hint, value, placeholder, onSave, onCollaborate, asking, about,
}: {
  label: string;
  hint: string;
  value: string;
  placeholder: string;
  onSave: (next: string) => Promise<void>;
  onCollaborate: (note: string) => void;
  about?: CollaborateAbout;
  asking: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { if (editing) box.current?.focus(); }, [editing]);

  const commit = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await onSave(draft.trim());
      setEditing(false);
    } catch (e) {
      setFailed(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  };

  return (
    <section className="editorial-band">
      <div className="editorial-section-header">
        <h2 className="editorial-section-title">{label}</h2>
        {!editing && (
          <div className="editorial-section-header__actions">
            <button type="button" className="editorial-link" onClick={() => { setDraft(value); setEditing(true); }}>
              Edit
            </button>
            <Collaborate label={asking ? 'Asking…' : 'Collaborate'} disabled={asking} onAsk={onCollaborate} about={about} />
          </div>
        )}
      </div>

      {editing ? (
        <div className="editorial-field__editor">
          <label className="editorial-field__hint" htmlFor={`direction-${label}`}>{hint}</label>
          <textarea
            id={`direction-${label}`}
            ref={box}
            className="editorial-field__input"
            rows={5}
            value={draft}
            placeholder={placeholder}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); }}
          />
          <div className="editorial-field__actions">
            <button type="button" className="editorial-button editorial-button--secondary" disabled={busy} onClick={commit}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="editorial-link" onClick={() => setEditing(false)}>Cancel</button>
          </div>
          {failed && <span className="editorial-field__failed" role="alert">{failed}</span>}
        </div>
      ) : (
        <p className={value.trim() ? 'editorial-direction__prose' : 'editorial-direction__absent'}>
          {value.trim() || hint}
        </p>
      )}
    </section>
  );
}

/**
 * The guardrails, as the list they are.
 *
 * Each one is a prohibition an agent is held to, so each one is its own row
 * with its own way out. The text box is still here behind "Edit all as text",
 * because pasting five rules or rewriting the set wholesale is a real thing to
 * want and rows are a poor shape for it.
 */
function Guardrails({
  rules, onSave, onCollaborate, asking, about,
}: {
  rules: string[];
  onSave: (next: string[]) => Promise<void>;
  onCollaborate: (note: string) => void;
  about?: CollaborateAbout;
  asking: boolean;
}) {
  const [adding, setAdding] = useState('');
  const [bulk, setBulk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const write = async (next: string[]) => {
    setBusy(true);
    setFailed(null);
    try {
      await onSave(next);
      return true;
    } catch (e) {
      setFailed(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally { setBusy(false); }
  };

  return (
    <section className="editorial-band">
      <div className="editorial-section-header">
        <h2 className="editorial-section-title">Guardrails</h2>
        <div className="editorial-section-header__actions">
          <button
            type="button"
            className="editorial-link"
            onClick={() => setBulk(bulk === null ? rules.join('\n') : null)}
          >
            {bulk === null ? 'Edit all as text' : 'Back to rules'}
          </button>
          <Collaborate label={asking ? 'Asking…' : 'Collaborate'} disabled={asking} onAsk={onCollaborate} about={about} />
        </div>
      </div>

      {bulk === null ? (
        <>
          {rules.length === 0 ? (
            <p className="editorial-direction__absent">
              None yet. A guardrail is something nothing writing into this universe may do, and
              agents are held to it before they draft.
            </p>
          ) : (
            <ol className="editorial-rules">
              {rules.map((rule, i) => (
                <li className="editorial-rule" key={rule}>
                  <span className="editorial-rule__text">{rule}</span>
                  <button
                    type="button"
                    className="editorial-link editorial-link--discard"
                    disabled={busy}
                    onClick={() => write(rules.filter((_, at) => at !== i))}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ol>
          )}

          <div className="editorial-field__actions">
            <input
              className="editorial-field__input editorial-rule__new"
              value={adding}
              placeholder="Do not resolve the central mystery."
              aria-label="A new guardrail"
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key !== 'Enter' || !adding.trim()) return;
                e.preventDefault();
                if (await write([...rules, adding.trim()])) setAdding('');
              }}
            />
            <button
              type="button"
              className="editorial-button editorial-button--secondary"
              disabled={busy || !adding.trim()}
              onClick={async () => { if (await write([...rules, adding.trim()])) setAdding(''); }}
            >
              Add
            </button>
          </div>
        </>
      ) : (
        <div className="editorial-field__editor">
          <label className="editorial-field__hint" htmlFor="guardrails-bulk">One per line.</label>
          <textarea
            id="guardrails-bulk"
            className="editorial-field__input"
            rows={8}
            value={bulk}
            onChange={(e) => setBulk(e.target.value)}
          />
          <div className="editorial-field__actions">
            <button
              type="button"
              className="editorial-button editorial-button--secondary"
              disabled={busy}
              onClick={async () => {
                const next = bulk.split('\n').map((g) => g.trim()).filter(Boolean);
                if (await write(next)) setBulk(null);
              }}
            >
              {busy ? 'Saving…' : 'Save all'}
            </button>
            <button type="button" className="editorial-link" onClick={() => setBulk(null)}>Cancel</button>
          </div>
        </div>
      )}

      {failed && <span className="editorial-field__failed" role="alert">{failed}</span>}
    </section>
  );
}

/**
 * How much an agent may do here without being asked.
 *
 * Not a field among fields: it is the only control on the page that grants
 * authority rather than stating an intention, and until recently it granted
 * nothing because nothing read it. Each mode says what it permits, and the one
 * that lets an agent write canon unread asks before it takes effect -- a radio
 * you can hit with a stray click is the wrong weight for that decision.
 */
function Autonomy({
  mode, onChange,
}: {
  mode: Mode;
  onChange: (next: Mode) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  // Escape backs out, and focus goes where the question is and then back to
  // the control that raised it.
  useEffect(() => {
    if (!confirming) return undefined;
    opener.current = document.activeElement as HTMLElement | null;
    confirmRef.current?.querySelector('button')?.focus();
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setConfirming(null); };
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', escape);
      opener.current?.focus?.();
    };
  }, [confirming]);

  const apply = async (next: Mode) => {
    setBusy(true);
    setFailed(null);
    try {
      await onChange(next);
      setConfirming(null);
    } catch (e) {
      setFailed(`Not changed: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  };

  return (
    <section className="editorial-band">
      <div className="editorial-section-header">
        <h2 className="editorial-section-title">What agents may do</h2>
      </div>

      <ul className="editorial-autonomy" role="radiogroup" aria-label="What agents may do">
        {AUTONOMY.map((option) => {
          const current = option.key === mode;
          return (
            <li className="editorial-autonomy__option" key={option.key} data-current={current ? 'true' : undefined}>
              <button
                type="button"
                className="editorial-link editorial-autonomy__choice"
                role="radio"
                aria-checked={current}
                aria-describedby={`permits-${option.key}`}
                // Not `disabled`. Disabling the mode in force took it out of
                // the tab order and denied it a focus ring, so the one option a
                // keyboard user most needs to find was the only one they could
                // not reach, and nothing announced which was selected.
                disabled={busy}
                onClick={() => {
                  if (current) return;
                  if (option.key === 'autonomous_explore') setConfirming(option.key);
                  else apply(option.key);
                }}
              >
                {option.label}
              </button>
              <p className="editorial-autonomy__permits" id={`permits-${option.key}`}>{option.permits}</p>
              {current && <span className="editorial-autonomy__mark">In force</span>}
            </li>
          );
        })}
      </ul>

      {confirming && (
        // Not a dialog: it sits in the flow, does not trap focus and does not
        // cover anything. `role="alertdialog"` claimed all three. An assertive
        // live region is what it actually is, and it says so.
        <div className="editorial-autonomy__confirm" role="alert" aria-live="assertive" ref={confirmRef}>
          <p className="editorial-direction__prose">
            Autonomous explore lets an agent write into canon without you reading it first. Records
            you have protected are still left alone. You can change this back at any time, but
            anything already written stays written.
          </p>
          <div className="editorial-field__actions">
            <button type="button" className="editorial-button editorial-button--secondary" disabled={busy} onClick={() => apply(confirming)}>
              {busy ? 'Changing…' : 'Allow it'}
            </button>
            <button type="button" className="editorial-link" onClick={() => setConfirming(null)}>Keep it as it is</button>
          </div>
        </div>
      )}

      {failed && <span className="editorial-field__failed" role="alert">{failed}</span>}
    </section>
  );
}

/**
 * A proposed direction, against whatever it would replace.
 *
 * Shown the way a canon proposal is: what is there now, what is proposed, and
 * three ways out. Accepting writes it; nothing else does, whatever the autonomy
 * mode says, because this is the one thing an agent may not decide for itself.
 */
function Proposal({
  request, universeId, current, onAccept, onAsked,
}: {
  request: CanonRequest;
  universeId: string;
  current: { persistentGoal: string; guardrails: string[] };
  onAccept: (proposed: Partial<UniverseDirectionResponse>) => Promise<void>;
  onAsked: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [directing, setDirecting] = useState(false);
  const [note, setNote] = useState('');
  const [failed, setFailed] = useState<string | null>(null);

  const proposed = request.payload.proposed as unknown as {
    persistentGoal?: string; temporaryFocus?: string; guardrails?: string[];
  };
  const goal = proposed?.persistentGoal ?? '';
  const focus = proposed?.temporaryFocus ?? '';
  const rules = proposed?.guardrails ?? [];
  /** What this one was asked for, so a revision asks the same thing again. */
  const asked = Array.isArray(request.payload.fields) && request.payload.fields.length
    ? request.payload.fields
    : Object.keys(proposed ?? {});

  const settle = async (accept: boolean) => {
    setBusy(true);
    setFailed(null);
    try {
      // Only what it actually proposed. Sending an empty string for a field the
      // proposal left alone would overwrite it, since '' is a value.
      if (accept) {
        await onAccept({
          ...(goal ? { persistentGoal: goal } : {}),
          ...(focus ? { temporaryFocus: focus } : {}),
          ...(rules.length ? { guardrails: rules } : {}),
        });
      }
      await editorialApi.resolveCanonRequest(request.id, accept ? 'accepted' : 'rejected');
      onAsked();
    } catch (e) {
      setFailed(`Not settled: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  };

  return (
    <section className="editorial-band editorial-record__proposal">
      <h2 className="editorial-section-title">Proposed, not yet in force</h2>

      {goal && (
        <div className="editorial-proposal__pair">
          <h3 className="editorial-proposal__heading">Standing direction</h3>
          {current.persistentGoal && (
            <p className="editorial-direction__absent">Now: {current.persistentGoal}</p>
          )}
          <p className="editorial-direction__prose">{goal}</p>
        </div>
      )}

      {focus && (
        <div className="editorial-proposal__pair">
          <h3 className="editorial-proposal__heading">Current focus</h3>
          <p className="editorial-direction__prose">{focus}</p>
        </div>
      )}

      {rules.length > 0 && (
        <div className="editorial-proposal__pair">
          <h3 className="editorial-proposal__heading">Guardrails</h3>
          {current.guardrails.length > 0 && (
            <>
              {/* What accepting would take away. The proposal replaces the whole
                  set, and showing only the new list made five hand-written
                  rules disappear on one click with nothing to compare. */}
              <p className="editorial-direction__absent">
                {`These ${current.guardrails.length} would be replaced:`}
              </p>
              <ol className="editorial-rules">
                {current.guardrails.map((rule) => (
                  <li className="editorial-rule" key={`now-${rule}`}>
                    <span className="editorial-rule__text editorial-rule__text--replaced">{rule}</span>
                  </li>
                ))}
              </ol>
              <p className="editorial-direction__absent">By these:</p>
            </>
          )}
          <ol className="editorial-rules">
            {rules.map((rule) => (
              <li className="editorial-rule" key={rule}>
                <span className="editorial-rule__text">{rule}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {directing ? (
        <div className="editorial-field__editor">
          <label className="editorial-field__hint" htmlFor="direction-revision">
            What to change. It reads the universe again with this in hand.
          </label>
          <textarea
            id="direction-revision"
            className="editorial-field__input"
            rows={3}
            value={note}
            autoFocus
            placeholder="Less about tone, more about what must never be settled."
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setDirecting(false); }}
          />
          <div className="editorial-field__actions">
            <button
              type="button"
              className="editorial-button editorial-button--secondary"
              disabled={busy || !note.trim()}
              onClick={async () => {
                setBusy(true);
                setFailed(null);
                try {
                  await editorialApi.resolveCanonRequest(request.id, 'rejected');
                  await editorialApi.askForDirection(universeId, asked, note.trim());
                  setDirecting(false);
                  setNote('');
                  onAsked();
                } catch (e) {
                  setFailed(`Not asked: ${e instanceof Error ? e.message : String(e)}`);
                } finally { setBusy(false); }
              }}
            >
              {busy ? 'Asking…' : 'Try again'}
            </button>
            <button type="button" className="editorial-link" onClick={() => setDirecting(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="editorial-field__actions">
          <button
            type="button"
            className="editorial-button editorial-button--secondary"
            disabled={busy}
            onClick={() => settle(true)}
          >
            {busy ? 'Working…' : 'Put it in force'}
          </button>
          <button type="button" className="editorial-link" disabled={busy} onClick={() => setDirecting(true)}>
            Ask for a revision
          </button>
          <button
            type="button"
            className="editorial-link editorial-link--discard"
            disabled={busy}
            onClick={() => settle(false)}
          >
            Discard it
          </button>
        </div>
      )}

      {failed && <span className="editorial-field__failed" role="alert">{failed}</span>}
    </section>
  );
}

/**
 * What the dashboard harness drafted for this universe and is waiting on.
 *
 * Every other proposal is shown where it belongs -- a character's on the
 * character. These are the harness's own kinds of draft, which belong to no
 * one surface, and until cutover they were reviewed on a legacy page of their
 * own. A draft that failed its consistency gate says what failed it: "rejected"
 * alone tells an author nothing about what to change.
 */
function HarnessDrafts({ universeId }: { universeId: string }) {
  const drafts = useAsync((signal) => editorialApi.listHarnessDrafts(universeId, signal), [universeId]);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const rows = drafts.data ?? [];

  const act = async (row: CanonRequest, accept: boolean) => {
    setBusy(row.id);
    setFailed(null);
    try {
      if (accept) await editorialApi.promoteDraft(row.id);
      else await editorialApi.resolveCanonRequest(row.id, 'rejected');
      drafts.retry();
    } catch (e) {
      setFailed(`${accept ? 'Not accepted' : 'Not refused'}: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(null); }
  };

  return (
    <section className="editorial-band">
      <div className="editorial-section-header">
        <h2 className="editorial-section-title">Harness drafts</h2>
      </div>
      {drafts.status === 'error' ? (
        <ErrorState title="Could not read the harness drafts" error={drafts.error} onRetry={drafts.retry} />
      ) : rows.length === 0 ? (
        <p className="editorial-rail__note">
          {drafts.status === 'loading' ? 'Reading the queue…' : 'Nothing from the harness is waiting. Accepting one writes it into canon.'}
        </p>
      ) : (
        <ul className="editorial-placelist">
          {rows.map((row) => {
            const violations = row.gateResult?.violations ?? [];
            return (
              <li key={row.id} className="editorial-placelist__item">
                <span className="editorial-placelist__name">{row.artifactType.replace(/_/g, ' ')}</span>
                <span className="editorial-placelist__meta">
                  {[row.modelName, row.dashboardTaskId ? `task ${row.dashboardTaskId}` : null,
                    row.createdAt ? new Date(row.createdAt).toLocaleDateString() : null].filter(Boolean).join(' · ')}
                  {row.gateResult?.ok === false && ` · failed its gate: ${violations.slice(0, 2).map((v) => v.message ?? v.code).join('; ')}`}
                </span>
                <button type="button" className="editorial-button editorial-button--secondary" disabled={busy === row.id}
                  onClick={() => void act(row, true)}>{busy === row.id ? 'Working…' : 'Accept into canon'}</button>
                <button type="button" className="editorial-link editorial-link--muted" disabled={busy === row.id}
                  onClick={() => void act(row, false)}>Refuse</button>
              </li>
            );
          })}
        </ul>
      )}
      {failed && <span className="editorial-field__failed" role="alert">{failed}</span>}
    </section>
  );
}

export default function Direction() {
  const { id: universeId = '' } = useParams();
  // The head carries the universe, like every other surface in this nav,
  // so the page has to know which universe it is on.
  const universe = useAsync((sig) => editorialApi.getUniverse(universeId, sig), [universeId]);
  const loaded = useAsync((signal) => editorialApi.getDirection(universeId, signal), [universeId]);
  const proposals = useAsync(
    (signal) => editorialApi.listDirectionRequests(universeId, signal), [universeId],
  );
  // Which fields are in flight, not just one: asking for the whole page is
  // asking for all three, and only the sections actually being asked about
  // should say so.
  const [askingFor, setAskingFor] = useState<string[]>([]);
  const [askFailed, setAskFailed] = useState<string | null>(null);
  useRefreshWhile((proposals.data ?? []).some((r) => !r.payload?.proposed), proposals.retry);
  // Polling only looks again while something already fetched is unanswered,
  // so anything a thread files after that fetch is in neither. The thread
  // says when it files; this is the page hearing it.
  useRefreshOnFiled(proposals.retry);

  if (loaded.status === 'loading') {
    return <Surface name="direction"><LoadingState label="Reading the direction…" /></Surface>;
  }
  if (loaded.status === 'error') {
    return (
      <Surface name="direction">
        <ErrorState title="Could not load the direction" error={loaded.error} onRetry={loaded.retry} />
      </Surface>
    );
  }

  const { persistentGoal, temporaryFocus, guardrails, autonomyMode } = loaded.data;

  const save = async (patch: Partial<UniverseDirectionResponse>) => {
    await editorialApi.saveDirection(universeId, patch);
    loaded.retry();
  };

  /** Ask for one field, from the section that owns it. */
  const ask = async (fields: string[], note?: string) => {
    setAskingFor(fields);
    setAskFailed(null);
    try {
      await editorialApi.askForDirection(universeId, fields, note || undefined);
      proposals.retry();
    } catch (e) {
      setAskFailed(`Not asked: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setAskingFor([]); }
  };

  // A proposal with no goal and no rules is not a proposal. Rendered as one it
  // showed an empty band whose "Put it in force" wrote an empty direction over
  // a written one, because the PATCH coalesces on null and '' is not null.
  const answered = (proposals.data ?? []).filter((r) => {
    const p = r.payload?.proposed as unknown as {
      persistentGoal?: string; temporaryFocus?: string; guardrails?: string[];
    };
    return Boolean(p)
      && Boolean(p.persistentGoal?.trim() || p.temporaryFocus?.trim() || p.guardrails?.length);
  });
  const ready = answered[0];
  const waiting = (proposals.data ?? []).some((r) => !r.payload?.proposed);

  return (
    <Surface name="direction">
      <SurfaceMasthead
        title={universe.data?.title ?? 'Direction'}
        action={waiting ? (
          <span className="editorial-field__drafting">Reading the universe…</span>
        ) : (
          // The whole page at once. The per-section controls ask about one
          // field; this asks what the universe is for from nothing, which is
          // the useful thing on a universe where none of it is written.
          <Collaborate
            variant="button"
            about={{ kind: 'universe', id: universeId }}
            label={askingFor.length === 3 ? 'Asking…' : 'Collaborate'}
            disabled={askingFor.length > 0}
            onAsk={(brief) => ask(['persistentGoal', 'temporaryFocus', 'guardrails'], brief)}
          />
        )}
        standfirst={'Everything on this page is read by an agent before it writes anything. '
          + 'The direction and the focus tell it what this universe is for; the guardrails '
          + 'are what it may not do.'}
      />

      {askFailed && <span className="editorial-field__failed" role="alert">{askFailed}</span>}

      {ready && (
        <Proposal
          request={ready}
          universeId={universeId}
          current={{ persistentGoal, guardrails }}
          onAccept={(next) => save(next)}
          onAsked={proposals.retry}
        />
      )}

      <Field
        label="Standing direction"
        hint="The through-line this universe is always working toward. It rarely changes."
        value={persistentGoal}
        placeholder="What this universe is always working toward."
        onSave={(next) => save({ persistentGoal: next })}
        about={{ kind: 'universe', id: universeId }}
        onCollaborate={(note) => ask(['persistentGoal'], note)}
        asking={askingFor.includes('persistentGoal')}
      />

      <Field
        label="Current focus"
        hint="What matters right now. Change this often; the standing direction rarely."
        value={temporaryFocus}
        placeholder="What matters right now."
        onSave={(next) => save({ temporaryFocus: next })}
        about={{ kind: 'universe', id: universeId }}
        onCollaborate={(note) => ask(['temporaryFocus'], note)}
        asking={askingFor.includes('temporaryFocus')}
      />

      <Guardrails
        rules={guardrails}
        onSave={(next) => save({ guardrails: next })}
        about={{ kind: 'universe', id: universeId }}
        onCollaborate={(note) => ask(['guardrails'], note)}
        asking={askingFor.includes('guardrails')}
      />

      <Autonomy mode={autonomyMode} onChange={(next) => save({ autonomyMode: next })} />

      <HarnessDrafts universeId={universeId} />
    </Surface>
  );
}
