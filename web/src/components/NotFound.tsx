import { Link, useLocation } from 'react-router-dom';
import { ApiError } from '../api';
import { PageHeader } from './PageHeader';
import './NotFound.css';

/** True for the API's 404: an ID that was deleted or never existed. */
export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

/**
 * The page for a task, run, goal or trigger ID the server does not know: a heading, why, the ID from
 * the address, and a way back to the list or to the Inbox.
 */
export function NotFound({ what }: { what: 'task' | 'run' | 'goal' | 'trigger' }) {
  // The last part of the address is the ID the link carried; showing it lets the reader see a cut-off or mistyped link.
  const id = useLocation().pathname.split('/').filter(Boolean).pop() ?? '';
  return (
    <section className="not-found">
      <PageHeader title={`${what[0].toUpperCase()}${what.slice(1)} not found`} />
      <p className="muted">{`No ${what} has this ID. It may have been deleted, or the link is wrong.`}</p>
      {id ? (
        <p className="not-found-id">
          <span className="muted small">The ID in this link:</span> <code>{id}</code>
        </p>
      ) : null}
      <p className="not-found-actions">
        <Link to={`/${what}s`} className="btn btn-primary not-found-back">{`Back to ${what}s`}</Link>
        <Link to="/" className="btn btn-ghost not-found-back">Go to Inbox</Link>
      </p>
    </section>
  );
}
