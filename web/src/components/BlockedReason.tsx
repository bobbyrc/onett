import { useLayoutEffect, useRef, useState } from 'react';
import { Callout } from './Callout';
import './BlockedReason.css';

/** Text clamped to about three lines. The toggle appears only when the text really overflows, which is measured. */
export function Clamped({ text, className, more, less }: { text: string; className: string; more: string; less: string }) {
  const body = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const el = body.current;
    if (!el || open) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [text, open]);

  return (
    <>
      <div ref={body} className={open ? className : `${className} is-clamped`}>
        {text}
      </div>
      {overflows || open ? (
        <button type="button" className="link-button blocked-reason-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? less : more}
        </button>
      ) : null}
    </>
  );
}

/**
 * A task's reason in a callout (danger by default). Agents write long, multi-line reasons (CLI
 * flags, paths), so the box shows about three lines and a "Show more" toggle opens the rest. The
 * optional `detail` is the underlying error: a monospace block under the reason, clamped the same
 * way, with the Overview's words "Show full error" / "Hide error".
 */
export function BlockedReason({
  title,
  tone,
  detail,
  children,
}: {
  title?: string;
  tone?: 'danger' | 'info' | 'muted';
  detail?: string;
  children: string;
}) {
  return (
    <Callout title={title} tone={tone}>
      <Clamped text={children} className="blocked-reason-text" more="Show more" less="Show less" />
      {detail ? <Clamped text={detail} className="blocked-reason-text blocked-reason-detail mono" more="Show full error" less="Hide error" /> : null}
    </Callout>
  );
}
