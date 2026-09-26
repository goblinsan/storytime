import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { SIGNED_OUT, editorialApi, type AccountInfo } from './api';

/**
 * Who is signed in, fetched once per page load and shared.
 *
 * The shell is rebuilt on every navigation (it is keyed by the path), so
 * asking in the shell would ask on every click and flicker the account link.
 * Null means the operator's own instance, which has no accounts.
 */

/**
 * The public site is the build served from the root in production; the
 * operator's builds are the preview (under /storytime/) and the dev server.
 * Only the public build waits for the account before showing a page, so no
 * page asks for data the privacy notice has not yet been accepted for.
 */
// Contesora Desk serves its own build from the root too, and is the author's
// own instance, not the public site (desk/scripts/stage-server.mjs builds it
// with VITE_CONTESORA_TARGET=desk).
export const DESK_BUILD = import.meta.env.VITE_CONTESORA_TARGET === 'desk';
export const PUBLIC_BUILD = import.meta.env.PROD && import.meta.env.BASE_URL === '/'
  && import.meta.env.VITE_CONTESORA_TARGET !== 'desk';

type Known =
  | { known: true; account: AccountInfo | null; signedOut?: boolean; deleted?: number }
  | { known: false; account: null; signedOut?: undefined; deleted?: undefined };

let known: Known = { known: false, account: null };
let pending: Promise<AccountInfo | null> | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => known;

function load(): Promise<AccountInfo | null> {
  pending ??= editorialApi.getAccount().then(
    (answer) => {
      const account = answer === SIGNED_OUT ? null : answer;
      known = { known: true, account, signedOut: answer === SIGNED_OUT };
      listeners.forEach((listener) => listener());
      return account;
    },
    (error: unknown) => {
      pending = null;
      throw error;
    },
  );
  return pending;
}

/**
 * The account was just deleted. Cloudflare still has the person signed in, so
 * asking again would make a fresh, empty account and show the notice; the
 * shell shows what happened instead, until the page is loaded again.
 */
export function accountDeleted(universes: number): void {
  pending = null;
  known = { known: true, account: null, deleted: universes };
  listeners.forEach((listener) => listener());
}

/** Ask again: after accepting the notice. */
export function forgetAccount(): void {
  pending = null;
  known = { known: false, account: null };
  listeners.forEach((listener) => listener());
  void load().catch(() => undefined);
}

export function useAccount(): Known & { error: Error | null; refresh: () => void } {
  const state = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    if (!known.known) load().catch((e: unknown) => setError(e instanceof Error ? e : new Error(String(e))));
  }, []);
  const refresh = useCallback(() => { setError(null); forgetAccount(); }, []);
  return { ...state, error, refresh };
}
