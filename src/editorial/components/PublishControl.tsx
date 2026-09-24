import { useState } from 'react';
import { editorialApi } from '../api';
import { useAsync } from '../useAsync';

/**
 * Publishing a story, from its work page: a frozen copy anyone can read at
 * contesora.com/read/<name>, without signing in. Nothing is public until the
 * author says so here, and the first time asks once more, plainly; later
 * edits stay private until "Publish the changes".
 */
export default function PublishControl({ workId, title, onSaid }: { workId: string; title: string; onSaid: (said: string) => void }) {
  const edition = useAsync((signal) => editorialApi.getWorkEdition(workId, signal), [workId]);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  const act = async (work: () => Promise<unknown>, said: string) => {
    setBusy(true);
    try {
      await work();
      edition.retry();
      onSaid(said);
    } catch (e: unknown) {
      onSaid(`Not done: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };

  if (edition.status !== 'ready') return null;
  const info = edition.data;

  if (info.published && info.url) {
    return (
      <>
        <a className="editorial-link" href={info.url} target="_blank" rel="noreferrer" title={info.url}>Published</a>
        <button
          type="button"
          className="editorial-button editorial-button--ghost"
          disabled={busy}
          title="Replace the published copy with the story as it is now"
          onClick={() => act(() => editorialApi.publishWork(workId), `The published copy of ${title} now matches the story as it is.`)}
        >
          Publish the changes
        </button>
        <button
          type="button"
          className="editorial-button editorial-button--ghost"
          disabled={busy}
          onClick={() => act(() => editorialApi.withdrawWork(workId), `${title} is no longer published. Its address stays reserved for it.`)}
        >
          Unpublish
        </button>
      </>
    );
  }

  if (asking) {
    return (
      <span className="editorial-rail__note" role="group" aria-label="Publish this story">
        {`Anyone will be able to read ${title}, its words, pages and pictures, on contesora.com, without signing in. `}
        <button
          type="button"
          className="editorial-button"
          disabled={busy}
          onClick={() => act(() => editorialApi.publishWork(workId), `${title} is published.`)}
        >
          {busy ? 'Publishing…' : 'Publish it'}
        </button>
        {' '}
        <button type="button" className="editorial-button editorial-button--ghost" onClick={() => setAsking(false)}>Not now</button>
      </span>
    );
  }

  return (
    <button type="button" className="editorial-button editorial-button--ghost" onClick={() => setAsking(true)}>
      {info.withdrawnAt ? 'Publish again' : 'Publish'}
    </button>
  );
}
