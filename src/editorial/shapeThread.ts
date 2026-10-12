import type { ShapeFocus, ShapeOptionSet } from './api';

/**
 * A Shape conversation (docs/story-shaping-intent.md), kept in this browser
 * per story so it is there when the author comes back. What the agent should
 * remember between sessions is an open question in the intent; this is the
 * trial's answer.
 */
export type Turn =
  | { role: 'author'; text: string; about?: string }
  | { role: 'agent'; text: string; options?: ShapeOptionSet | null; focus?: ShapeFocus }
  | { role: 'note'; text: string; undo?: boolean };

const THREAD_KEPT = 60;
const threadKey = (storyId: string) => `contesora.shape.thread.${storyId}`;

export function readThread(storyId: string): Turn[] {
  try {
    const raw = window.localStorage.getItem(threadKey(storyId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

export function keepThread(storyId: string, turns: Turn[]) {
  try { window.localStorage.setItem(threadKey(storyId), JSON.stringify(turns.slice(-THREAD_KEPT))); } catch { /* storage refused: the thread lives for this visit */ }
}

