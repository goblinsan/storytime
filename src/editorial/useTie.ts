import { useState } from 'react';

/**
 * One change made directly from a record in the universe's new view (a place
 * a creature is found at, a technology's shelf): the control is held while it
 * is on its way, a plain word is kept if it fails, and `onChanged` is told
 * when it has landed so what is shown can be read again.
 */
export function useTie(onChanged?: () => void) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setFailed('');
    try { await work(); onChanged?.(); } catch { setFailed('That could not be saved. Try it again.'); } finally { setBusy(false); }
  };
  return { busy, failed, run };
}
