// Filter choices shown as chips (or a segmented control), each with an optional count of matches.
import { cx } from '../../lib/format';
import './ops.css';

export interface ChipChoice {
  value: string;
  label: string;
  count?: number;
}

export function FilterChips({
  label,
  value,
  choices,
  onChange,
  segmented,
}: {
  label: string;
  value: string;
  choices: ChipChoice[];
  onChange: (value: string) => void;
  segmented?: boolean;
}) {
  return (
    <div className={segmented ? 'segmented' : 'chip-row'} role="group" aria-label={label}>
      {choices.map((c) => {
        const on = c.value === value;
        return segmented ? (
          <button key={c.value} type="button" className={on ? 'on' : undefined} aria-pressed={on} onClick={() => onChange(c.value)}>
            {c.label}
            {c.count !== undefined ? <> <span className="ops-chip-n">{c.count}</span></> : null}
          </button>
        ) : (
          <button key={c.value} type="button" className={cx('chip', on && 'chip-on')} aria-pressed={on} onClick={() => onChange(c.value)}>
            {c.label}
            {c.count !== undefined ? <> <span className="ops-chip-n">{c.count}</span></> : null}
          </button>
        );
      })}
    </div>
  );
}
