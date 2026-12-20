// The change's files and checks, as the evidence on an approval card. A list that onett does not
// know is "not available", which is a different thing from an empty one.
import { useState, type CSSProperties } from 'react';
import { checkWords, durationWords, type ChecksView, type FilesView } from '../lib/evidence';
import { Shape } from './Shape';

const FIRST = 10;

export function ChangeFiles({ view }: { view: FilesView }) {
  const [all, setAll] = useState(false);
  if (!view.known) return <p className="ev-na">Files: not available</p>;
  if (view.files.length === 0) return <p className="ev-none">No files changed</p>;
  const shown = all ? view.files : view.files.slice(0, FIRST);
  const width = (lines: number) => (view.most > 0 ? (lines / view.most) * 100 : 0);
  return (
    <>
      <ul className="ev-files">
        {shown.map((file) => (
          <li key={file.path}>
            <code title={file.path}>{file.path}</code>
            <span className="ev-num">
              <span className="add">+{file.additions}</span> <span className="del">−{file.deletions}</span>
            </span>
            <span className="ev-bar" aria-hidden="true">
              <i className="add" style={{ '--w': width(file.additions) } as CSSProperties} />
              <i className="del" style={{ '--w': width(file.deletions) } as CSSProperties} />
            </span>
          </li>
        ))}
      </ul>
      {view.files.length > FIRST ? (
        <button type="button" className="link-button small" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer files' : `Show all ${view.files.length} files`}
        </button>
      ) : null}
      {view.truncated ? <p className="ev-note">The list was cut at {view.files.length} files. There are more.</p> : null}
    </>
  );
}

export function ChangeChecks({ view }: { view: ChecksView }) {
  if (!view.known) return <p className="ev-na">Checks: not available</p>;
  if (view.checks.length === 0) return <p className="ev-none">No checks reported</p>;
  return (
    <ul className="ev-checks">
      {view.checks.map((check, index) => {
        const { word, tone } = checkWords(check.status);
        return (
          <li key={`${check.name}-${index}`} style={{ '--i': index } as CSSProperties}>
            <Shape tone={tone} live={check.status === 'running'} />
            <span className="sr-only">{word}: </span>
            <span className="ev-check-name">{check.name}</span>
            {check.status !== 'passed' ? <span className={`ev-check-word tone-${tone}`}>{word}</span> : null}
            <span className="ev-num">{durationWords(check.duration_ms)}</span>
          </li>
        );
      })}
    </ul>
  );
}
