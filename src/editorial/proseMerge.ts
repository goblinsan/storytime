import { paragraphsOf } from './textDiff';

/**
 * Putting a proposal in force without writing over what came after it.
 *
 * A proposal carries the whole text as the agent returned it, written against
 * the text as it stood when it was asked for. Put in force as it came, it
 * replaced everything -- including three small fixes put in force in the
 * minutes since, which were written over by a pass that never saw them. So a
 * proposal is applied as what it changed: its paragraphs are compared with
 * the ones it was written against, and those changes are laid onto the text
 * as it stands now. A paragraph changed since, that the proposal leaves
 * alone, stays changed. A paragraph both changed is a conflict, and the
 * author chooses.
 */

/** One place both sides changed: what was there, what is there, what is proposed. */
export interface MergeConflict { base: string[]; current: string[]; proposed: string[] }

export type MergePart = { kind: 'text'; paragraphs: string[] } | { kind: 'conflict'; conflict: MergeConflict };

export interface Merged {
  parts: MergePart[];
  conflicts: MergeConflict[];
  /** How many places the text as it stands was changed since, and kept. */
  kept: number;
  /** How many places the proposal's own changes were laid on. */
  applied: number;
}

/** Where the two sequences agree, as pairs of indexes, in order. */
function matches(a: string[], b: string[]): Map<number, number> {
  const cols = b.length + 1;
  const table = new Uint32Array((a.length + 1) * cols);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * cols + j] = a[i] === b[j]
        ? table[(i + 1) * cols + j + 1] + 1
        : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
    }
  }
  const found = new Map<number, number>();
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { found.set(i, j); i += 1; j += 1; } else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) i += 1; else j += 1;
  }
  return found;
}

const sameList = (x: string[], y: string[]) => x.length === y.length && x.every((p, i) => p === y[i]);

/**
 * The three texts, paragraph by paragraph: the one the proposal was written
 * against, the one that stands now, and the proposal.
 */
export function mergeProse(base: string, current: string, proposed: string): Merged {
  const o = paragraphsOf(base);
  const a = paragraphsOf(current);
  const b = paragraphsOf(proposed);
  const inA = matches(o, a);
  const inB = matches(o, b);
  const parts: MergePart[] = [];
  const conflicts: MergeConflict[] = [];
  let kept = 0;
  let applied = 0;
  const text = (paragraphs: string[]) => {
    if (!paragraphs.length) return;
    const last = parts[parts.length - 1];
    if (last?.kind === 'text') last.paragraphs.push(...paragraphs); else parts.push({ kind: 'text', paragraphs: [...paragraphs] });
  };
  // Between one paragraph all three share and the next, what each side has.
  const region = (oRun: string[], aRun: string[], bRun: string[]) => {
    const aChanged = !sameList(oRun, aRun);
    const bChanged = !sameList(oRun, bRun);
    if (!aChanged && !bChanged) text(oRun);
    else if (!bChanged) { kept += 1; text(aRun); }
    else if (!aChanged) { applied += 1; text(bRun); }
    else if (sameList(aRun, bRun)) text(aRun);
    else {
      const conflict = { base: oRun, current: aRun, proposed: bRun };
      conflicts.push(conflict);
      parts.push({ kind: 'conflict', conflict });
    }
  };

  let i = 0;
  let ai = 0;
  let bi = 0;
  for (let k = 0; k <= o.length; k += 1) {
    const atEnd = k === o.length;
    const ak = atEnd ? a.length : inA.get(k);
    const bk = atEnd ? b.length : inB.get(k);
    // A paragraph only one side kept is part of the other side's change.
    if (ak === undefined || bk === undefined) continue;
    region(o.slice(i, k), a.slice(ai, ak), b.slice(bi, bk));
    if (!atEnd) text([o[k]]);
    i = k + 1; ai = ak + 1; bi = bk + 1;
  }
  return { parts, conflicts, kept, applied };
}

export type Choice = 'current' | 'proposed';

/** The merged text, each conflict settled the way it was chosen. */
export function settle(merged: Merged, choices: Choice[]): string {
  let n = 0;
  return merged.parts.flatMap((part) => (part.kind === 'text'
    ? part.paragraphs
    : (choices[n++] === 'proposed' ? part.conflict.proposed : part.conflict.current))).join('\n\n');
}
