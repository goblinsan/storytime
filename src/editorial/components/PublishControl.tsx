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
  const where = info.url ? info.url.replace(/^https?:\/\//, '') : '';
  const when = info.publishedAt ? new Date(info.publishedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : '';

  // Its own line under the heading, so the sentence can wrap: squeezed in
  // beside Read, Studio and Print it pushed the pane wider than the window.
  if (info.published && info.url) {
    return (
      <p className="editorial-rail__note">
        {'Published at '}
        <a className="editorial-link" href={info.url} target="_blank" rel="noreferrer">{where}</a>
        {when ? ` on ${when}. ` : '. '}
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
      </p>
    );
  }

  if (asking) {
    return (
      <p className="editorial-rail__note" role="group" aria-label="Publish this story">
        {`Anyone will be able to read ${title}, its words, pages and pictures, on contesora.com, without signing in. Later changes stay private until you publish them. `}
        <button
          type="button"
          className="editorial-button"
          disabled={busy}
          onClick={() => act(() => editorialApi.publishWork(workId), `${title} is published.`)}
        >
          {busy ? 'Publishing…' : 'Publish it'}
        </button>
        <button type="button" className="editorial-button editorial-button--ghost" onClick={() => setAsking(false)}>Not now</button>
      </p>
    );
  }

  return (
    <p className="editorial-rail__note">
      {info.withdrawnAt && where ? `Unpublished. Its address, ${where}, is kept for it. ` : 'Not published. '}
      <button type="button" className="editorial-button editorial-button--ghost" onClick={() => setAsking(true)}>
        {info.withdrawnAt ? 'Publish again' : 'Publish'}
      </button>
    </p>
  );
}
