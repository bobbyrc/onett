import './Approvals.css';
import { useApprovals } from '../queries';
import { ApprovalCard } from '../components/ApprovalCard';
import { Empty } from '../components/Empty';
import { ErrorLine } from '../components/ErrorLine';
import { PageHeader } from '../components/PageHeader';
import { cx } from '../lib/format';
import { parseTime } from '../lib/time';
import { useParamState } from '../useParamState';

export function Approvals() {
  const [scopeParam, setScope] = useParamState('scope');
  const scope = scopeParam === 'all' ? 'all' : 'pending';
  const approvals = useApprovals(scope);
  const all = approvals.data ?? [];
  const waiting = all.filter((approval) => approval.status === 'pending');
  const decidedAt = (approval: (typeof all)[number]) => parseTime(approval.decided_at ?? approval.created_at)?.getTime() ?? 0;
  const decided = all.filter((approval) => approval.status !== 'pending').sort((a, b) => decidedAt(b) - decidedAt(a));

  return (
    <div className="approvals-page">
      <PageHeader
        title="Approvals"
        actions={
          <div className="segmented" role="group" aria-label="Approval scope">
            <button type="button" className={cx(scope === 'pending' && 'on')} aria-pressed={scope === 'pending'} onClick={() => setScope('')}>
              Pending
            </button>
            <button type="button" className={cx(scope === 'all' && 'on')} aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
              All
            </button>
          </div>
        }
      />
      <ErrorLine error={approvals.error} />
      {approvals.isPending ? (
        <div className="approvals-loading" aria-busy="true">
          <span className="sr-only">Loading approvals</span>
          <div className="approvals-skeleton" />
          <div className="approvals-skeleton" />
        </div>
      ) : null}
      {approvals.isSuccess && all.length === 0 ? (
        <Empty>
          {scope === 'pending'
            ? 'Nothing waits on you. Approvals appear here when a change needs your sign-off.'
            : 'No approvals yet. They appear here when a policy asks for your sign-off.'}
        </Empty>
      ) : null}
      {scope === 'pending' ? (
        <div className="approvals-list">
          {all.map((approval) => (
            <ApprovalCard key={approval.id} approval={approval} />
          ))}
        </div>
      ) : (
        <>
          {waiting.length > 0 ? (
            <>
              <h2>
                Waiting <span className="count">{waiting.length}</span>
              </h2>
              <div className="approvals-list">
                {waiting.map((approval) => (
                  <ApprovalCard key={approval.id} approval={approval} />
                ))}
              </div>
            </>
          ) : null}
          {decided.length > 0 ? (
            <>
              <h2>
                Decided <span className="count">{decided.length}</span>
              </h2>
              <div className="approvals-list">
                {decided.map((approval) => (
                  <ApprovalCard key={approval.id} approval={approval} />
                ))}
              </div>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
