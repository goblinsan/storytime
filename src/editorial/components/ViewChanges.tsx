import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { changeKey, isTieChange, type ViewChange, type ViewFieldChange } from '../api';
import { viewPath } from '../paths';
import type { Kept } from '../viewThread';
import ProseDiff from './ProseDiff';

/**
 * What an answer would change, before anything does (docs/story-shaping-plan.md,
 * step 2). A heading says how many and to what; each change says where it
 * lands, and shows what it changes there: a field rewritten as its difference,
 * cut to the words around each change (the whole new text on request), a field
 * filled from empty as its new text, a tie as who it ties. All are checked and
 * kept in one tap; a lone change needs no box at all. A change to a protected
 * record starts unchecked and is marked; checking it changes the record anyway,
 * and the button says so. A field changed since the answer cannot be checked.
 *
 * Once kept, each change says what became of it (kept, not kept, undone), from
 * what the keep recorded, so the list tells the truth after a reload; the note
 * names what was kept, with Undo, and after Undo, Keep them again.
 */

interface Props {
  universeId: string;
  changes: ViewChange[];
  kept?: Kept;
  busy: boolean;
  error?: string | null;
  onKeep: (chosen: ViewChange[]) => void;
  onUndo: () => void;
}

/** Unchanged words kept on each side of a change. */
const AROUND = 8;

const already = (c: ViewChange) => isTieChange(c) && Boolean(c.already);
const stale = (c: ViewChange) => !isTieChange(c) && Boolean(c.stale);
const guarded = (c: ViewChange) => !isTieChange(c) && Boolean(c.protected);
/** Listed first what will be kept, then what starts unchecked, then what cannot be. */
const rank = (c: ViewChange) => (already(c) || stale(c) ? 2 : guarded(c) ? 1 : 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/**
 * Where a kept change can be read: its record's own page. A beat and an act added are read on their story's page
 * (the drawing and the plan are there); a plan's own words have no page to go to, so they are named and not linked.
 */
const pageOf = (universeId: string, c: ViewFieldChange): string | null => {
  if (c.kind === 'beat') return viewPath(universeId, 'story', c.id.slice(0, c.id.lastIndexOf(':')));
  if (c.kind === 'newact') return c.adding ? viewPath(universeId, 'story', c.adding.story.replace(/^story:/, '')) : null;
  if (c.kind === 'arc' || c.kind === 'act') return null;
  return viewPath(universeId, c.kind, c.id);
};

export default function ViewChanges({ universeId, changes, kept, busy, error, onKeep, onUndo }: Props) {
  const base = useId();
  const note = useRef<HTMLParagraphElement>(null);
  const was = useRef(kept);
  const order = useMemo(() => changes.map((_, i) => i).sort((a, b) => rank(changes[a]) - rank(changes[b])), [changes]);
  // A protected record is changed only when the author checks it themselves.
  const [unchecked, setUnchecked] = useState<Set<number>>(() => new Set(changes.flatMap((c, i) => (guarded(c) ? [i] : []))));
  const [whole, setWhole] = useState<Set<number>>(() => new Set());
  const keepable = (c: ViewChange) => !already(c) && !stale(c);
  const chosen = changes.filter((c, i) => keepable(c) && !unchecked.has(i));
  const overProtection = chosen.filter(guarded).length;
  const lone = changes.length === 1 && keepable(changes[0]) && !guarded(changes[0]);
  const keptKeys = new Set(kept?.keys ?? []);
  // A keep from before keeps recorded which changes it took (Desk 0.2.6) says only how many.
  const keysKnown = Array.isArray(kept?.keys);
  const flip = (set: Set<number>, i: number) => { const next = new Set(set); if (next.has(i)) next.delete(i); else next.add(i); return next; };

  // Keeping or undoing moves the keyboard to the note that says what happened (not on the way in).
  useEffect(() => {
    if (kept && (kept.id !== was.current?.id || kept.undone !== was.current?.undone)) note.current?.focus();
    was.current = kept;
  }, [kept]);

  const by = new Map<string, number>();
  let ties = 0;
  for (const c of changes) {
    if (isTieChange(c)) ties += 1;
    else by.set(c.name, (by.get(c.name) ?? 0) + 1);
  }
  const tally = [...[...by].map(([name, n]) => `${n} to ${name}`), ...(ties ? [plural(ties, 'new tie')] : [])].join(', ');
  const keptWhat = changes.filter((c) => keptKeys.has(changeKey(c)));

  return (
    <section className="uv-changes" aria-labelledby={`${base}-title`}>
      <h3 id={`${base}-title`} className="uv-changes__title">{kept ? plural(changes.length, 'change') : `${plural(changes.length, 'change')} to keep`}</h3>
      <p className="uv-changes__tally">{tally}</p>
      <ul className="uv-changes__list">
        {order.map((i) => {
          const c = changes[i];
          const box = `${base}-${i}`;
          const texts = `${base}-${i}-texts`;
          const isKept = keptKeys.has(changeKey(c));
          const off = kept ? (keysKnown ? !isKept : false) || Boolean(kept.undone) : !keepable(c) || unchecked.has(i);
          const where = isTieChange(c)
            ? <><span className="uv-change__name">{c.from.name}</span>, {c.words} <span className="uv-change__name">{c.to.name}</span></>
            : <><span className="uv-change__name">{c.name}</span> <span className="uv-change__field">{c.label}</span></>;
          return (
            <li key={i} className={off ? 'uv-change uv-change--off' : 'uv-change'}>
              {kept ? (
                keysKnown ? <span className="uv-change__state">{!isKept ? 'Not kept' : kept.undone ? 'Undone' : 'Kept'}</span> : null
              ) : lone ? null : (
                <input id={box} type="checkbox" checked={keepable(c) && !unchecked.has(i)} disabled={!keepable(c) || busy}
                  aria-describedby={texts} onChange={() => setUnchecked((u) => flip(u, i))} />
              )}
              {kept || lone ? <span className="uv-change__where">{where}</span> : <label htmlFor={box} className="uv-change__where">{where}</label>}
              {guarded(c) && !kept && (
                <span className={unchecked.has(i) ? 'uv-change__guard' : 'uv-change__guard uv-change__guard--over'}>
                  {unchecked.has(i) ? 'Protected: check it to change it anyway' : 'This changes a protected record'}
                </span>
              )}
              {stale(c) && !kept && <span className="uv-change__guard">Changed since this answer: ask again to change it from what it says now</span>}
              {already(c) && !kept && <span className="uv-change__aside">Already recorded</span>}
              <div id={texts} className="uv-change__texts">
                {isTieChange(c) ? (
                  c.note ? <p className="uv-change__tienote">{c.note}</p> : null
                ) : c.before?.trim() ? (
                  <>
                    {c.kind === 'beat' ? (
                      // A beat moved from one chapter to another, or taken off its chapter: said whole, not as a difference of words.
                      <p className="uv-change__after">
                        {c.value ? `${c.value}, from ${c.before.replace(/^Chapter/, 'chapter')}.` : `Off its chapter (${c.before.replace(/^Chapter/, 'chapter')}): no chapter carries it.`}
                        {c.value && c.placing?.how ? ` Here: ${c.placing.how}` : ''}
                      </p>
                    ) : (
                      <>
                        {whole.has(i) ? <p className="uv-change__after">{c.value}</p> : <ProseDiff before={c.before} after={c.value} summary="many" context={AROUND} />}
                        <button type="button" className="editorial-link" onClick={() => setWhole((w) => flip(w, i))}>
                          {whole.has(i) ? 'Show what changes' : 'Show the whole new text'}
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <p className="uv-change__after">{c.value}</p>
                    {/* What it lands on, in the words of what it is: a beat with no chapter, an act that is new, a field that was empty. */}
                    <p className="uv-change__aside">
                      {c.kind === 'beat' ? `No chapter carries it yet.${c.placing?.how ? ` Here: ${c.placing.how}` : ''}`
                        : c.kind === 'newact' ? 'Adds an act to the plan, after its last. Its chapters are placed in it on the story\'s record.'
                          : 'Fills an empty field.'}
                    </p>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="uv-changes__foot">
        {error && <p className="uv-changes__error" role="alert">{error}</p>}
        {kept ? (
          <>
            <p ref={note} tabIndex={-1} className="uv-kept">
              {kept.undone
                ? `Undone.${kept.leftAsIs?.length ? ` Left as it is, because it changed again since: ${kept.leftAsIs.join('; ')}.` : ''}`
                : (
                  <>
                    Kept:{' '}
                    {keptWhat.length ? keptWhat.map((c, n) => (
                      <span key={changeKey(c)}>
                        {n > 0 ? ', ' : ''}
                        {isTieChange(c)
                          ? <>a tie between <Link className="editorial-link" to={viewPath(universeId, c.from.kind, c.from.id)}>{c.from.name}</Link> and <Link className="editorial-link" to={viewPath(universeId, c.to.kind, c.to.id)}>{c.to.name}</Link></>
                          : <>{pageOf(universeId, c) ? <Link className="editorial-link" to={pageOf(universeId, c) as string}>{c.name}</Link> : c.name} ({c.label.toLowerCase()})</>}
                      </span>
                    )) : plural(kept.count, 'change')}.
                  </>
                )}
            </p>
            {kept.undone
              ? <button type="button" className="editorial-button editorial-button--ghost" aria-disabled={busy} onClick={() => { if (!busy) onKeep(keptWhat); }}>Keep them again</button>
              : <button type="button" className="editorial-button editorial-button--ghost" aria-disabled={busy} onClick={() => { if (!busy) onUndo(); }}>{busy ? 'Undoing…' : 'Undo'}</button>}
          </>
        ) : (
          <button type="button" className="editorial-button" disabled={!chosen.length} aria-disabled={busy}
            onClick={() => { if (!busy && chosen.length) onKeep(chosen); }}>
            {busy ? 'Keeping…' : lone ? 'Keep this change' : `Keep ${plural(chosen.length, 'change')}${overProtection ? `, ${overProtection} protected` : ''}`}
          </button>
        )}
      </div>
    </section>
  );
}
