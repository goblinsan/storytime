import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { isTieChange, type ViewChange } from '../api';
import { viewPath } from '../paths';
import type { Kept } from '../viewThread';
import ProseDiff from './ProseDiff';

/**
 * What an answer would change, before anything does (docs/story-shaping-plan.md,
 * step 2): each change where it lands (the record and the field, or the tie),
 * and what it changes there: a field rewritten is shown as its difference, the
 * words taken out struck and the new ones marked (the whole new text on
 * request), and a field filled from empty as its new text. All are ticked; the author unticks
 * what they do not want and keeps the rest in one tap. A change to a protected
 * record starts unticked, and says so: ticking it changes the record anyway.
 * A tie already recorded is shown and cannot be ticked. Once kept, a note says
 * so, with Undo.
 */

interface Props {
  universeId: string;
  changes: ViewChange[];
  kept?: Kept;
  busy: boolean;
  onKeep: (chosen: ViewChange[]) => void;
  onUndo: () => void;
}

const blocked = (c: ViewChange) => isTieChange(c) && Boolean(c.already);

export default function ViewChanges({ universeId, changes, kept, busy, onKeep, onUndo }: Props) {
  const base = useId();
  // A protected record is changed only when the author ticks it themselves.
  const [unticked, setUnticked] = useState<Set<number>>(() => new Set(changes.flatMap((c, i) => (!isTieChange(c) && c.protected ? [i] : []))));
  const [whole, setWhole] = useState<Set<number>>(() => new Set());
  const chosen = changes.filter((c, i) => !blocked(c) && !unticked.has(i));
  const flip = (set: Set<number>, i: number) => { const next = new Set(set); if (next.has(i)) next.delete(i); else next.add(i); return next; };

  return (
    <div className="uv-changes">
      <span className="uv-answer__label">{kept ? 'Changes' : 'Changes to keep'}</span>
      <ul className="uv-changes__list">
        {changes.map((c, i) => {
          const box = `${base}-${i}`;
          return (
            <li key={i} className="uv-change">
              <input
                id={box}
                type="checkbox"
                checked={!blocked(c) && !unticked.has(i)}
                disabled={blocked(c) || Boolean(kept) || busy}
                onChange={() => setUnticked((u) => flip(u, i))}
              />
              {isTieChange(c) ? (
                <label htmlFor={box} className="uv-change__where">
                  A new tie: <Link className="editorial-link" to={viewPath(universeId, c.from.kind, c.from.id)}>{c.from.name}</Link>
                  {' '}{c.words}{' '}
                  <Link className="editorial-link" to={viewPath(universeId, c.to.kind, c.to.id)}>{c.to.name}</Link>
                  {c.note ? `, ${c.note}` : ''}
                  {c.already && <span className="uv-change__note"> (already recorded)</span>}
                </label>
              ) : (
                <>
                  <label htmlFor={box} className="uv-change__where">
                    <Link className="editorial-link" to={viewPath(universeId, c.kind, c.id)}>{c.name}</Link>: {c.label}
                    {c.protected && <span className="uv-change__note"> (protected: tick it to change it anyway)</span>}
                  </label>
                  <div className="uv-change__texts">
                    {c.before?.trim() && !whole.has(i)
                      ? <ProseDiff before={c.before} after={c.value} />
                      : <p className="uv-change__after">{c.value}</p>}
                    {c.before?.trim()
                      ? (
                        <button type="button" className="editorial-link" aria-expanded={whole.has(i)} onClick={() => setWhole((w) => flip(w, i))}>
                          {whole.has(i) ? 'Show what changes' : 'Show the new text whole'}
                        </button>
                      )
                      : <p className="uv-change__note">Fills an empty field.</p>}
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <div className="uv-changes__foot">
        {kept ? (
          <>
            <p className="uv-kept" role="status">
              {kept.undone
                ? `Undone.${kept.leftAsIs?.length ? ` Left as it is, because it changed again since: ${kept.leftAsIs.join('; ')}.` : ''}`
                : `Kept ${kept.count} ${kept.count === 1 ? 'change' : 'changes'}.`}
            </p>
            {!kept.undone && <button type="button" className="editorial-button editorial-button--ghost" disabled={busy} onClick={onUndo}>Undo</button>}
          </>
        ) : (
          <button type="button" className="editorial-button" disabled={!chosen.length || busy} onClick={() => onKeep(chosen)}>
            {busy ? 'Keeping…' : `Keep ${chosen.length} ${chosen.length === 1 ? 'change' : 'changes'}`}
          </button>
        )}
      </div>
    </div>
  );
}
