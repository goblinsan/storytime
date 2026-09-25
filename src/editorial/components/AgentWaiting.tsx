import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { REQUEST_FILED, editorialApi, type RunnerStatus } from '../api';
import { accountPath } from '../paths';

/**
 * On the public site a request is answered by the author's own agent, through
 * a runner on their computer (docs/agent-runner.md). With none connected, a
 * request waits and nothing on the page moved: this says why, and where to go.
 */
export default function AgentWaiting() {
  const [status, setStatus] = useState<RunnerStatus | null>(null);
  const look = useCallback(() => {
    editorialApi.runnerStatus().then(setStatus).catch(() => {});
  }, []);

  useEffect(() => {
    look();
    window.addEventListener(REQUEST_FILED, look);
    return () => window.removeEventListener(REQUEST_FILED, look);
  }, [look]);

  const waiting = Boolean(status && status.waiting > 0 && !status.online);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(look, 30_000);
    return () => clearInterval(timer);
  }, [waiting, look]);

  if (!status || !waiting) return null;
  const count = status.waiting === 1 ? 'A request you made is' : `${status.waiting} requests you made are`;
  return (
    <p className="editorial-agent-waiting" role="status">
      <span>
        {count} waiting for your agent.{' '}
        {status.connected
          ? 'Your computer is connected but not running, so nothing is answering it.'
          : 'Requests here are answered by an agent on your own computer, and none is connected.'}
      </span>
      <Link className="editorial-link" to={`${accountPath()}#your-agent`}>
        {status.connected ? 'Your agent' : 'Connect your agent'}
      </Link>
    </p>
  );
}
