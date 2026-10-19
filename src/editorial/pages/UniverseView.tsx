import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { EditorialApiError, editorialApi, type ViewRef } from '../api';
import FocusPanel from '../components/FocusPanel';
import StoryMovement, { type PickedChapter } from '../components/StoryMovement';
import StoryShelf from '../components/StoryShelf';
import UniverseTree from '../components/UniverseTree';
import ViewConversation from '../components/ViewConversation';
import { ErrorState, LoadingState } from '../components/StateViews';
import { universePath, viewPath } from '../paths';
import { themeStyle } from '../themes';
import { useAsync } from '../useAsync';
import { landOn, readViewThread, rememberInView, type ViewTurn } from '../viewThread';
import '../styles/universe-view.css';

/**
 * The universe's new view (docs/story-shaping-plan.md): the universe as a tree
 * on the left, the one conversation in the middle, and whatever is in view in a
 * panel beside it (components/FocusPanel.tsx), as its record or arranged
 * around the latest answer about it. What is in view is in the address, so the
 * browser's Back steps back through it, and opening the view lands on what was
 * in view last.
 */

/** Carried by the link to the universe as a whole, so choosing it is not mistaken for arriving. */
const WHOLE = { whole: true };

const appearanceNow = (): 'light' | 'dark' => {
  try {
    const stored = window.localStorage.getItem('editorial.appearance');
    if (stored === 'dark' || stored === 'light') return stored;
  } catch { /* fall through to the system */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

export default function UniverseView() {
  const { id: universeId = '', kind, itemId } = useParams();
  const navigate = useNavigate();
  const choseWhole = (useLocation().state as { whole?: boolean } | null)?.whole === true;
  const tree = useAsync((signal) => editorialApi.getUniverseTree(universeId, signal), [universeId]);
  const universe = useAsync((signal) => editorialApi.getUniverse(universeId, signal), [universeId]);
  const item = useAsync(
    (signal) => (kind && itemId ? editorialApi.getViewItem(universeId, kind, itemId, signal) : Promise.resolve(null)),
    [universeId, kind, itemId],
  );
  const [thread, setThread] = useState<ViewTurn[]>(() => readViewThread(universeId));
  // A chapter chosen on a story's movement, kept with the story it belongs to.
  const [picked, setPicked] = useState<{ storyId: string; value: PickedChapter } | null>(null);
  const pickedHere = kind === 'story' && picked && picked.storyId === itemId ? picked.value : null;

  // Land where the author left off, unless they chose the universe as a whole.
  useEffect(() => {
    if (kind && itemId) return;
    const last = landOn(universeId, choseWhole);
    if (last) navigate(viewPath(universeId, last.kind, last.id), { replace: true });
    // Staying on the whole: mark this place as chosen, so coming Back to it stays too.
    else if (!choseWhole) navigate(viewPath(universeId), { replace: true, state: WHOLE });
  }, [universeId, kind, itemId, navigate, choseWhole]);
  useEffect(() => {
    if (kind && itemId && item.data) rememberInView(universeId, { kind, id: itemId });
  }, [universeId, kind, itemId, item.data]);
  // Escape closes a chapter chosen on the drawing, unless the author is typing.
  const choosing = Boolean(pickedHere);
  useEffect(() => {
    if (!choosing) return undefined;
    const close = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null;
      if (e.key !== 'Escape' || e.defaultPrevented || at?.closest('input, textarea, select, [contenteditable="true"]')) return;
      setPicked(null);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [choosing]);

  if (tree.error) return <div className="editorial-app uview"><ErrorState title="This universe could not be opened" error={tree.error} onRetry={tree.retry} /></div>;
  if (!tree.data) return <div className="editorial-app uview"><LoadingState label="Opening the universe" /></div>;

  const appearance = appearanceNow();
  const about: ViewRef | null = item.data ? { kind: item.data.kind, id: item.data.id, name: item.data.name } : null;

  return (
    <div className="editorial-app uview" style={themeStyle(universe.data?.themeId ?? 'neutral-codex', null, appearance)} data-appearance={appearance}>
      <header className="uv-bar">
        <label className="uv-universe">
          <span className="uv-hidden">Universe</span>
          <select value={universeId} onChange={(e) => navigate(viewPath(e.target.value))}>
            {tree.data.universes.map((u) => <option key={u.id} value={u.id}>{u.title}</option>)}
          </select>
        </label>
        {about && <span className="uv-bar__inview">In view: <strong>{about.name}</strong></span>}
        <span className="uv-bar__end">
          {about && <Link className="editorial-link" to={viewPath(universeId)} state={WHOLE}>The universe as a whole</Link>}
          <Link className="editorial-link" to={universePath(universeId)}>Today's pages</Link>
        </span>
      </header>
      <div className="uv-body">
        <UniverseTree tree={tree.data} universeId={universeId} current={kind && itemId ? { kind, id: itemId } : null} />
        <main className={kind === 'story' ? 'uv-main uv-main--story' : !kind ? 'uv-main uv-main--universe' : 'uv-main'}>
          {!kind && <div className="uv-main__shelf"><StoryShelf universeId={universeId} stories={tree.data.stories} size="large" /></div>}
          {kind === 'story' && item.data && (
            <StoryMovement universeId={universeId} story={item.data} stories={tree.data.stories} picked={pickedHere}
              onPick={(p) => setPicked(p && item.data ? { storyId: item.data.id, value: p } : null)} />
          )}
          <ViewConversation key={universeId} universeId={universeId} about={about} onChanged={item.retry} onThread={setThread} />
        </main>
        {kind && itemId && !item.data ? (
          <aside className="uv-focus" aria-label="In view">
            {item.error ? (
              <ErrorState
                title="That could not be opened"
                error={item.error instanceof EditorialApiError && item.error.status === 404
                  ? new Error('It is not in this universe any more: it may have been renamed or removed. Choose something else on the left.')
                  : item.error}
                onRetry={item.retry}
              />
            ) : <LoadingState label="Opening it" />}
          </aside>
        ) : (
          <FocusPanel universeId={universeId} universeTitle={tree.data.universe.title} item={item.data ?? null} thread={thread}
            picked={pickedHere} onUnpick={() => setPicked(null)} />
        )}
      </div>
    </div>
  );
}
