import type { ViewAnswer, ViewRef } from './api';

/**
 * The one conversation in a universe's new view (docs/story-shaping-plan.md),
 * kept in this app per universe so it is there when the author comes back.
 * Each exchange records what was in view when it was asked.
 */
export type ViewTurn =
  // `pending` while an answer is on its way; `failed` when none came back (kept, to ask again).
  | { role: 'author'; text: string; about: ViewRef | null; pending?: boolean; failed?: boolean }
  | ({ role: 'agent'; about: ViewRef | null } & ViewAnswer);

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
    text: t.role === 'author' ? t.text : [t.written, t.new, t.options.length ? `Options: ${t.options.map((o) => o.label).join('; ')}` : '', t.ask].filter(Boolean).join('\n'),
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
