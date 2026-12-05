import './Loops.css';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCan } from '../auth';
import { useRunLoop, useLoops, useConfigDocument, useSaveConfigDocument } from '../queries';
import { Button } from '../components/Button';
import { Empty } from '../components/Empty';
import { ErrorLine } from '../components/ErrorLine';
import { PageHeader } from '../components/PageHeader';
import { RelTime } from '../components/RelTime';
import type { ConfigDocument, LoopView, SchemaNode } from '../types';
import { GLOBAL_PROJECT, loopGrid } from '../lib/loopGrid';
import { loopLabel, loopStatusWord } from '../lib/loopLabel';
import { formatGoDuration } from '../lib/format';
import { loopHealth } from '../lib/projects';
import { parseTime } from '../lib/time';
import { builtInLoopDefaults, loopChanges, loopSchema, loopEnabledChoice, projectLoopValue, validLoopDuration } from '../lib/loopConfig';
import { classifySaveFailure } from '../components/config/saveFailure';

const projectLabel = (project: string) => (project === GLOBAL_PROJECT ? 'all projects' : project);
const projectEditKey = (project: string, loop: string) => JSON.stringify([project, loop]);
function parseProjectEditKey(key: string): [string, string] {
  return JSON.parse(key) as [string, string];
}
type EnabledChoice = 'default' | 'on' | 'off' | 'reference';
const enabledChoiceValue = (choice: EnabledChoice): boolean | null | undefined => choice === 'default' ? null : choice === 'on' ? true : choice === 'off' ? false : undefined;
const asRecord = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};

function factoryInterval(document: ConfigDocument, name: string): string {
  const loops = asRecord(asRecord(document.document).loops);
  const interval = asRecord(loops[name]).every;
  return typeof interval === 'string' ? interval : builtInLoopDefaults(loopSchema(document).find((node) => node.key === name)).every;
}

function Status({ loop }: { loop: LoopView }) {
  const health = loopHealth(loop);
  return <span className="loop-status"><span className={`loop-lamp loop-lamp-${health}`} aria-hidden="true" /><span className={health === 'danger' ? 'danger-text' : health === 'muted' ? 'muted' : undefined}>{loopStatusWord(loop)}</span></span>;
}

function Schedule({ loop }: { loop: LoopView }) {
  const next = loop.enabled && parseTime(loop.next_run_at);
  return <><span className={loop.enabled ? undefined : 'muted'}>every {formatGoDuration(loop.every)}</span>{next ? <span className="loop-sub muted">next <RelTime value={loop.next_run_at} /></span> : null}</>;
}

function LastRun({ loop }: { loop: LoopView }) {
  return <>{parseTime(loop.last_run_at) ? <span><RelTime value={loop.last_run_at} />{loop.item_count ? <span className="muted">{' · '}{loop.item_count} {loop.item_count === 1 ? 'item' : 'items'}</span> : null}</span> : <span className="muted">never</span>}{loop.last_error ? <span className="loop-sub danger-text loop-error" title={loop.last_error}>{loop.last_error}</span> : null}</>;
}

function LoopName({ name }: { name: string }) {
  return <span className="loop-label">{loopLabel(name)}</span>;
}

function Problem({ text }: { text: string }) {
  if (!text) return null;
  if (text.startsWith('Configure a factory update command before turning Self-update on.')) return <p className="error-line" role="alert">Configure a factory update command before turning Self-update on. <Link to="/config?section=self-update">Self-update settings</Link></p>;
  if (text.startsWith('Configure a project update command before turning Self-update on.')) return <p className="error-line" role="alert">Configure an update command for this project before turning Self-update on. <Link to="/config?section=projects">Project settings</Link></p>;
  if (text.startsWith('Onett couldn’t save Self-update as On.')) return <p className="error-line" role="alert">Onett couldn’t save Self-update as On. Configure an update command in <Link to="/config?section=self-update">Self-update settings</Link>, or choose a different Enabled setting.</p>;
  if (text.startsWith('Onett couldn’t save Self-update as On for this project.')) return <p className="error-line" role="alert">Onett couldn’t save Self-update as On for this project. Configure an update command in <Link to="/config?section=projects">Project settings</Link>, or choose a different Enabled setting.</p>;
  return <p className="error-line" role="alert">{text}</p>;
}

function helpFor(node: SchemaNode | undefined, name: string): string {
  if (name === 'retro') return 'Retro is enabled by default only for the self project because it spends agent time.';
  if (name === 'self_update') return 'Self-update only applies to the self project and needs an update command. Without a configured or inferred command, it stays Off.';
  return node?.help ?? '';
}

export function Loops() {
  const loops = useLoops();
  const runLoop = useRunLoop();
  const canOperate = useCan('operate');
  const isOwner = useCan('administer');
  const doc = useConfigDocument(isOwner);
  const save = useSaveConfigDocument();
  const [factoryOpen, setFactoryOpen] = useState(false);
  const [factoryLoop, setFactoryLoop] = useState('issue_intake');
  const [pendingFactoryLoop, setPendingFactoryLoop] = useState<string | null>(null);
  const [factoryEnabled, setFactoryEnabled] = useState<EnabledChoice>('default');
  const [factoryEnabledEdited, setFactoryEnabledEdited] = useState(false);
  const [factoryEvery, setFactoryEvery] = useState('');
  const [factoryEveryDefault, setFactoryEveryDefault] = useState(true);
  const [factoryEveryEdited, setFactoryEveryEdited] = useState(false);
  const [projectEdit, setProjectEdit] = useState<string | null>(null);
  const [projectEnabled, setProjectEnabled] = useState<EnabledChoice>('default');
  const [projectEnabledEdited, setProjectEnabledEdited] = useState(false);
  const [projectEvery, setProjectEvery] = useState('');
  const [projectEveryOverridden, setProjectEveryOverridden] = useState(false);
  const [projectEveryEdited, setProjectEveryEdited] = useState(false);
  const [draftDocument, setDraftDocument] = useState<ConfigDocument | undefined>(undefined);
  const [conflict, setConflict] = useState(false);
  const [latestConflictRefresh, setLatestConflictRefresh] = useState(false);
  const [runtimeStale, setRuntimeStale] = useState(false);
  const [runtimeConflictStale, setRuntimeConflictStale] = useState(false);
  const [confirmedWriteAwaitingRefresh, setConfirmedWriteAwaitingRefresh] = useState(false);
  const [projectErrors, setProjectErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reloadHookError, setReloadHookError] = useState('');
  const [reloading, setReloading] = useState(false);
  const [loadingLatest, setLoadingLatest] = useState(false);
  const focusProjectEditAfterClose = useRef<string | null>(null);
  const focusFactoryEditAfterClose = useRef(false);
  const editorBusy = save.isPending || reloading || loadingLatest;

  useEffect(() => {
    if (projectEdit || !focusProjectEditAfterClose.current) return;
    const key = focusProjectEditAfterClose.current;
    focusProjectEditAfterClose.current = null;
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-loop-edit-key]')).filter((button) => button.dataset.loopEditKey === key);
    (buttons.find((button) => button.getClientRects().length > 0) ?? buttons[0])?.focus();
  }, [projectEdit]);

  useEffect(() => {
    if (factoryOpen || !focusFactoryEditAfterClose.current) return;
    focusFactoryEditAfterClose.current = false;
    document.querySelector<HTMLButtonElement>('[data-loop-factory-edit]')?.focus();
  }, [factoryOpen]);

  const list = loops.data ?? [];
  useEffect(() => {
    if (!projectEdit || !loops.isSuccess) return;
    const [project, name] = parseProjectEditKey(projectEdit);
    if ((loops.data ?? []).some((loop) => loop.project === project && loop.name === name)) return;
    setProjectEdit(null);
    setConflict(false);
    setError('');
    setNotice(`${loopLabel(name)} for ${projectLabel(project)} disappeared from the runtime list. Its editor closed; any unsaved edits were discarded.`);
  }, [loops.data, loops.isSuccess, projectEdit]);
  const grid = loopGrid(list);
  const groups = grid.names.map((name) => ({ name, loops: grid.projects.map((project) => grid.cell(name, project)).filter((loop): loop is LoopView => loop !== undefined) }));
  const enabled = list.filter((l) => l.enabled).length;
  const failing = list.filter((l) => loopHealth(l) === 'danger').length;
  const schema = doc.data ? loopSchema(doc.data) : [];
  const selectedSchema = schema.find((node) => node.key === factoryLoop);
  const selectedDefaults = builtInLoopDefaults(selectedSchema);
  const configObject = asRecord(doc.data?.document);
  const loopsConfig = asRecord(configObject.loops);
  const selfProject = typeof configObject.self_project === 'string' ? configObject.self_project : '';
  const selfUpdateCommand = typeof asRecord(loopsConfig.self_update).command === 'string' && (asRecord(loopsConfig.self_update).command as string).trim() !== '';
  const factoryDraftDirty = (() => {
    if (!draftDocument) return false;
    const saved = asRecord(asRecord(draftDocument.document).loops);
    const selected = asRecord(saved[factoryLoop]);
    const enabled = loopEnabledChoice(selected.enabled);
    const every = typeof selected.every === 'string' ? selected.every : builtInLoopDefaults(schema.find((item) => item.key === factoryLoop)).every;
    return factoryEnabled !== enabled || factoryEvery !== every || factoryEveryDefault !== (typeof selected.every !== 'string') || (factoryEveryEdited && factoryEveryDefault && selected.every !== undefined);
  })();

  const openFactory = () => {
    if (projectEdit || !doc.data) return;
    setDraftDocument(doc.data);
    setError(''); setNotice(''); setConflict(false); setFactoryOpen(true);
    const settings = asRecord(loopsConfig[factoryLoop]);
    setFactoryEnabled(loopEnabledChoice(settings.enabled));
    setFactoryEnabledEdited(false);
    setFactoryEvery(typeof settings.every === 'string' ? settings.every : selectedDefaults.every);
    setFactoryEveryDefault(typeof settings.every !== 'string');
    setFactoryEveryEdited(false);
  };

  const loadLatest = async () => {
    setLoadingLatest(true);
    let latest;
    let latestLoops;
    try {
      [latest, latestLoops] = await Promise.all([doc.refetch(), loops.refetch()]);
    } catch {
      setError('Couldn’t load latest settings. Your draft is still here. Try again.');
      setLoadingLatest(false);
      return;
    }
    if (latest.isError || !latest.data || (latestLoops && latestLoops.isError)) {
      if (latest.data && latestLoops?.isError) {
        setRuntimeStale(true);
        setRuntimeConflictStale(true);
      }
      setError(latestLoops?.isError
        ? 'Couldn’t refresh the loop status. Your controls are still locked. Try loading latest settings again.'
        : 'Couldn’t load latest settings. Your draft is still here. Try again.');
      setLoadingLatest(false);
      return;
    }
    // The config document is authoritative for writes; runtime rows remain the effective
    // display state. Raw YAML cannot be compared directly with normalized and conditional loops.
    setRuntimeStale(false);
    setRuntimeConflictStale(false);
    if (!projectEdit && !factoryOpen) {
      setDraftDocument(latest.data);
      setConflict(false);
      setLatestConflictRefresh(false);
      setError('Latest settings loaded. You can make a new edit; the rejected change was not replayed.');
    } else {
      setLatestConflictRefresh(true);
      setError('Latest settings loaded. Your draft is still here; cancel and reopen to edit the current version.');
    }
    setLoadingLatest(false);
  };

  const closeProjectEditor = (key: string) => {
    focusProjectEditAfterClose.current = key;
    setProjectEdit(null);
    if (latestConflictRefresh) {
      setConflict(false);
      setLatestConflictRefresh(false);
      setError('Latest settings are ready. You can make a new edit; the rejected change was not replayed.');
    }
  };

  const closeFactoryEditor = () => {
    focusFactoryEditAfterClose.current = true;
    setFactoryOpen(false);
    setPendingFactoryLoop(null);
    setError('');
    if (latestConflictRefresh) {
      setConflict(false);
      setLatestConflictRefresh(false);
      setError('Latest settings are ready. You can make a new edit; the rejected change was not replayed.');
    }
  };

  const refreshRuntime = async (writeConfirmed = false): Promise<{ rows?: LoopView[]; failed: boolean }> => {
    const recoveringStaleSettings = runtimeStale;
    const confirmedWrite = writeConfirmed || confirmedWriteAwaitingRefresh;
    setReloading(true);
    try {
      const [runtime, settings] = await Promise.all([loops.refetch(), doc.refetch()]);
      if (runtime.isError || settings.isError) {
        setNotice(confirmedWrite
          ? 'Settings saved. Onett couldn’t reload the settings.'
          : 'Loop data could not be refreshed. The rejected change was not saved.');
        if (writeConfirmed) setConfirmedWriteAwaitingRefresh(true);
        setRuntimeStale(true);
        return { rows: runtime.data, failed: true };
      }
      if (settings.data && !projectEdit && !factoryOpen) setDraftDocument(settings.data);
      setError('');
      if (recoveringStaleSettings) {
        setNotice(reloadHookError
          ? 'Loop data refreshed. The daemon reload hook still failed.'
          : 'Loop data refreshed.');
      }
      setRuntimeStale(false);
      setRuntimeConflictStale(false);
      setConfirmedWriteAwaitingRefresh(false);
      return { rows: runtime.data, failed: false };
    }
    catch {
      setNotice(confirmedWrite
        ? 'Settings saved. Onett couldn’t reload the settings.'
        : 'Loop data could not be refreshed. The rejected change was not saved.');
      if (writeConfirmed) setConfirmedWriteAwaitingRefresh(true);
      setRuntimeStale(true);
      return { failed: true };
    }
    finally { setReloading(false); }
  };

  const submit = async (loop: string, project: string | undefined, values: { enabled?: boolean | null; every?: string | null }, done: () => void, message: string, base = doc.data) => {
    if (!base || conflict) return;
    if (project) setProjectErrors((previous) => ({ ...previous, [projectEditKey(project, loop)]: '' }));
    const changes = loopChanges(base, loop, values, project);
    const changedInterval = changes.find((change) => change.op === 'set' && change.path.at(-1) === 'every');
    if (changedInterval && !validLoopDuration(String(changedInterval.value))) { setError('Enter a duration greater than zero, such as 30s, 5m or 1h.'); return; }
    const baseLoops = asRecord(asRecord(base.document).loops);
    const factoryCommand = asRecord(baseLoops.self_update).command;
    if (!project && loop === 'self_update' && values.enabled === true && !(typeof factoryCommand === 'string' && factoryCommand.trim())) { setError('Configure a factory update command before turning Self-update on.'); return; }
    if (!changes.length) { done(); return; }
    setError(''); setNotice(''); setConfirmedWriteAwaitingRefresh(false);
    try {
      setConflict(false);
      await save.mutateAsync({ version: base.version, changes });
      setConfirmedWriteAwaitingRefresh(true);
      setReloadHookError('');
      done(); setNotice(message);
      const refreshed = await refreshRuntime(true);
      const effective = project && refreshed.rows?.find((row) => row.name === loop && row.project === project);
      if (!refreshed.failed && effective) {
        setNotice(`Saved ${loopLabel(loop)} settings for ${project}. ${effective.enabled ? `Runs every ${formatGoDuration(effective.every)}.` : `Is off; interval is ${formatGoDuration(effective.every)}.`}`);
      }
    } catch (err) {
      const failure = classifySaveFailure(err);
      if (failure.kind === 'written-not-reloaded') {
        setConfirmedWriteAwaitingRefresh(true);
        setReloadHookError(`Settings were applied, but Onett couldn’t reload the settings. Refreshing page data doesn’t retry that reload hook: ${failure.message}`);
        setRuntimeStale(true);
        done();
      } else if (failure.kind === 'rolled-back') {
        setError(`Save failed; Onett restored the previous settings. Your draft is still here. Daemon reload failed: ${failure.message}`);
      } else if (failure.kind === 'restore-failed') {
        setError(`Save failed; Onett could not restore the previous settings. The attempted settings may remain on disk and take effect after restart. Your draft is still here. Daemon reload failed: ${failure.message}`);
      } else if (failure.kind === 'conflict') {
        setConflict(true);
        setError('Settings changed while you were editing.');
      } else setError(failure.kind === 'problems'
        ? failure.problems.map((p) => p.message).join(' ') || (err instanceof Error ? err.message : 'Loop settings were refused.')
        : err instanceof Error ? err.message : 'Loop settings couldn’t be saved.');
      const missingUpdateCommand = failure.kind === 'problems'
        ? failure.problems.find((problem) => problem.path.includes('loops.self_update.command') && /required/i.test(problem.message))
        : failure.kind === 'error' && err instanceof Error && /(?:projects\.[^.]+\.)?loops\.self_update\.command.*required/i.test(err.message) ? { path: err.message.includes('projects.') ? 'projects' : 'loops' } : undefined;
      if (loop === 'self_update' && values.enabled === true && missingUpdateCommand) {
        const isProjectCommand = missingUpdateCommand.path.startsWith('projects.');
        const hint = isProjectCommand ? 'Configure a project update command before turning Self-update on.' : 'Configure a factory update command before turning Self-update on.';
        if (project) setProjectErrors((previous) => ({ ...previous, [projectEditKey(project, loop)]: hint }));
        else setError(hint);
      }
    }
  };

  const toggleProjectEnabled = (loop: LoopView, enabled: boolean) => {
    const projectValue = projectLoopValue(doc.data!, loop.project, loop.name, 'enabled');
    const factoryValue = asRecord(asRecord(doc.data!.document).loops)[loop.name] as Record<string, unknown> | undefined;
    const savedChoice = loopEnabledChoice(projectValue !== undefined ? projectValue : factoryValue?.enabled);
    const savedEnabled = savedChoice === 'on' ? true : savedChoice === 'off' ? false : projectValue === undefined && factoryValue?.enabled === undefined
      ? builtInLoopDefaults(schema.find((node) => node.key === loop.name)).enabled
      : undefined;
    if (savedEnabled === enabled) {
      setNotice(`${loopLabel(loop.name)} for ${loop.project} already follows the saved Enabled setting.`);
      return;
    }
    void submit(loop.name, loop.project, { enabled }, () => {}, `Turned ${enabled ? 'on' : 'off'} ${loopLabel(loop.name)} for ${loop.project}.`);
  };

  const runButton = (loop: LoopView) => {
    const pending = runLoop.isPending && runLoop.variables?.name === loop.name && runLoop.variables.project === loop.project;
    return <Button variant="secondary" className="loop-run" disabled={pending} aria-busy={pending} aria-label={pending ? undefined : `Run ${loopLabel(loop.name)} for ${projectLabel(loop.project)}`} onClick={() => runLoop.mutate({ name: loop.name, project: loop.project })}>{pending ? 'Running…' : 'Run'}</Button>;
  };

  const projectControls = (loop: LoopView) => {
    if (!isOwner || loop.name === 'triggers' || !doc.data) return null;
    const editKey = projectEditKey(loop.project, loop.name);
    const active = projectEdit === editKey;
    const otherEditorOpen = Boolean(projectEdit && !active);
    const controlsDisabled = factoryOpen || conflict || runtimeConflictStale || otherEditorOpen || save.isPending || reloading || loadingLatest;
    const overrideEnabled = projectLoopValue(doc.data, loop.project, loop.name, 'enabled');
    const enabledChoice = loopEnabledChoice(overrideEnabled);
    const factoryEnabled = asRecord(asRecord(doc.data.document).loops)[loop.name] as Record<string, unknown> | undefined;
    const effectiveEnabledUnresolved = loopEnabledChoice(overrideEnabled !== undefined ? overrideEnabled : factoryEnabled?.enabled) === 'reference';
    const overrideEvery = projectLoopValue(doc.data, loop.project, loop.name, 'every');
    const hasIntervalOverride = overrideEvery !== undefined;
    const source = `Enabled ${overrideEnabled !== undefined ? 'override' : 'inherited'} · interval ${hasIntervalOverride ? 'override' : 'inherited'}`;
    const savedMessage = `Saved ${loopLabel(loop.name)} settings for ${loop.project}.`;
    const conditionalHelp = loop.name === 'retro' || loop.name === 'self_update' ? helpFor(schema.find((node) => node.key === loop.name), loop.name) : '';
    const keepsEnabledReference = loopEnabledChoice(projectLoopValue(draftDocument ?? doc.data!, loop.project, loop.name, 'enabled')) === 'reference';
    return <div className="loop-edit-inline"><span className="muted small">{source}{loop.name === 'self_update' && loop.project !== selfProject ? ' · self project only' : ''}</span>{!active ? <div className="loop-inline-actions">{loop.name === 'retro' || loop.name === 'self_update' ? <select disabled={controlsDisabled || runtimeStale} aria-label={`Enabled for ${loopLabel(loop.name)} for ${projectLabel(loop.project)}`} value={enabledChoice} onChange={(event) => { setProjectErrors({}); setError(''); setProjectEnabled(event.target.value as EnabledChoice); setProjectEnabledEdited(true); setProjectEdit(editKey); setDraftDocument(doc.data); setProjectEvery(typeof overrideEvery === 'string' ? overrideEvery : loop.every); setProjectEveryOverridden(hasIntervalOverride); setProjectEveryEdited(false); }}><option value="default">Use factory default</option>{enabledChoice === "reference" ? <option value="reference">Keep configured value</option> : null}<option value="on">On</option><option value="off">Off</option></select> : <><label className="loop-toggle"><input aria-label={`Enable ${loopLabel(loop.name)} for ${projectLabel(loop.project)}`} type="checkbox" disabled={controlsDisabled || runtimeStale || effectiveEnabledUnresolved} checked={loop.enabled} onChange={(event) => toggleProjectEnabled(loop, event.target.checked)} /> Enabled</label>{effectiveEnabledUnresolved ? <span className="muted small">Use Edit schedule to set Enabled explicitly.</span> : null}</>}<Button variant="secondary" data-loop-edit-key={editKey} disabled={controlsDisabled} onClick={() => { setError(''); setProjectEdit(editKey); setDraftDocument(doc.data); setProjectEnabled(enabledChoice); setProjectEnabledEdited(false); setProjectEvery(typeof overrideEvery === 'string' ? overrideEvery : loop.every); setProjectEveryOverridden(hasIntervalOverride); setProjectEveryEdited(false); }}>{loop.name === 'retro' || loop.name === 'self_update' ? 'Edit' : 'Edit schedule'} <span className="sr-only">{loopLabel(loop.name)} for {projectLabel(loop.project)}</span></Button></div> : <><p className="muted small loop-conditional-help">{conditionalHelp}</p><div className="loop-editor-fields"><label>Enabled<select disabled={editorBusy} value={projectEnabled} onChange={(event) => { setProjectEnabled(event.target.value as EnabledChoice); setProjectEnabledEdited(true); }}><option value="default">Use factory default</option>{keepsEnabledReference ? <option value="reference">Keep configured value</option> : null}<option value="on">On</option><option value="off">Off</option></select></label><label>Run every<input disabled={editorBusy} value={projectEvery} onChange={(event) => { setProjectEvery(event.target.value); setProjectEveryOverridden(true); setProjectEveryEdited(true); }} placeholder="For example 30s, 5m or 1h" /></label><Button variant="secondary" disabled={editorBusy || !projectEveryOverridden} onClick={() => { setProjectEvery(factoryInterval(doc.data!, loop.name)); setProjectEveryOverridden(false); setProjectEveryEdited(true); }}>Use factory interval</Button><div className="loop-editor-actions"><Button disabled={editorBusy || conflict} onClick={() => void submit(loop.name, loop.project, { ...(projectEnabledEdited && enabledChoiceValue(projectEnabled) !== undefined ? { enabled: enabledChoiceValue(projectEnabled) } : {}), ...(projectEveryEdited ? { every: projectEveryOverridden ? projectEvery : null } : {}) }, () => { closeProjectEditor(editKey); setProjectErrors((previous) => ({ ...previous, [editKey]: '' })); }, savedMessage, draftDocument ?? undefined)}>Save</Button><Button variant="secondary" disabled={editorBusy} onClick={() => { closeProjectEditor(editKey); setError(''); }}>Cancel</Button><Button variant="secondary" disabled={editorBusy} onClick={() => { setProjectEnabled('default'); setProjectEnabledEdited(true); setProjectEvery(factoryInterval(doc.data!, loop.name)); setProjectEveryOverridden(false); setProjectEveryEdited(true); setError(''); }}>Reset project override</Button></div><Problem text={projectErrors[editKey] || error} />{conflict ? <Button variant="secondary" disabled={loadingLatest} onClick={() => void loadLatest()}>Load latest settings</Button> : null}</div></>}</div>;
  };

  return <>
    <PageHeader title="Loops" />
    <ErrorLine error={loops.error} />
    {isOwner ? <div className="loop-factory-actions"><Button variant="secondary" data-loop-factory-edit disabled={editorBusy || conflict || runtimeConflictStale || Boolean(projectEdit) || (!factoryOpen && !doc.data)} onClick={factoryOpen ? closeFactoryEditor : openFactory}>Edit factory defaults</Button></div> : null}
    {isOwner && doc.error && !doc.data ? <div className="loop-load-error" role="alert"><span>Couldn’t load loop settings. Factory defaults are unavailable until settings load.</span><Button variant="secondary" onClick={() => void doc.refetch()}>Try again</Button></div> : null}
    {notice ? <p className="muted small" role="status">{notice}</p> : null}
    <Problem text={reloadHookError} />
    {!projectEdit && !factoryOpen ? <Problem text={error} /> : null}
    {!projectEdit && !factoryOpen && conflict ? <Button variant="secondary" disabled={loadingLatest} onClick={() => void loadLatest()}>Load latest settings</Button> : null}
    {factoryOpen ? <section className="loop-factory-panel" aria-label="Factory loop defaults">
      <h2>Factory loop defaults</h2><p className="muted">Defaults apply to projects without an override for that setting.</p>
      {doc.isLoading && !doc.data ? <p>Loading settings…</p> : doc.error && !doc.data ? <><p>Couldn’t load settings. Your draft is still here.</p><Button variant="secondary" onClick={() => void loadLatest()}>Try again</Button></> : <>
        <label>Loop<select disabled={editorBusy} value={factoryLoop} onChange={(event) => { const next = event.target.value; if (factoryDraftDirty) { setPendingFactoryLoop(next); return; } setFactoryLoop(next); const settings = asRecord(loopsConfig[next]); const node = schema.find((item) => item.key === next); const builtin = builtInLoopDefaults(node); setFactoryEnabled(loopEnabledChoice(settings.enabled)); setFactoryEnabledEdited(false); setFactoryEvery(typeof settings.every === 'string' ? settings.every : builtin.every); setFactoryEveryDefault(typeof settings.every !== 'string'); setFactoryEveryEdited(false); }}>
          {schema.filter((node) => node.key !== 'triggers').map((node) => <option key={node.key} value={node.key}>{loopLabel(node.key)}</option>)}
        </select></label>
        {pendingFactoryLoop ? <div className="loop-draft-confirm" role="group" aria-label="Unsaved loop changes"><span>Keep editing or discard changes?</span><Button variant="secondary" disabled={editorBusy} onClick={() => { setPendingFactoryLoop(null); }}>Keep editing</Button><Button variant="secondary" disabled={editorBusy} onClick={() => { const next = pendingFactoryLoop; setPendingFactoryLoop(null); setFactoryLoop(next); const settings = asRecord(loopsConfig[next]); const node = schema.find((item) => item.key === next); const builtin = builtInLoopDefaults(node); setFactoryEnabled(loopEnabledChoice(settings.enabled)); setFactoryEnabledEdited(false); setFactoryEvery(typeof settings.every === 'string' ? settings.every : builtin.every); setFactoryEveryDefault(typeof settings.every !== 'string'); setFactoryEveryEdited(false); }}>Discard changes</Button></div> : null}
        <p className="muted small">{helpFor(selectedSchema, factoryLoop)}{factoryLoop === 'self_update' && selfUpdateCommand ? ' A command value is set in config.' : ''}{factoryLoop !== 'retro' && factoryLoop !== 'self_update' ? ` Built-in enabled default: ${selectedDefaults.enabled ? 'On' : 'Off'}.` : ''}</p>
        <div className="loop-editor-fields"><label>Enabled<select disabled={editorBusy} value={factoryEnabled} onChange={(event) => { setFactoryEnabled(event.target.value as EnabledChoice); setFactoryEnabledEdited(true); }}><option value="default">Use built-in default</option>{loopEnabledChoice(asRecord(asRecord(asRecord(draftDocument?.document).loops)[factoryLoop]).enabled) === 'reference' ? <option value="reference">Keep configured value</option> : null}<option value="on">On</option><option value="off">Off</option></select></label><Problem text={error.startsWith('Configure a factory update command') ? error : ''} /><label>Run every<input disabled={editorBusy} value={factoryEvery} onChange={(event) => { setFactoryEvery(event.target.value); setFactoryEveryDefault(false); setFactoryEveryEdited(true); }} placeholder="For example 30s, 5m or 1h" /></label><p className="muted small">Built-in interval: {selectedDefaults.every}.</p><Button variant="secondary" disabled={editorBusy} onClick={() => { setFactoryEvery(selectedDefaults.every); setFactoryEveryDefault(true); setFactoryEveryEdited(true); }}>Use built-in interval</Button></div>
      <Problem text={error.startsWith('Configure a factory update command') ? '' : error} />
      {conflict ? <Button variant="secondary" disabled={loadingLatest} onClick={() => void loadLatest()}>Load latest settings</Button> : null}
        <div className="loop-editor-actions"><Button disabled={editorBusy || conflict || !draftDocument} onClick={() => void submit(factoryLoop, undefined, { ...(factoryEnabledEdited && enabledChoiceValue(factoryEnabled) !== undefined ? { enabled: enabledChoiceValue(factoryEnabled) } : {}), ...(factoryEveryEdited ? { every: factoryEveryDefault ? null : factoryEvery } : {}) }, () => { setFactoryOpen(false); setPendingFactoryLoop(null); }, `Saved factory defaults for ${loopLabel(factoryLoop)}.`, draftDocument ?? undefined)}>Save defaults</Button><Button variant="secondary" disabled={editorBusy} onClick={closeFactoryEditor}>Cancel</Button></div>
      </>}
    </section> : null}
    {runLoop.isSuccess && runLoop.variables ? <p className="muted small" role="status">Ran {loopLabel(runLoop.variables.name)} for {projectLabel(runLoop.variables.project)}.</p> : null}
      {runtimeStale ? <div className="loop-stale-note"><span>Last confirmed settings. </span><Button variant="secondary" disabled={reloading} onClick={() => void refreshRuntime()}>Refresh settings</Button></div> : null}
      {loops.data !== undefined && list.length === 0 ? <><Empty>No loops are configured. They are set in <Link to="/config?section=loops">Config, under Loops</Link>.</Empty>{isOwner ? <p className="muted small">Factory defaults can still be edited above.</p> : null}</> : null}
    {list.length > 0 ? <>
      <p className="muted small loops-summary">{runtimeStale ? 'Last confirmed settings · ' : null}{enabled} {enabled === 1 ? 'loop' : 'loops'} on · {list.length - enabled} off · <span className={failing > 0 ? 'danger-text' : undefined}>{failing} failing</span></p>
      <div className="loops-body">
        <div className="loops-table-wrap"><table className="loops-table"><colgroup><col className="loops-col-name" /><col className="loops-col-project" /><col className="loops-col-status" /><col className="loops-col-schedule" /><col />{canOperate ? <col className="loops-col-action" /> : null}</colgroup><thead><tr><th>Loop</th><th>Project</th><th>Status</th><th>Schedule</th><th>Last run</th>{canOperate ? <th><span className="sr-only">Action</span></th> : null}</tr></thead>{groups.map((group) => <tbody key={group.name}>{group.loops.map((loop, i) => <tr key={loop.project}>{i === 0 ? <th scope="rowgroup" rowSpan={group.loops.length} className="loop-name"><LoopName name={group.name} />{group.name === 'triggers' ? <Link className="loop-trigger-link" to="/triggers">Manage triggers</Link> : null}</th> : null}<td>{projectLabel(loop.project)}</td><td><Status loop={loop} /></td><td><Schedule loop={loop} />{projectControls(loop)}</td><td><LastRun loop={loop} /></td>{canOperate ? <td className="loop-action">{runButton(loop)}</td> : null}</tr>)}</tbody>)}</table></div>
        <div className="loops-sheets">{groups.map((group) => <section key={group.name} className="loop-sheet"><h3 className="loop-sheet-name"><LoopName name={group.name} />{group.name === 'triggers' ? <Link className="loop-trigger-link" to="/triggers">Manage triggers</Link> : null}</h3><ul className="loop-sheet-rows">{group.loops.map((loop) => <li key={loop.project} className="loop-sheet-row"><div className="loop-sheet-main"><div className="loop-sheet-top"><span className="loop-project">{projectLabel(loop.project)}</span><Status loop={loop} /></div><div className="loop-sheet-line"><Schedule loop={loop} /></div><div className="loop-sheet-line"><LastRun loop={loop} /></div>{projectControls(loop)}</div>{canOperate ? runButton(loop) : null}</li>)}</ul></section>)}</div>
      </div>
      <ErrorLine error={runLoop.error} />
    </> : null}
  </>;
}
