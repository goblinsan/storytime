import { useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EditorialApiError, editorialApi, type ViewRef } from '../api';
import InView from '../components/InView';
import UniverseTree from '../components/UniverseTree';
import ViewConversation from '../components/ViewConversation';
import { ErrorState, LoadingState } from '../components/StateViews';
import { universePath, viewPath } from '../paths';
import { themeStyle } from '../themes';
import { useAsync } from '../useAsync';
import { lastInView, rememberInView } from '../viewThread';
import '../styles/universe-view.css';

/**
 * The universe's new view (docs/story-shaping-plan.md, step 1): the universe
 * as a tree on the left, whatever is chosen in view, and the one conversation
 * that follows it. What is in view is in the address, so the browser's Back
 * steps back through it, and opening the view lands on what was in view last.
 */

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
  const tree = useAsync((signal) => editorialApi.getUniverseTree(universeId, signal), [universeId]);
  const universe = useAsync((signal) => editorialApi.getUniverse(universeId, signal), [universeId]);
  const item = useAsync(
    (signal) => (kind && itemId ? editorialApi.getViewItem(universeId, kind, itemId, signal) : Promise.resolve(null)),
    [universeId, kind, itemId],
  );

  // Land where the author left off.
  useEffect(() => {
    if (kind && itemId) return;
    const last = lastInView(universeId);
    if (last) navigate(viewPath(universeId, last.kind, last.id), { replace: true });
  }, [universeId, kind, itemId, navigate]);
  useEffect(() => {
    if (kind && itemId && item.data) rememberInView(universeId, { kind, id: itemId });
  }, [universeId, kind, itemId, item.data]);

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
          {about && <Link className="editorial-link" to={viewPath(universeId)}>The universe as a whole</Link>}
          <Link className="editorial-link" to={universePath(universeId)}>Today's pages</Link>
        </span>
      </header>
      <div className="uv-body">
        <UniverseTree tree={tree.data} universeId={universeId} current={kind && itemId ? { kind, id: itemId } : null} />
        <main className="uv-main">
          {kind && itemId && item.error && (
            <ErrorState
              title="That could not be opened"
              error={item.error instanceof EditorialApiError && item.error.status === 404
                ? new Error('It is not in this universe any more: it may have been renamed or removed. Choose something else on the left.')
                : item.error}
              onRetry={item.retry}
            />
          )}
          {kind && itemId && !item.data && !item.error && <LoadingState label="Opening it" />}
          {item.data && <InView key={`${item.data.kind}:${item.data.id}`} item={item.data} universeId={universeId} />}
          {!kind && (
            <section className="uv-inview" aria-label={tree.data.universe.title}>
              <header className="uv-inview__head"><div>
                <span className="uv-kind">Universe</span>
                <h1 className="uv-inview__title">{tree.data.universe.title}</h1>
              </div></header>
              <p className="uv-muted">Choose anything on the left to put it in view, or ask about the universe below.</p>
            </section>
          )}
          <ViewConversation key={universeId} universeId={universeId} about={about} onChanged={item.retry} />
        </main>
      </div>
    </div>
  );
}
