// The visual config editor: a list of the top-level sections on the left, the active section's
// fields on the right. Edits go into a change list; the draft shown is the file with those
// changes applied. Save sends the list in one request; nothing is written before that.
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth';
import { useSaveConfigDocument } from '../../queries';
import type { ConfigChange, ConfigDocument, ConfigProblem } from '../../types';
import { addChange, applyChanges, clearChange, problemsByPath } from '../../lib/configDoc';
import { hasStaleDraft, loadDraft, storeDraft } from '../../lib/configDraft';
import { findTerms, foundPaths } from '../../lib/configFind';
import { reviewLines } from '../../lib/configReview';
import { carriesSecret } from '../../lib/configSecrets';
import { cx } from '../../lib/format';
import { CONFIG_GROUPS, groupOfPath, groupSections, resolveGroup } from '../../lib/configGroups';
import { useParamState } from '../../useParamState';
import { Callout } from '../Callout';
import { Empty } from '../Empty';
import { ConfigNotes, SaveBar, SavedBar } from './SaveBar';
import { NodeEditor, type EditContext } from './ConfigSection';
import { classifySaveFailure } from './saveFailure';

const SAVED_MS = 4_000;

/** Moves focus to the notes block once the save bar has gone, so a keyboard user keeps their place. */
function focusNotes() {
  window.setTimeout(() => document.getElementById('config-notes')?.focus({ preventScroll: true }), 0);
}

const matches = (n: number) => `${n} match${n === 1 ? '' : 'es'}`;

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
  const me = useMe();
  const user = me?.username ?? '';
  // Edits left unsaved when the owner last navigated away come back, for this account only.
  // They come back only while the file is the version they were typed against.
  const [changes, setChanges] = useState<ConfigChange[]>(() => loadDraft(user, doc.version));
  const [restored, setRestored] = useState(() => loadDraft(user, doc.version).length);
  // Worked out before the first store below, which would remove a stale draft unseen.
  const [staleDraft] = useState(() => hasStaleDraft(user, doc.version));
  const [problems, setProblems] = useState<ConfigProblem[]>([]);
  const [conflict, setConflict] = useState(false);
  const [restart, setRestart] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [reloadFailed, setReloadFailed] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [sectionKey] = useParamState('section');
  const [entryKey] = useParamState('entry');
  const [find, setFind] = useParamState('find');
  const terms = useMemo(() => findTerms(find), [find]);

  const dirty = changes.length > 0;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  // Keep the unsaved edits where a page change cannot lose them. A save or Discard empties the
  // list, which removes the draft; unmounting deliberately leaves it in place. An edit that puts
  // a pasted secret where a variable name belongs is left out, so it never reaches storage.
  useEffect(
    () => storeDraft(user, doc.version, changes.filter((change) => !carriesSecret(doc.schema, change))),
    [user, doc.version, doc.schema, changes],
  );
  // Closing or reloading the tab would lose the edits that are not yet saved.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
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

  const failed = dirty && (problems.length > 0 || conflict || error !== null);
  const review = useMemo(() => reviewLines(doc.document, changes, doc.schema), [doc.document, changes, doc.schema]);
  const draft = useMemo(() => applyChanges(doc.document, changes), [doc.document, changes]);
  const problemMap = useMemo(() => problemsByPath(problems), [problems]);
  // ?section= names a group, or a top-level key from before the nav was grouped.
  const active = resolveGroup(sectionKey);
  const activeSections = useMemo(() => groupSections(active, doc.schema), [active, doc.schema]);

  const found = useMemo(() => {
    if (terms.length === 0) return new Set<string>();
    const rows = CONFIG_GROUPS.filter((g) => !g.link).flatMap((g) => groupSections(g, doc.schema));
    return foundPaths(rows, draft, terms);
  }, [terms, doc.schema, draft]);
  const searching = terms.length > 0;
  const foundIn = (id: string) => [...found].filter((p) => groupOfPath(p.split('.'))?.id === id).length;
  const groupsWithMatches = CONFIG_GROUPS.filter((g) => !g.link && foundIn(g.id) > 0).length;

  const ctx: EditContext = {
    draft,
    saved: doc.document,
    problems: problemMap,
    setValue: (path, value) => setChanges((prev) => addChange(prev, { op: 'set', path, value })),
    clearValue: (path) => setChanges((prev) => clearChange(doc.document, prev, path)),
    focusEntry: entryKey || undefined,
    found,
  };

  const discard = () => {
    setChanges([]);
    setRestored(0);
    setProblems([]);
    setConflict(false);
    setError(null);
    focusNotes();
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
        case 'written-not-reloaded':
          // The file may hold the new text now, so the edits are no longer a draft of it.
          await refetch();
          setChanges([]);
          setRestored(0);
          setReloadFailed(failure.message);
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
    setRestored(0);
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

  // Opens the group that holds `path` and brings the setting into view, so "which field" is never a search.
  const showProblem = (path: string, focus = true) => {
    const group = groupOfPath(path.split('.'));
    if (group && !group.link && group.id !== active.id) selectGroup(group.id);
    // The group's fields are drawn on the next render; wait for it before looking for the row.
    window.setTimeout(() => {
      const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(path) : path;
      const row = document.querySelector<HTMLElement>(`[data-path="${escaped}"]`);
      if (!row) return;
      row.scrollIntoView?.({ block: 'center' });
      row.classList.add('config-field--flash');
      window.setTimeout(() => row.classList.remove('config-field--flash'), 2_400);
      if (focus) row.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
    }, 60);
  };
  // Brings the first match into view without moving focus out of the search box. A heading has
  // no row to find, so then nothing happens.
  const showFirstMatch = () => {
    const paths = [...found];
    const first = paths.find((p) => groupOfPath(p.split('.'))?.id === active.id) ?? paths[0];
    if (first) showProblem(first, false);
  };
  const showNotes = () => {
    const notes = document.getElementById('config-notes');
    notes?.scrollIntoView?.({ block: 'start' });
    notes?.focus({ preventScroll: true });
  };

  return (
    <div className="config-editor">
      <div className="config-layout">
        <div className="config-side">
        <div className="config-find" role="search">
          <label className="config-find-label" htmlFor="config-find">Find a setting</label>
          <input
            id="config-find"
            type="search"
            className="config-input"
            value={find}
            autoComplete="off"
            spellCheck={false}
            aria-describedby="config-find-count"
            onChange={(event) => setFind(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && find) {
                event.preventDefault();
                setFind('');
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                showFirstMatch();
              }
            }}
          />
          <span id="config-find-count" className="config-find-count" role="status">
            {searching
              ? found.size === 0
                ? 'No matches'
                : `${matches(found.size)} in ${groupsWithMatches} group${groupsWithMatches === 1 ? '' : 's'}`
              : 'Searches names, help and paths.'}
          </span>
        </div>
        <label className="config-nav-select-label">
          <span>Settings group</span>
          <select className="config-input config-nav-select" aria-label="Settings group" value={active.id} onChange={(event) => selectGroup(event.target.value)}>
            {CONFIG_GROUPS.map((group) => {
              const n = changes.filter((change) => groupOfPath(change.path)?.id === group.id).length;
              const m = searching && !group.link ? foundIn(group.id) : 0;
              return <option key={group.id} value={group.id}>{`${group.label}${n > 0 ? ` (${n} unsaved)` : ''}${m > 0 ? ` (${matches(m)})` : ''}`}</option>;
            })}
          </select>
        </label>
        <nav className="config-nav" aria-label="Config sections">
          {CONFIG_GROUPS.map((group) => {
            if (group.link) {
              return (
                <Link key={group.id} to={group.link} className="config-nav-item">
                  <span>{group.label}</span>
                  <span className="config-nav-away" aria-hidden="true">→</span>
                </Link>
              );
            }
            const on = group.id === active.id;
            const unsavedCount = changes.filter((change) => groupOfPath(change.path)?.id === group.id).length;
            const unsaved = unsavedCount > 0;
            const broken = [...problemMap.keys()].some((p) => groupOfPath(p.split('.'))?.id === group.id);
            const hits = searching ? foundIn(group.id) : 0;
            const notes = [unsaved && 'unsaved changes', broken && 'has problems', hits > 0 && matches(hits)].filter(Boolean).join(', ');
            return (
              <button
                key={group.id}
                type="button"
                className={cx('config-nav-item', on && 'active', searching && hits === 0 && 'config-nav-item--dim')}
                aria-current={on ? 'true' : undefined}
                onClick={() => {
                  selectGroup(group.id);
                }}
              >
                <span>{group.label}</span>
                {hits > 0 ? <span className="config-nav-found" aria-hidden="true">{hits}</span> : null}
                {unsaved ? (
                  <span className="st tone-warn config-nav-mark" aria-hidden="true"><span className="st-mark" />{unsavedCount}</span>
                ) : null}
                {broken ? <span className="st tone-danger config-nav-mark" aria-hidden="true"><span className="st-mark" /></span> : null}
                {notes ? <span className="sr-only"> ({notes})</span> : null}
              </button>
            );
          })}
        </nav>
        </div>

        <div className="config-body">
          {active.id === 'channels' ? (
            <div className="config-channel-setup">
              <p>Setting up Telegram, Discord or ntfy? The Setup tab does it step by step, token included.</p>
              <button type="button" className="link-button" onClick={onOpenSetup}>Open Setup</button>
            </div>
          ) : null}
          {staleDraft ? (
            <Callout tone="info">The file changed on disk while you were away, so your earlier unsaved edits were not restored.</Callout>
          ) : null}
          <ConfigNotes
            state={{ saved, restart, problems, conflict, reloadFailed, error }}
            onDismissRestart={() => setRestart([])}
            onLoadLatest={() => void loadLatest()}
            restartAddr={savedAddr(doc.document)}
            onShowProblem={showProblem}
            restored={restored}
            onDismissRestored={() => setRestored(0)}
          />
          {searching ? (
            <div className="config-find-result" role="status">
              {found.size === 0 ? (
                <span>No setting matches “{find.trim()}”. Check the spelling, or try a word from the setting’s name.</span>
              ) : foundIn(active.id) === 0 ? (
                <>
                  <span>Nothing in {active.label} matches “{find.trim()}”. Matches are in:</span>
                  {CONFIG_GROUPS.filter((g) => !g.link && foundIn(g.id) > 0).map((g) => (
                    <button key={g.id} type="button" className="link-button" onClick={() => selectGroup(g.id)}>{g.label} ({foundIn(g.id)})</button>
                  ))}
                </>
              ) : (
                <span>{matches(foundIn(active.id))} in {active.label}.</span>
              )}
              <button type="button" className="link-button" onClick={() => setFind('')}>Clear search</button>
            </div>
          ) : null}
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
          failed={failed}
          review={review}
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
