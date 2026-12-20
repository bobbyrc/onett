// The loading placeholder, drawn in the shape of a table so the page does not jump when data arrives.
import './ops.css';

// `lead` reserves the lines a loaded page puts above its table (the verdict, then a row of
// filters), so the table lands where the skeleton was.
export function Skeleton({ what, rows = 5, lead = 0 }: { what: string; rows?: number; lead?: number }) {
  return (
    <>
      {Array.from({ length: lead }, (_, i) => (
        <div key={i} className="ops-skel-say" aria-hidden="true">
          <span className="ops-skel-bar" />
        </div>
      ))}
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
    </>
  );
}
