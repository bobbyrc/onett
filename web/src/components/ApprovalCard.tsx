import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Approval } from '../types';
import { useCan } from '../auth';
import { useDecideApproval, useTask, useTaskChange } from '../queries';
import { checksView, filesView } from '../lib/evidence';
import { cx, humanize, safeHref, shortSha } from '../lib/format';
import { latestDoneReview } from '../lib/review';
import type { Tone } from '../lib/status';
import { ClampedMarkdown } from './ClampedMarkdown';
import { Button } from './Button';
import { ChangeChecks, ChangeFiles } from './Evidence';
import { ErrorLine } from './ErrorLine';
import { Field } from './Field';
import { RelTime } from './RelTime';
import { Shape } from './Shape';
import { StatusPill } from './StatusPill';
import './ApprovalCard.css';

const NEWER = 'The pull request has a newer commit than this approval covers, so its files and checks are not shown here.';

const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * An approval is a decision card: what it asks, the evidence for it (why onett asks, what changed,
 * the checks, the review, the one commit it covers) and the buttons. A decided card keeps its
 * evidence behind a disclosure and has no buttons.
 */
export function ApprovalCard({
  approval,
  showTask = true,
  hotkeys = false,
  heading: H = 'h3',
  onDecided,
}: {
  approval: Approval;
  showTask?: boolean;
  hotkeys?: boolean;
  heading?: 'h2' | 'h3';
  onDecided?: (word: string, tone: Tone) => void;
}) {
  const [note, setNote] = useState('');
  const decide = useDecideApproval(approval.id);
  const canOperate = useCan('operate');
  const pending = approval.status === 'pending';
  const merge = approval.kind === 'merge';
  const detail = useTask(approval.task_id);
  const task = detail.data?.task;
  const review = latestDoneReview(detail.data?.children);
  const change = useTaskChange(approval.task_id, pending && merge);
  const data = change.isError ? undefined : change.data;
  // Files and checks are those of the PR's newest commit: not evidence for a different approved one.
  const newer = !!data?.head_sha && !!approval.head_sha && data.head_sha !== approval.head_sha;
  const files = filesView(newer ? undefined : data);
  const checks = checksView(newer ? undefined : data);
  const tone: Tone = pending ? 'accent' : approval.status === 'approved' ? 'ok' : 'danger';
  const prHref = safeHref(task?.pr_url);
  const key = (letter: string) => (hotkeys ? { 'data-key': letter, 'aria-keyshortcuts': letter.toUpperCase() } : {});
  const cap = (letter: string) => (hotkeys ? <kbd aria-hidden="true">{letter.toUpperCase()}</kbd> : null);

  const riskWords = task?.risk ? `${capitalise(task.risk)} risk` : 'Unrated risk';
  const riskTone: Tone = task?.risk === 'high' ? 'danger' : task?.risk === 'medium' ? 'accent' : 'muted';
  const kindWords = merge ? 'Approve this merge' : approval.kind === 'command' ? 'Approve a command' : `Approve: ${humanize(approval.kind)}`;

  // Project, PR and risk, as on the queue row. When it was asked is the row's tooltip; a decided
  // card (the Approvals history) keeps its times.
  const meta: ReactNode[] = [];
  if (pending && !canOperate) meta.push('Waiting on an operator');
  if (approval.project) meta.push(approval.project);
  if (task?.pr_number) {
    meta.push(
      prHref ? (
        <a href={prHref} target="_blank" rel="noreferrer">
          PR #{task.pr_number}
        </a>
      ) : (
        `PR #${task.pr_number}`
      ),
    );
  }
  if (task) meta.push(riskWords.toLowerCase());
  if (!pending) {
    meta.push(
      <>
        requested <RelTime value={approval.created_at} />
      </>,
    );
  }
  if (approval.decided_at) {
    meta.push(
      <>
        decided <RelTime value={approval.decided_at} />
      </>,
    );
  }

  const filesHeading =
    pending && files.known ? ` · ${files.files.length === 1 ? '1 file' : `${files.files.length} files`}, +${files.additions} −${files.deletions}` : '';
  const checksHeading = checks.known && checks.total > 0 ? ` · ${checks.passed} of ${checks.total} passed` : '';

  const reviewSection = (
    <section className="ev">
      <h4>Review</h4>
      {review?.summary ? (
        <ClampedMarkdown text={review.summary} lines={3} />
      ) : detail.isError ? (
        <p className="ev-none">not available</p>
      ) : detail.isSuccess ? (
        <p className="ev-none">No reviewer notes for the approved commit{approval.head_sha ? ` ${shortSha(approval.head_sha)}` : ''}.</p>
      ) : null}
    </section>
  );

  const evidence = (
    <>
      {task || approval.reason ? (
        <section className="ev">
          <h4>Why onett asks you</h4>
          {task ? (
            <ul className="dec-rules">
              {(task.risk_reasons?.length ? task.risk_reasons : ['']).map((reason) => (
                <li key={reason}>
                  <span className={`risk tone-${riskTone}`}>{riskWords}</span>
                  {reason ? <span>{reason}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {/* A merge reason is built from the risk and reasons the rules above already show, then a bare PR link. */}
          {approval.reason && !(merge && task?.risk) ? <ClampedMarkdown text={approval.reason} lines={3} /> : null}
        </section>
      ) : null}
      {merge && (task?.summary || pending) ? (
        <section className="ev">
          <h4>What changed{filesHeading}</h4>
          {task?.summary ? <ClampedMarkdown text={task.summary} lines={3} /> : null}
          {pending && newer ? <p className="ev-none">{NEWER}</p> : null}
          {pending ? <ChangeFiles view={files} /> : null}
        </section>
      ) : null}
      {merge ? (
        pending ? (
          <div className="ev-two">
            <section className="ev">
              <h4>Checks{checksHeading}</h4>
              <ChangeChecks view={checks} />
            </section>
            {reviewSection}
          </div>
        ) : (
          reviewSection
        )
      ) : null}
      {approval.head_sha ? (
        <p className="dec-pin">
          {pending ? (
            <>
              Your approval covers commit <code title={approval.head_sha}>{shortSha(approval.head_sha)}</code>
              {task?.pr_number ? ` on PR #${task.pr_number}` : ''}. A new push withdraws it.
            </>
          ) : (
            <>
              Covered commit <code title={approval.head_sha}>{shortSha(approval.head_sha)}</code>.
            </>
          )}
        </p>
      ) : null}
      {approval.note ? <p className="dec-note">Note: {approval.note}</p> : null}
    </>
  );

  const send = (approve: boolean) =>
    decide.mutate({ approve, note: note.trim() }, { onSuccess: () => onDecided?.(approve ? 'Approved' : 'Rejected', approve ? 'ok' : 'danger') });

  return (
    <article className={cx('dec', `tone-${tone}`, pending && 'is-pending')} data-decision={approval.id}>
      <header className="dec-head">
        <p className="dec-kind">
          {pending ? (
            <>
              <Shape tone="accent" /> {kindWords}
            </>
          ) : (
            <>
              <StatusPill kind="approval" status={approval.status} /> <span>{capitalise(humanize(approval.kind))} approval</span>
            </>
          )}
        </p>
        <H className="dec-title" tabIndex={-1}>
          {approval.title}
        </H>
        <p className="dec-meta">
          {meta.map((part, index) => (
            <span key={index}>
              {index > 0 ? ' · ' : ''}
              {part}
            </span>
          ))}
        </p>
      </header>
      {pending ? (
        evidence
      ) : (
        <details className="dec-details">
          <summary>What it covered</summary>
          <div className="dec-covered">{evidence}</div>
        </details>
      )}
      {pending && canOperate ? (
        <footer className="dec-acts">
          <Field label="Note (optional)">
            <input type="text" value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <div className="dec-buttons">
            <Button variant="primary" disabled={decide.isPending} onClick={() => send(true)} {...key('a')}>
              {merge ? 'Approve merge' : 'Approve'}
              {cap('a')}
            </Button>
            <Button variant="danger" confirm disabled={decide.isPending} onClick={() => send(false)} {...key('x')}>
              Reject
              {cap('x')}
            </Button>
          </div>
          <ErrorLine error={decide.error} />
        </footer>
      ) : null}
      {showTask ? (
        <p className="dec-more">
          <Link to={`/tasks/${approval.task_id}`} {...key('o')}>
            Open the task's whole story
          </Link>
        </p>
      ) : null}
    </article>
  );
}
