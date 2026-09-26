import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { REQUEST_FILED, editorialApi } from '../api';
import { accountPath } from '../paths';

/** What the notice needs from either place: whether anything answers, and how much waits. */
interface Waiting {
  answering: boolean;
  waiting: number;
  connected: boolean;
}

/**
 * A request is answered by the author's own agent: on the public site through
 * a runner on their computer (docs/agent-runner.md), in Contesora Desk by the
 * agent chosen in Desk settings. With nothing answering, a request waits and
 * the page only says "drafting": this says why, and where to go.
 *
 * `desk`: the Contesora Desk build. Its link goes to /desk/open-settings,
 * which Desk opens as its settings window instead of a page.
 */
export default function AgentWaiting({ desk = false }: { desk?: boolean }) {
  const [status, setStatus] = useState<Waiting | null>(null);
  const look = useCallback(() => {
    const asked = desk
      ? editorialApi.deskStatus().then((s) => ({ answering: Boolean(s.agent), waiting: s.waiting, connected: Boolean(s.agent) }))
      : editorialApi.runnerStatus().then((s) => ({ answering: s.online, waiting: s.waiting, connected: s.connected > 0 }));
    asked.then(setStatus).catch(() => {});
  }, [desk]);

  useEffect(() => {
    look();
    window.addEventListener(REQUEST_FILED, look);
    return () => window.removeEventListener(REQUEST_FILED, look);
  }, [look]);

  const waiting = Boolean(status && status.waiting > 0 && !status.answering);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(look, desk ? 10_000 : 30_000);
    return () => clearInterval(timer);
  }, [waiting, look, desk]);

  if (!status || !waiting) return null;
  const count = status.waiting === 1 ? 'A request you made is' : `${status.waiting} requests you made are`;
  if (desk) {
    return (
      <p className="editorial-agent-waiting" role="status">
        <span>{count} waiting: nothing answers requests until you choose an agent in Desk settings.</span>
        <a className="editorial-link" href="/desk/open-settings">Choose an agent</a>
      </p>
    );
  }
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
