// The loading placeholder, drawn in the shape of a table so the page does not jump when data arrives.
import './ops.css';

export function Skeleton({ what, rows = 5 }: { what: string; rows?: number }) {
  return (
    <div className="ops-skel" role="status" aria-live="polite">
      <span className="sr-only">Loading {what}…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="ops-skel-row" aria-hidden="true">
          <span className="ops-skel-bar" />
          <span className="ops-skel-bar" />
          <span className="ops-skel-bar" />
          <span className="ops-skel-bar" />
        </div>
      ))}
    </div>
  );
}
