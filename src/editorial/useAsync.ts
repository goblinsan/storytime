import { useCallback, useEffect, useRef, useState } from 'react';

export type AsyncState<T> =
  | { status: 'loading'; data: null; error: null }
  | { status: 'ready'; data: T; error: null }
  | { status: 'error'; data: null; error: Error };

/**
 * Load once per key, with cancellation and an explicit retry.
 *
 * Surfaces must be able to tell "empty" from "failed" -- the three states here
 * are what the loading, empty and error states in the stylesheet are for.
 */
export function useAsync<T>(
  load: (signal: AbortSignal) => Promise<T>,
  deps: unknown[],
): AsyncState<T> & { retry: () => void } {
  const [state, setState] = useState<AsyncState<T>>({ status: 'loading', data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const loadedFor = useRef<string | null>(null);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let live = true;

    /**
     * Asking again is not the same as asking for something else.
     *
     * This used to blank the data on every run, including a retry for the same
     * key. Once anything polled -- a canon request waiting for a draft asks
     * every few seconds -- that meant the surface lost its data for the length
     * of a round trip, four times a minute: controls that depend on it flickered
     * back to their empty state, and a click landing in that window acted on
     * data the screen had just thrown away.
     *
     * A new key still clears, because showing one universe's answer while
     * loading another's is worse than showing nothing.
     */
    const key = JSON.stringify(deps);
    if (loadedFor.current !== key) {
      loadedFor.current = key;
      setState({ status: 'loading', data: null, error: null });
    }

    load(controller.signal)
      .then((data) => { if (live) setState({ status: 'ready', data, error: null }); })
      .catch((error: unknown) => {
        if (!live || controller.signal.aborted) return;
        setState({
          status: 'error',
          data: null,
          error: error instanceof Error ? error : new Error(String(error)),
        });
      });

    return () => { live = false; controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);

  return { ...state, retry };
}

/**
 * Ask again, while there is something to wait for.
 *
 * Some answers arrive later and from somewhere else: a canon request is filed,
 * an agent writes a draft a minute afterwards, and the page that asked has no
 * way to hear about it. Without this the only way to see the answer is to
 * reload, which is how somebody clicks a button, sees nothing, and reasonably
 * concludes it did nothing.
 *
 * Stops the moment nothing is outstanding, so a settled page is not polling.
 */
/**
 * A Collaborate thread filed something.
 *
 * The page that lists proposals cannot poll its way to this: it refreshes
 * while something it ALREADY fetched is unanswered, and a request filed after
 * that fetch is in neither the data nor the poll. A record made from a thread
 * sat empty for as long as somebody was willing to wait, while its nine
 * proposals arrived somewhere the page never looked again.
 */
const FILED = 'editorial:filed';

export const announceFiled = (): void => {
  try {
    window.dispatchEvent(new CustomEvent(FILED));
  } catch {
    // No window: nothing is listening anyway.
  }
};

/** Look again when a thread anywhere on the page files something. */
export function useRefreshOnFiled(refresh: () => void): void {
  useEffect(() => {
    const again = () => refresh();
    window.addEventListener(FILED, again);
    return () => window.removeEventListener(FILED, again);
  }, [refresh]);
}

export function useRefreshWhile(waiting: boolean, refresh: () => void, everyMs = 4000): void {
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(refresh, everyMs);
    return () => clearInterval(timer);
  }, [waiting, refresh, everyMs]);
}
