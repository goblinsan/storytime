import { Navigate } from 'react-router-dom';
import { editorialApi } from '../api';
import { ErrorState, LoadingState } from '../components/StateViews';
import { newUniversePath, viewPath } from '../paths';
import { useAsync } from '../useAsync';
import { lastUniverse } from '../viewThread';

/**
 * Home, where the new view exists (the operator's own Contesora, and Desk):
 * opening the app lands in the new view ("this should just be the new view"),
 * of the universe it was last open on, or else of the one worked in most
 * recently. The view then goes to what was in view last, as it always has.
 * With no universe yet, home is where one is made. The old layout's front page
 * has its own address (oldLayoutPath) for as long as it is kept.
 */
export default function Home() {
  // The front page's own list: universes only (the stories table holds other kinds of row too), each with when it was last worked in.
  const universes = useAsync((signal) => editorialApi.getGlobalDashboard(signal).then((briefing) => briefing.universes), []);
  if (universes.error) {
    return <div className="editorial-app uview"><ErrorState title="Contesora could not be opened" error={universes.error} onRetry={universes.retry} /></div>;
  }
  if (!universes.data) return <div className="editorial-app uview"><LoadingState label="Opening Contesora" /></div>;
  if (!universes.data.length) return <Navigate to={newUniversePath()} replace />;
  const remembered = lastUniverse();
  const recent = [...universes.data].sort((a, b) => (b.lastActiveAt ?? '').localeCompare(a.lastActiveAt ?? ''));
  const open = universes.data.find((u) => u.id === remembered) ?? recent[0];
  return <Navigate to={viewPath(open.id)} replace />;
}
