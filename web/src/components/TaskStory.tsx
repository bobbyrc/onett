import { Link } from 'react-router-dom';
import { cx, formatClock } from '../lib/format';
import { useNow } from '../lib/clock';
import type { StoryEntry } from '../lib/taskStory';
import { formatDate, formatDateTime, parseTime } from '../lib/time';
import { StateMark } from './StateMark';

/** A task's story as a timed list, oldest first; the last line is where it is now. */
export function TaskStory({ entries, live }: { entries: StoryEntry[]; live: boolean }) {
  const now = useNow();
  const today = formatDate(new Date(now));
  return (
    <ol className="story">
      {entries.map((e, i) => {
        const at = parseTime(e.at);
        const last = i === entries.length - 1;
        const day = at ? formatDate(at) : '';
        return (
          <li key={e.key} className={cx('story-item', 'fx-enter', last && 'is-now')}>
            <time dateTime={e.at} title={at ? formatDateTime(at) : undefined}>
              {at ? (day === today ? formatClock(at) : `${day} ${formatClock(at)}`) : ''}
            </time>
            <StateMark tone={e.tone} live={last && live} className="story-mark" />
            <div className="story-text">
              <span>{e.text}</span>
              {e.href && e.link ? <Link to={e.href}>{e.link}</Link> : null}
              {e.detail ? <p className="story-detail">{e.detail}</p> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
