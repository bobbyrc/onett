// The visual config editor: a list of the top-level sections on the left, the active section's
// fields on the right. Edits go into a change list; the draft shown is the file with those
// changes applied. Save sends the list in one request; nothing is written before that.
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useSaveConfigDocument } from '../../queries';
import type { ConfigChange, ConfigDocument, ConfigProblem } from '../../types';
import { addChange, applyChanges, clearChange, problemsByPath } from '../../lib/configDoc';
import { cx } from '../../lib/format';
import { CONFIG_GROUPS, groupOfPath, groupSections, resolveGroup } from '../../lib/configGroups';
import { useParamState } from '../../useParamState';
import { Empty } from '../Empty';
import { ConfigNotes, SaveBar } from './SaveBar';
import { NodeEditor, type EditContext } from './ConfigSection';
import { classifySaveFailure } from './saveFailure';

const SAVED_MS = 4_000;

/** server.addr from the saved document, or undefined when unset. */
function savedAddr(document: unknown): string | undefined {
  const addr = (document as { server?: { addr?: unknown } } | null)?.server?.addr;
  return typeof addr === 'string' ? addr : undefined;
}

export function ConfigEditor({
  doc,
  refetch,
  onDirtyChange,
  onOpenSetup,
}: {
  doc: ConfigDocument;
  /** Refetches the document, so the editor starts again from the file on disk after a save. */
  refetch: () => Promise<{ error: unknown }>;
  onDirtyChange: (dirty: boolean) => void;
  onOpenSetup: () => void;
}) {
  const save = useSaveConfigDocument();
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const [changes, setChanges] = useState<ConfigChange[]>([]);
  const [problems, setProblems] = useState<ConfigProblem[]>([]);
  const [conflict, setConflict] = useState(false);
  const [restart, setRestart] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [reloadFailed, setReloadFailed] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [sectionKey] = useParamState('section');
  const [entryKey] = useParamState('entry');

  const dirty = changes.length > 0;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  // Leaving the editor (or switching to YAML) takes its unsaved state with it.
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  // Opening the editor again (after the YAML tab) reads the file now, not a copy from earlier.
  useEffect(() => {
    void refetch();
  }, [refetch]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const draft = useMemo(() => applyChanges(doc.document, changes), [doc.document, changes]);
  const problemMap = useMemo(() => problemsByPath(problems), [problems]);
  // ?section= names a group, or a top-level key from before the nav was grouped.
  const active = resolveGroup(sectionKey);
  const activeSections = useMemo(() => groupSections(active, doc.schema), [active, doc.schema]);

  const ctx: EditContext = {
    draft,
    saved: doc.document,
    problems: problemMap,
    setValue: (path, value) => setChanges((prev) => addChange(prev, { op: 'set', path, value })),
    clearValue: (path) => setChanges((prev) => clearChange(doc.document, prev, path)),
    focusEntry: entryKey || undefined,
  };

  const discard = () => {
    setChanges([]);
    setProblems([]);
    setConflict(false);
    setError(null);
  };

  const onSave = async () => {
    setError(null);
    setConflict(false);
    setProblems([]);
    setSaved(false);
    setReloadFailed(null);
    try {
      const result = await save.mutateAsync({ version: doc.version, changes });
      await refetch();
      setChanges([]);
      setRestart((prev) => [...new Set([...prev, ...(result.restart_required ?? [])])]);
      setSaved(true);
    } catch (err) {
      const failure = classifySaveFailure(err);
      switch (failure.kind) {
        case 'conflict':
          setConflict(true);
          break;
        case 'problems':
          setProblems(failure.problems);
          break;
        case 'written-not-reloaded':
          // The file may hold the new text now, so the edits are no longer a draft of it.
          await refetch();
          setChanges([]);
          setReloadFailed(failure.message);
          break;
        case 'rolled-back':
          setError(new Error(`Save failed; Onett restored the previous settings. ${failure.message}`));
          break;
        case 'restore-failed':
          setError(new Error(`Save failed; Onett could not restore the previous settings. The attempted settings may remain on disk and take effect after restart. ${failure.message}`));
          break;
        case 'error':
          setError(failure.error);
          break;
      }
    }
  };

  const loadLatest = async () => {
    const res = await refetch();
    setChanges([]);
    setProblems([]);
    setConflict(false);
    setError(res.error ?? null);
  };

  const count = changes.length;
  const selectGroup = (id: string) => {
    const group = CONFIG_GROUPS.find((candidate) => candidate.id === id);
    if (!group) return;
    if (group.link) {
      navigate(group.link);
      return;
    }
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('section', group.id);
      next.delete('entry');
      return next;
    }, { replace: true });
  };

  return (
    <div className="config-editor">
      <div className="config-layout">
        <label className="config-nav-select-label">
          <span>Settings group</span>
          <select className="config-input config-nav-select" aria-label="Settings group" value={active.id} onChange={(event) => selectGroup(event.target.value)}>
            {CONFIG_GROUPS.map((group) => <option key={group.id} value={group.id}>{group.label}</option>)}
          </select>
        </label>
        <nav className="config-nav" aria-label="Config sections">
          {CONFIG_GROUPS.map((group) => {
            if (group.link) {
              return (
                <Link key={group.id} to={group.link} className="config-nav-item">
                  <span>{group.label}</span>
                </Link>
              );
            }
            const on = group.id === active.id;
            const unsaved = changes.some((change) => groupOfPath(change.path)?.id === group.id);
            const broken = [...problemMap.keys()].some((p) => groupOfPath(p.split('.'))?.id === group.id);
            const notes = [unsaved && 'unsaved changes', broken && 'has problems'].filter(Boolean).join(', ');
            return (
              <button
                key={group.id}
                type="button"
                className={cx('config-nav-item', on && 'active')}
                aria-current={on ? 'true' : undefined}
                onClick={() => {
                  selectGroup(group.id);
                }}
              >
                <span>{group.label}</span>
                {unsaved ? <span className="config-lamp lamp-call" aria-hidden="true" /> : null}
                {broken ? <span className="config-lamp lamp-stop" aria-hidden="true" /> : null}
                {notes ? <span className="sr-only"> ({notes})</span> : null}
              </button>
            );
          })}
        </nav>

        <div className="config-body">
          {active.id === 'channels' ? (
            <div className="config-channel-setup">
              <p>Setting up Telegram, Discord or ntfy? The Setup tab does it step by step, token included.</p>
              <button type="button" className="link-button" onClick={onOpenSetup}>Open Setup</button>
            </div>
          ) : null}
          <ConfigNotes
            state={{ saved, restart, problems, conflict, reloadFailed, error }}
            onDismissRestart={() => setRestart([])}
            onLoadLatest={() => void loadLatest()}
            restartAddr={savedAddr(doc.document)}
          />
          {activeSections.length > 0 ? (
            activeSections.map(({ path, node }) => (
              <NodeEditor key={path.join('.')} node={node} path={path} ctx={ctx} nested={false} />
            ))
          ) : (
            <Empty>The schema has no sections.</Empty>
          )}
        </div>
      </div>

      {dirty ? (
        <SaveBar
          label={`${count} unsaved change${count === 1 ? '' : 's'}`}
          saving={save.isPending}
          onSave={() => void onSave()}
          onDiscard={discard}
        />
      ) : null}
    </div>
  );
}
