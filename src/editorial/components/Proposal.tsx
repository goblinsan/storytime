import { useId, useState, type ReactNode } from 'react';
import { editorialApi, type CanonRequest } from '../api';
import ProseDiff from './ProseDiff';
import { mergeProse, settle, type Choice, type Merged } from '../proseMerge';

/**
 * What an agent proposed, and the three things you can do about it.
 *
 * Five surfaces rendered this block and every one of them offered two:
 * put it in force, or refuse. Refusing throws the work away and tells whoever
 * wrote it nothing, so the only way to get a different answer was to ask again
 * from scratch and hope -- and the same objection came back, because nothing
 * had carried the objection.
 *
 * The cast has had the third one all along. `reviseCanonRequest` hands the
 * agent back its own proposal along with what was wrong with it, so the next
 * pass is a revision rather than a fresh guess. It was written once, on one
 * surface, and four later surfaces copied the two-button block beside it
 * without it.
 */
export default function Proposal({
  request, labelFor, orderedKeys, render, acceptLabel, acceptedMessage, readCurrent, onAccept, onChanged, onSaid,
}: {
  /**
   * The record's fields as they stand now. Given, a revision is put in force
   * as what it changed, laid onto the text as it is: a proposal written
   * before a fix was put in force no longer writes over the fix. Where both
   * changed the same paragraph, the author chooses.
   */
  readCurrent?: () => Promise<Record<string, string>>;
  /**
   * Draws the proposal's body, for a proposal that is not a set of fields --
   * a work's proposed parts. Everything else about it (revise, refuse, the
   * accept flow) stays shared: a proposal block that was copied to change
   * only its body is how the revise answer went missing the first time.
   */
  render?: (proposed: Record<string, string | string[]>) => ReactNode;
  /** What accepting it is called, when "Put it in force" is not what it does. */
  acceptLabel?: string;
  /** What to say once it is accepted. */
  acceptedMessage?: string;
  request: CanonRequest;
  /** A field's key as the record's own reader would see it. */
  labelFor: (key: string) => string;
  /**
   * Keys whose lists are sequences -- an arc's beats -- and so are proposed
   * as numbered lists. Every other list is proposed as a plain one.
   */
  orderedKeys?: string[];
  /** Put the proposed fields into the record. */
  onAccept: (proposed: Record<string, string | string[]>) => Promise<void>;
  onChanged: () => void;
  onSaid: (s: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [revising, setRevising] = useState(false);
  const [note, setNote] = useState('');
  // Long texts -- a revised chapter -- start folded to their opening. Five of
  // them in full made a page sixty thousand pixels tall to review.
  const [unfolded, setUnfolded] = useState<Record<string, boolean>>({});
  const LONG = 1500;
  // Where the proposal and the text as it stands changed the same paragraph,
  // by field, with the author's choice for each.
  const [contested, setContested] = useState<Record<string, { merged: Merged; choices: Choice[] }> | null>(null);
  const choiceName = useId();

  const proposed = (request.payload as {
    proposed?: Record<string, string | string[]>;
  }).proposed ?? {};
  // What a revision was given to revise, when it was kept with it.
  const before = (request.payload as { before?: Record<string, string> }).before ?? {};

  /**
   * Put it in force: as it came when nothing changed since, or laid onto
   * what stands now. A field both sides changed in the same place waits on
   * the author's choice; the rest is applied once every choice is made.
   */
  const putInForce = async (settled?: Record<string, string>) => {
    setBusy(true);
    try {
      const values: Record<string, string | string[]> = { ...proposed, ...(settled ?? {}) };
      let kept = 0;
      if (readCurrent && !settled) {
        const current = await readCurrent();
        const open: Record<string, { merged: Merged; choices: Choice[] }> = {};
        for (const [key, was] of Object.entries(before)) {
          const want = proposed[key];
          const now = current[key];
          if (typeof want !== 'string' || typeof now !== 'string' || !was.trim() || now === was) continue;
          const merged = mergeProse(was, now, want);
          if (merged.conflicts.length) open[key] = { merged, choices: merged.conflicts.map(() => 'current' as const) };
          else { values[key] = settle(merged, []); kept += merged.kept; }
        }
        if (Object.keys(open).length) { setContested(open); return; }
      }
      await onAccept(values);
      await editorialApi.resolveCanonRequest(request.id, 'accepted');
      setContested(null);
      onSaid(kept
        ? `Put in force, keeping ${kept === 1 ? 'a change' : `${kept} changes`} made since it was written.`
        : acceptedMessage ?? 'Put in force.');
      onChanged();
    } catch (e) {
      onSaid(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  };

  return (
    <article className="editorial-placeproposal">
{render ? render(proposed) : (
            <dl className="editorial-placeproposal__fields">
        {Object.entries(proposed).map(([key, value]) => (
          <div key={key}>
            <dt>{labelFor(key)}</dt>
            {/* A list is proposed as a list. Joined with dots, sixteen beats
                became one 4,000-character paragraph -- the shape they were
                meant to replace -- and "Put it in force" asked you to accept
                something you could not read as beats. */}
            <dd>
              {Array.isArray(value) ? (
                orderedKeys?.includes(key) ? (
                  <ol className="editorial-placeproposal__list editorial-placeproposal__list--ordered">
                    {value.map((v, i) => <li key={`${i}-${v}`}>{v}</li>)}
                  </ol>
                ) : (
                  <ul className="editorial-placeproposal__list">
                    {value.map((v, i) => <li key={`${i}-${v}`}>{v}</li>)}
                  </ul>
                )
              ) : typeof before[key] === 'string' && before[key].trim() && before[key] !== value ? (
                // A revision: what it changed, by default, and all of it on request.
                <>
                  {unfolded[key] ? value : <ProseDiff before={before[key]} after={value} />}
                  <button
                    type="button"
                    className="editorial-link"
                    aria-expanded={Boolean(unfolded[key])}
                    onClick={() => setUnfolded((u) => ({ ...u, [key]: !u[key] }))}
                  >
                    {unfolded[key]
                      ? 'Show what changed'
                      : `Read all of it, ${value.trim().split(/\s+/).length.toLocaleString()} words`}
                  </button>
                </>
              ) : value.length > LONG ? (
                <>
                  <div className={unfolded[key] ? undefined : 'editorial-placeproposal__folded'}>{value}</div>
                  <button
                    type="button"
                    className="editorial-link"
                    aria-expanded={Boolean(unfolded[key])}
                    onClick={() => setUnfolded((u) => ({ ...u, [key]: !u[key] }))}
                  >
                    {unfolded[key]
                      ? 'Fold it'
                      : `Read all of it, ${value.trim().split(/\s+/).length.toLocaleString()} words`}
                  </button>
                </>
              ) : value}
            </dd>
          </div>
        ))}
      </dl>
      )}

      {revising ? (
        <div className="editorial-drawn__revise">
          <label className="editorial-drawn__label" htmlFor={`revise-${request.id}`}>
            {'What is wrong with it? The agent is sent this proposal back along with '
              + 'what you say, so the next pass answers you rather than guessing again.'}
          </label>
          <textarea
            id={`revise-${request.id}`}
            className="editorial-field__input"
            rows={3}
            value={note}
            autoFocus
            placeholder="Too grand. They are a small operation and should sound like one."
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setRevising(false); }}
          />
          <div className="editorial-field__actions">
            <button
              type="button"
              className="editorial-button editorial-button--secondary"
              disabled={busy || !note.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  await editorialApi.reviseCanonRequest(request, note.trim());
                  setRevising(false);
                  setNote('');
                  onSaid('Asked again, with what you said. The next pass arrives here.');
                  onChanged();
                } catch (e) {
                  onSaid(`Not asked: ${e instanceof Error ? e.message : String(e)}`);
                } finally { setBusy(false); }
              }}
            >
              {busy ? 'Asking…' : 'Ask again'}
            </button>
            <button type="button" className="editorial-link" onClick={() => setRevising(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : contested ? (
        <div className="editorial-placeproposal__contested">
          {Object.entries(contested).map(([key, { merged, choices }]) => (
            <div key={key}>
              <p className="editorial-placeproposal__contested-note">
                {`${labelFor(key)} was changed since this was written, in ${merged.conflicts.length === 1
                  ? 'a place this also changes' : `${merged.conflicts.length} places this also changes`}. `}
                Choose which to keep in each; everything else is laid on as proposed.
              </p>
              {merged.conflicts.map((conflict, n) => (
                <div key={`${key}-${n}`} className="editorial-placeproposal__conflict" role="group" aria-label={`Place ${n + 1}`}>
                  {([['current', 'As it stands now', conflict.current], ['proposed', 'As proposed', conflict.proposed]] as const).map(([choice, name, paragraphs]) => (
                    <label key={choice} className="editorial-placeproposal__side">
                      <input
                        type="radio"
                        name={`${choiceName}-${key}-${n}`}
                        checked={choices[n] === choice}
                        onChange={() => setContested((c) => c && ({
                          ...c, [key]: { merged, choices: choices.map((was, i) => (i === n ? choice : was)) },
                        }))}
                      />
                      <span className="editorial-placeproposal__side-name">{name}</span>
                      <span className="editorial-placeproposal__side-text">
                        {paragraphs.length ? paragraphs.join('\n\n') : '(nothing: the paragraph is removed)'}
                      </span>
                    </label>
                  ))}
                </div>
              ))}
            </div>
          ))}
          <div className="editorial-field__actions">
            <button
              type="button"
              className="editorial-button editorial-button--secondary"
              disabled={busy}
              onClick={() => void putInForce(Object.fromEntries(
                Object.entries(contested).map(([key, { merged, choices }]) => [key, settle(merged, choices)]),
              ))}
            >
              {busy ? 'Saving…' : 'Put it in force as chosen'}
            </button>
            <button type="button" className="editorial-link" onClick={() => setContested(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="editorial-field__actions">
          <button
            type="button"
            className="editorial-button editorial-button--secondary"
            disabled={busy}
            onClick={() => void putInForce()}
          >
            {acceptLabel ?? 'Put it in force'}
          </button>
          {/* Between keeping it and throwing it away. Refusing is the only
              other answer this block used to have, and it is the one that
              loses the work AND the reason. */}
          <button type="button" className="editorial-link" onClick={() => setRevising(true)}>
            Ask for a revision
          </button>
          <button
            type="button"
            className="editorial-link editorial-link--discard"
            disabled={busy}
            onClick={async () => {
              await editorialApi.resolveCanonRequest(request.id, 'rejected');
              onChanged();
            }}
          >
            Refuse
          </button>
        </div>
      )}
    </article>
  );
}
