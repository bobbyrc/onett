// The YAML tab: the raw text of onett.yaml in a plain textarea. It is read from the server each
// time the tab opens, so it never shows a copy older than the file on disk at that moment.
import { useEffect, useState, type KeyboardEvent } from 'react';
import { useMe } from '../../auth';
import { useConfigFile, useSaveConfigFile } from '../../queries';
import type { ConfigProblem, ConfigText } from '../../types';
import { hasStaleYamlDraft, loadYamlDraft, storeYamlDraft } from '../../lib/configDraft';
import { Button } from '../Button';
import { Callout } from '../Callout';
import { ErrorLine } from '../ErrorLine';
import { ConfigNotes, SaveBar, SavedBar } from './SaveBar';
import { classifySaveFailure } from './saveFailure';

const SAVED_MS = 4_000;

/** Moves focus to the notes block once the save bar has gone, so a keyboard user keeps their place. */
function focusNotes() {
  window.setTimeout(() => document.getElementById('config-notes')?.focus({ preventScroll: true }), 0);
}

export function YamlEditor({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const file = useConfigFile();
  const me = useMe();
  const user = me?.username ?? '';
  const save = useSaveConfigFile();
  // `base` is the file as the server last gave it; `text` is what the owner has typed so far.
  const [base, setBase] = useState<ConfigText | null>(null);
  const [text, setText] = useState('');
  const [problems, setProblems] = useState<ConfigProblem[]>([]);
  const [conflict, setConflict] = useState(false);
  const [restart, setRestart] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [reloadFailed, setReloadFailed] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  // 1 when the typed text came back from before the owner left the page.
  const [restored, setRestored] = useState(0);
  // A draft typed against an older version of the file is not restored; the owner is told.
  const [staleDraft, setStaleDraft] = useState(false);

  const dirty = base !== null && text !== base.text;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  // Keep the typed text where a page change cannot lose it; unmounting leaves it in place.
  useEffect(() => {
    if (base) storeYamlDraft(user, base.version, dirty ? text : null);
  }, [user, base, dirty, text]);
  // Closing or reloading the tab would lose the text that is not yet saved.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Take the first fetch made after this tab opened, not a copy cached from earlier.
  useEffect(() => {
    if (base === null && file.isFetchedAfterMount && file.data) {
      const draft = loadYamlDraft(user, file.data.version);
      // Worked out before the first store below, which would remove a stale draft unseen.
      setStaleDraft(hasStaleYamlDraft(user, file.data.version));
      setBase(file.data);
      setText(draft ?? file.data.text);
      if (draft !== null && draft !== file.data.text) setRestored(1);
    }
  }, [base, file.data, file.isFetchedAfterMount, user]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const onSave = async () => {
    if (!base) return;
    setError(null);
    setConflict(false);
    setProblems([]);
    setSaved(false);
    setReloadFailed(null);
    try {
      const result = await save.mutateAsync({ version: base.version, text });
      const res = await file.refetch();
      const latest = res.data ?? { ...base, version: result.version, text };
      setBase(latest);
      setText(latest.text);
      setRestored(0);
      setRestart((prev) => [...new Set([...prev, ...(result.restart_required ?? [])])]);
      setSaved(true);
      focusNotes();
    } catch (err) {
      const failure = classifySaveFailure(err);
      switch (failure.kind) {
        case 'conflict':
          setConflict(true);
          break;
        case 'problems':
          setProblems(failure.problems);
          break;
        case 'written-not-reloaded': {
          // The file may hold the new text now, so show it as it is rather than the typed copy.
          const res = await file.refetch();
          if (res.data) {
            setBase(res.data);
            setText(res.data.text);
          } else {
            setError(res.error);
          }
          setReloadFailed(failure.message);
          break;
        }
        case 'error':
          setError(failure.error);
          break;
      }
    }
  };

  const discard = () => {
    if (!base) return;
    setText(base.text);
    setRestored(0);
    setProblems([]);
    setConflict(false);
    setError(null);
    focusNotes();
  };

  const loadLatest = async () => {
    const res = await file.refetch();
    if (res.data) {
      setBase(res.data);
      setText(res.data.text);
    }
    setRestored(0);
    setProblems([]);
    setConflict(false);
    setError(res.error ?? null);
  };

  const failed = dirty && (problems.length > 0 || conflict || error !== null);
  const showNotes = () => {
    const notes = document.getElementById('config-notes');
    notes?.scrollIntoView?.({ block: 'start' });
    notes?.focus({ preventScroll: true });
  };

  if (!base) {
    if (file.error) {
      return (
        <div className="retry-row">
          <ErrorLine error={file.error} />
          <Button onClick={() => void file.refetch()}>Try again</Button>
        </div>
      );
    }
    return (
      <div className="config-skel" role="status">
        <span className="sr-only">Loading config…</span>
        <span className="skel" />
      </div>
    );
  }

  return (
    <div className="config-yaml">
      {staleDraft ? (
        <Callout tone="info">The file changed on disk while you were away, so your earlier YAML edits were not restored.</Callout>
      ) : null}
      <ConfigNotes
        state={{ saved, restart, problems, conflict, reloadFailed, error }}
        onDismissRestart={() => setRestart([])}
        onLoadLatest={() => void loadLatest()}
        restored={restored}
        onDismissRestored={() => setRestored(0)}
      />
      <textarea
        className="config-yaml-text"
        aria-label="onett.yaml"
        value={text}
        spellCheck={false}
        wrap="off"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
          // Tab inserts two spaces, as YAML wants; Shift+Tab still moves focus.
          if (event.key !== 'Tab' || event.shiftKey) return;
          event.preventDefault();
          const el = event.currentTarget;
          const { selectionStart: start, selectionEnd: end, value } = el;
          setText(`${value.slice(0, start)}  ${value.slice(end)}`);
          requestAnimationFrame(() => {
            el.selectionStart = start + 2;
            el.selectionEnd = start + 2;
          });
        }}
      />
      {dirty ? (
        <SaveBar
          label="Unsaved edits"
          saving={save.isPending}
          failed={failed}
          onSave={() => void onSave()}
          onDiscard={discard}
          onShowProblems={showNotes}
        />
      ) : saved ? (
        <SavedBar restart={restart.length > 0} />
      ) : null}
    </div>
  );
}
