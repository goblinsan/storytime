import type { ViewAnswer, ViewRef } from './api';

/**
 * The one conversation in a universe's new view (docs/story-shaping-plan.md),
 * kept in this app per universe so it is there when the author comes back.
 * Each exchange records what was in view when it was asked.
 */
/** What became of an answer's changes: which were kept (by changeKey, with what undoes them), or undone. */
export interface Kept { id: string; count: number; keys?: string[]; undone?: boolean; leftAsIs?: string[] }

export type ViewTurn =
  // `pending` while an answer is on its way; `failed` when none came back (kept, to ask again);
  // `option` when the author chose one of an answer's options rather than writing.
  | { role: 'author'; text: string; about: ViewRef | null; pending?: boolean; failed?: boolean; option?: { label: string; text: string } }
  // `chosen`: the labels of its options the author went with; `setAside` when the author left them open.
  | ({ role: 'agent'; about: ViewRef | null; kept?: Kept; chosen?: string[]; setAside?: boolean } & ViewAnswer);

/** Prose without the [kind:id] an agent may have written into it (answers kept before the server took them out). */
export const withoutIds = (text: string) => text.replace(/\s?\[([a-z_]+):([A-Za-z0-9_-]+)\]/g, '');

/** What the author said, as the agent is told it: a chosen option, in full. */
export const authorWords = (option: { label: string; text: string } | undefined, text: string) =>
  (option ? `Go with the option "${option.label}": ${option.text}` : text);

const KEPT = 100;
const key = (universeId: string) => `contesora.view.thread.${universeId}`;

export function readViewThread(universeId: string): ViewTurn[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key(universeId)) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    // A question still waiting when the page closed never got its answer.
    return parsed.map((t: ViewTurn) => (t.role === 'author' && t.pending ? { ...t, pending: false, failed: true } : t));
  } catch { return []; }
}

export function keepViewThread(universeId: string, turns: ViewTurn[]) {
  try { window.localStorage.setItem(key(universeId), JSON.stringify(turns.slice(-KEPT))); } catch { /* storage refused: the conversation lives for this visit */ }
}

/** What the agent is told of the conversation so far: its words, and what each exchange was about. */
export function threadForAgent(turns: ViewTurn[]) {
  return turns.filter((t) => !(t.role === 'author' && (t.pending || t.failed))).map((t) => ({
    role: t.role,
    about: t.about?.name,
    text: t.role === 'author' ? authorWords(t.option, t.text) : [
      t.written, t.new,
      t.options.length ? `Options${t.setAside ? ' (the author left these open: do not raise them again unless asked)' : ''}: ${t.options.map((o, n) => `${String.fromCharCode(65 + n)}. ${o.label}`).join('; ')}` : '',
      t.ask,
      t.changes?.length ? `Proposed ${t.changes.length} changes: ${t.kept ? (t.kept.undone ? 'kept, then undone' : 'kept') : 'not kept'}` : '',
    ].filter(Boolean).join('\n'),
  }));
}

const LAST = 'contesora.view.last';
/** What was last in view in each universe, so opening the view lands there. */
export function lastInView(universeId: string): { kind: string; id: string } | null {
  try {
    const last = JSON.parse(window.localStorage.getItem(LAST) ?? '{}')?.[universeId];
    return last && typeof last.kind === 'string' && typeof last.id === 'string' ? last : null;
  } catch { return null; }
}
export function rememberInView(universeId: string, item: { kind: string; id: string } | null) {
  try {
    const all = JSON.parse(window.localStorage.getItem(LAST) ?? '{}') ?? {};
    window.localStorage.setItem(LAST, JSON.stringify({ ...all, [universeId]: item }));
  } catch { /* not kept */ }
}
/**
 * Where the view of the universe itself goes. Arriving, it goes back to what was
 * in view last; when the author chose the universe as a whole, it stays, and the
 * whole is what is remembered, so coming back lands there too.
 */
export function landOn(universeId: string, choseWhole: boolean): { kind: string; id: string } | null {
  if (choseWhole) {
    rememberInView(universeId, null);
    return null;
  }
  return lastInView(universeId);
}

const UNIVERSE = 'contesora.view.universe';
/** The universe the new view was last open on, so that opening Contesora lands in it (pages/Home.tsx). */
export function lastUniverse(): string | null {
  try { return window.localStorage.getItem(UNIVERSE); } catch { return null; }
}
export function rememberUniverse(universeId: string) {
  try { window.localStorage.setItem(UNIVERSE, universeId); } catch { /* not kept */ }
}
