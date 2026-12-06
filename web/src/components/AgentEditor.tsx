// The agent editor sheet: a new agent, or the settings of an existing one. It saves the whole
// entry in one config change and stays open with the server's reason when the save is refused.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useConfig, useSaveConfigDocument } from '../queries';
import { agentLabel } from '../lib/agentLabel';
import { blankForm, formFromAgent, formFromEntry, hasEntry, saveChanges, type AgentEntry, type AgentForm } from '../lib/agentChanges';
import { optionLabel, pickerOptions, switchHarness } from '../lib/agentHarness';
import type { AgentView, Harness, HarnessChoices, SettingsChoice } from '../types';
import { buildHarness, inheritedReadOnlyMode, harnessTypeLabel, suggestedHarnessName, uniqueHarnessName, validHarnessName, type NewHarnessType } from '../lib/harnessQuickCreate';
import { Button } from './Button';
import { AgentSaveFailure } from './AgentSaveFailure';
import { Field } from './Field';
import { classifySaveFailure } from './config/saveFailure';

const NO_CHOICES: HarnessChoices = { models: [], efforts: [], permission_modes: [] };
type HarnessSettings = Pick<AgentForm, 'model' | 'effort' | 'permissionMode'>;
type HarnessDraft = { type: NewHarnessType | ''; name: string; nameEdited: boolean; fullAccess: boolean; appServer: boolean; command: string; previous: string; previousForm: AgentForm; effectiveType: string; inheritedReadOnlyMode?: string; settingsByType: Record<string, HarnessSettings>; optionsByType: Record<string, { fullAccess: boolean; appServer: boolean }> };

/**
 * A setting in the harness's words: a dropdown of the harness's choices, or a text field when the
 * harness lists none (an exec harness, or an older server).
 */
function ChoiceInput({
  list,
  value,
  onChange,
  'aria-describedby': describedBy,
}: {
  list: SettingsChoice[];
  value: string;
  onChange: (value: string) => void;
  /** Set by Field, which links its hint to the control. */
  'aria-describedby'?: string;
}) {
  if (list.length === 0) {
    return <input type="text" aria-describedby={describedBy} value={value} onChange={(event) => onChange(event.target.value)} />;
  }
  return (
    <select aria-describedby={describedBy} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">Harness default</option>
      {pickerOptions(list, value).map((c) => (
        <option key={c.value} value={c.value} title={c.hint}>
          {optionLabel(c)}
        </option>
      ))}
    </select>
  );
}

/**
 * The editor. `mode` "new" asks for a name (refusing one already in use) and offers to start
 * from an existing agent; "edit" keeps the name fixed.
 */
export function AgentEditor({
  mode,
  initial,
  existing,
  fileAgents,
  fileHarnesses,
  version,
  harnessChoices = {},
  onDone,
  onCancel,
  onSaveError,
}: {
  mode: 'new' | 'edit';
  /** The starting values. For "new" these are blank, or a copy of the agent chosen to start from. */
  initial: AgentForm;
  /** Names of every agent already configured, used to refuse a duplicate name. */
  existing: AgentView[];
  /** The agent entries the config file holds, keyed by name; "Start from" copies from these first. */
  fileAgents: Record<string, AgentEntry>;
  /** Harnesses from the same versioned document as `version`, not the live config query. */
  fileHarnesses: Record<string, Harness>;
  /** The config document version the save is based on. */
  version: string;
  /** What each harness type offers for model, effort and permission mode, keyed by type. */
  harnessChoices?: Record<string, HarnessChoices>;
  onDone: () => void;
  onCancel: () => void;
  /** Called when a save is refused, so the owner of `version` can reload the document. */
  onSaveError: () => void;
}) {
  const config = useConfig();
  const save = useSaveConfigDocument();
  const [form, setForm] = useState<AgentForm>(initial);
  const [startFrom, setStartFrom] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [newHarness, setNewHarness] = useState<HarnessDraft | null>(null);
  const [harnessError, setHarnessError] = useState<string | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const modelListId = useId();

  // Opening the sheet brings it into view with the first field focused, so a click on a card
  // far down the page still leaves the owner at the form.
  useEffect(() => {
    const sheet = formRef.current;
    if (!sheet) return;
    sheet.scrollIntoView({ block: 'start' });
    sheet.querySelector<HTMLElement>('input, select, textarea')?.focus();
  }, []);

  const harnesses = { ...(config.data?.harnesses ?? {}), ...fileHarnesses };
  const harnessNames = Object.keys(harnesses);
  const documentHarnessNames = [...new Set([...Object.keys(fileHarnesses), 'claude', 'codex'])];
  const typeOf = (name: string): string | undefined => (Object.hasOwn(harnesses, name) ? harnesses[name].type : undefined);
  const harnessType = newHarness ? newHarness.type : typeOf(form.harness);
  const choices = (harnessType && Object.hasOwn(harnessChoices, harnessType) ? harnessChoices[harnessType] : undefined) ?? NO_CHOICES;
  // An agent may name a harness that is not in the list (a file edited by hand): keep it selectable.
  const harnessOptions = form.harness && !harnessNames.includes(form.harness) ? [form.harness, ...harnessNames] : harnessNames;
  const harnessLabel = (name: string) => {
    const type = typeOf(name) ?? 'unknown';
    const label = type === 'codex' && harnesses[name]?.codex?.app_server ? 'Codex, app server' : harnessTypeLabel(type);
    return `${name} — ${label}`;
  };

  const selectHarness = (value: string) => {
    if (value === 'action:new-harness') {
      const effectiveType = typeOf(form.harness) ?? '';
      const configured = harnesses[form.harness];
      const configuredOptions = configured?.type === 'codex'
        ? { fullAccess: configured.codex?.full_access ?? false, appServer: configured.codex?.app_server ?? false }
        : configured?.type === 'claude-code'
          ? { fullAccess: configured.claude?.full_access ?? false, appServer: false }
          : configured?.type === 'agy'
            ? { fullAccess: configured.agy?.full_access ?? false, appServer: false }
            : { fullAccess: false, appServer: false };
      setNewHarness({ type: '', name: '', nameEdited: false, ...configuredOptions, command: '', previous: form.harness, previousForm: form, effectiveType, inheritedReadOnlyMode: inheritedReadOnlyMode(configured?.type, configured?.args), settingsByType: effectiveType ? { [effectiveType]: { model: form.model, effort: form.effort, permissionMode: form.permissionMode } } : {}, optionsByType: effectiveType ? { [effectiveType]: configuredOptions } : {} });
      setHarnessError(null);
      return;
    }
    const selected = value.startsWith('harness:') ? value.slice('harness:'.length) : value;
    setForm((prev) => {
      if (!newHarness) return switchHarness(prev, selected, typeOf);
      const selectedType = typeOf(selected);
      if (selected === newHarness.previous) {
        return {
          ...prev,
          harness: selected,
          model: newHarness.previousForm.model,
          effort: newHarness.previousForm.effort,
          permissionMode: newHarness.previousForm.permissionMode,
        };
      }
      const cachedSettings = selectedType ? newHarness.settingsByType[selectedType] : undefined;
      const sameTypeAsDraft = selectedType === newHarness.effectiveType;
      const draftSettings = { model: prev.model, effort: prev.effort, permissionMode: prev.permissionMode };
      const switched = switchHarness({ ...prev, harness: newHarness.effectiveType ? newHarness.previous : '' }, selected, typeOf);
      return {
        ...switched,
        ...(sameTypeAsDraft ? draftSettings : cachedSettings ?? {}),
        ...(!cachedSettings && !sameTypeAsDraft ? { model: '', effort: '', permissionMode: '' } : {}),
      };
    });
    setNewHarness(null);
  };

  const updateNewHarness = (patch: Partial<NonNullable<typeof newHarness>>) => {
    setNewHarness((prev) => {
      if (!prev) return prev;
      const changedType = patch.type !== undefined && patch.type !== prev.type;
      const next = { ...prev, ...patch, nameEdited: patch.name !== undefined ? true : changedType ? false : prev.nameEdited };
      if ((patch.type !== undefined || patch.fullAccess !== undefined || patch.appServer !== undefined) && !next.nameEdited) {
        const base = next.type ? suggestedHarnessName(next.type, next) : '';
        if (base) next.name = uniqueHarnessName(base, documentHarnessNames);
      }
      return next;
    });
    setHarnessError(null);
    setCommandError(null);
  };

  const changeNewHarnessType = (type: NewHarnessType | '') => {
    if (!newHarness) return;
    const currentSettings = { model: form.model, effort: form.effort, permissionMode: form.permissionMode };
    const settingsByType = { ...newHarness.settingsByType };
    const optionsByType = { ...newHarness.optionsByType };
    if (newHarness.effectiveType) settingsByType[newHarness.effectiveType] = currentSettings;
    if (newHarness.effectiveType) optionsByType[newHarness.effectiveType] = { fullAccess: newHarness.fullAccess, appServer: newHarness.appServer };
    const restored = type ? settingsByType[type] : undefined;
    const restoredOptions = type ? optionsByType[type] : undefined;
    const next = { ...newHarness, type, effectiveType: type, settingsByType, optionsByType, ...(restoredOptions ?? { fullAccess: false, appServer: false }), nameEdited: false };
    if (!next.nameEdited) {
      const base = type ? suggestedHarnessName(type, next) : '';
      if (base) next.name = uniqueHarnessName(base, documentHarnessNames);
    }
    setNewHarness(next);
    setForm((prev) => ({
      ...prev,
      ...(restored ?? { model: '', effort: '', permissionMode: '' }),
      ...(type === 'codex' && newHarness.inheritedReadOnlyMode && !restored?.permissionMode ? { permissionMode: 'read-only' } : {}),
      ...(type === 'claude-code' && newHarness.inheritedReadOnlyMode && !restored?.permissionMode ? { permissionMode: 'plan' } : {}),
    }));
    setHarnessError(null);
    setCommandError(null);
  };

  const update = (patch: Partial<AgentForm>) => setForm((prev) => ({ ...prev, ...patch }));
  const fieldProblem = (key: string): string | undefined => {
    if (!newHarness || !failure) return undefined;
    const saved = classifySaveFailure(failure);
    if (saved.kind !== 'problems') return undefined;
    const path = `harnesses.${newHarness.name.trim()}.${key}`;
    return saved.problems.find((problem) => problem.path === path)?.message;
  };

  const chooseStart = (name: string) => {
    setStartFrom(name);
    setNewHarness(null);
    setHarnessError(null);
    setCommandError(null);
    const source = existing.find((a) => a.name === name);
    const start = hasEntry(fileAgents, name)
      ? formFromEntry(name, fileAgents[name], source)
      : source
        ? formFromAgent(source)
        : blankForm();
    // Keep the name the owner typed; everything else comes from the chosen agent, or is blank.
    setForm({ ...start, name: form.name });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const name = form.name.trim();
    let harnessEntry: Harness | undefined;
    let harnessName = form.harness;
    if (newHarness) {
      harnessName = newHarness.name.trim();
      if (!newHarness.type) return setHarnessError('Choose what the harness runs on.');
      if (!harnessName || !validHarnessName(harnessName)) return setHarnessError('Use lower-case letters, digits and dashes only.');
      if (documentHarnessNames.includes(harnessName)) return setHarnessError(`A harness named ${harnessName} already exists. Pick it from the Harness list, or choose another name.`);
      if (newHarness.type === 'exec' && !newHarness.command.trim()) return setHarnessError('Enter a command for this harness.');
      try {
        harnessEntry = buildHarness(newHarness.type, newHarness.fullAccess, newHarness.appServer, newHarness.command);
      } catch (error) {
        return setCommandError(error instanceof Error ? error.message : 'Check the command.');
      }
    }
    if (mode === 'new') {
      if (!name) return setNameError('A name is required.');
      if (existing.some((a) => a.name === name)) return setNameError(`An agent named "${name}" already exists.`);
    }
    setNameError(null);
    setFailure(null);
    const args = form.args.map((arg) => arg.trim()).filter(Boolean);
    save.mutate(
      { version, changes: [...(harnessEntry ? [{ op: 'set' as const, path: ['harnesses', harnessName], value: harnessEntry }] : []), ...saveChanges({ ...form, name, harness: harnessName, args })] },
      {
        onSuccess: onDone,
        onError: (err) => {
          setFailure(err);
          onSaveError();
        },
      },
    );
  };

  return (
    <form ref={formRef} className="card agent-editor" onSubmit={submit} aria-label={mode === 'new' ? 'New agent' : `Edit ${form.name}`}>
      <h2 className="agent-editor-title">{mode === 'new' ? 'New agent' : <>Edit <span className="mono">{form.name}</span></>}</h2>

      {mode === 'new' ? (
        <div className="agent-editor-row">
          <Field label="Name" hint={nameError ?? 'The role name that tasks are routed to.'}>
            <input
              type="text"
              name="name"
              autoComplete="off"
              autoFocus
              required
              aria-invalid={nameError !== null}
              value={form.name}
              onChange={(event) => update({ name: event.target.value })}
            />
          </Field>
          <Field label="Start from" hint="Copies another agent's settings and prompt.">
            <select value={startFrom} onChange={(event) => chooseStart(event.target.value)}>
              <option value="">Blank</option>
              {existing.map((a) => (
                <option key={a.name} value={a.name}>
                  {agentLabel(a)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      ) : null}

      <Field label="Title" hint="A readable name for the role, shown above the key. Optional.">
        <input type="text" value={form.title} onChange={(event) => update({ title: event.target.value })} />
      </Field>

      <Field label="Description">
        <input type="text" value={form.description} onChange={(event) => update({ description: event.target.value })} />
      </Field>

      <div className="agent-editor-row">
        <Field label="Harness" hint="Which configured harness runs this agent.">
          <select required value={newHarness ? 'action:new-harness' : `harness:${form.harness}`} onChange={(event) => selectHarness(event.target.value)}>
            <option value="">Choose a harness</option>
            {harnessOptions.map((name) => (
              <option key={name} value={`harness:${name}`}>
                {harnessLabel(name)}
              </option>
            ))}
            <option value="action:new-harness">New harness…</option>
          </select>
        </Field>
        <Field
          label="Model"
          hint={choices.models.length > 0 ? "Pick one of the harness's models or type another. Empty for its default." : 'Leave empty for the harness default.'}
        >
          <input
            type="text"
            autoComplete="off"
            list={choices.models.length > 0 ? modelListId : undefined}
            value={form.model}
            onChange={(event) => update({ model: event.target.value })}
          />
        </Field>
        {choices.models.length > 0 ? (
          <datalist id={modelListId}>
            {choices.models.map((c) => (
              <option key={c.value} value={c.value} label={c.label} />
            ))}
          </datalist>
        ) : null}
        <Field label="Effort" hint={choices.efforts.length > 0 ? 'Reasoning effort.' : "Reasoning effort, in the harness's words. Empty for its default."}>
          <ChoiceInput list={choices.efforts} value={form.effort} onChange={(effort) => update({ effort })} />
        </Field>
        <Field
          label="Permission mode"
          hint={choices.permission_modes.length > 0 ? 'Permission mode or sandbox.' : "Permission mode or sandbox, in the harness's words. Empty for its default."}
        >
          <ChoiceInput list={choices.permission_modes} value={form.permissionMode} onChange={(permissionMode) => update({ permissionMode })} />
        </Field>
      </div>

      {newHarness ? (
        <section className="harness-quick-create" aria-label="New harness">
          <h3>New harness</h3>
          <p className="muted small">A harness is the agent program that runs this role. It is saved with this agent, and other agents can pick it afterwards.</p>
          <Field label="Runs on">
            <select value={newHarness.type} onChange={(event) => changeNewHarnessType(event.target.value as NewHarnessType | '')}>
              <option value="">Choose a type</option>
              <option value="claude-code">Claude Code</option>
              <option value="codex">Codex</option>
              <option value="agy">Antigravity</option>
              <option value="exec">A command you write</option>
            </select>
            {fieldProblem('type') ? <span className="error-line" role="alert">{fieldProblem('type')}</span> : null}
          </Field>
          {newHarness.type === 'codex' ? (
            <Field className="field-checkbox" label="Keep one Codex process per chat (app server)" hint="Lets a chat take follow-up messages during a turn and shows how much context is used. If this Codex version is not verified, onett runs one process per turn instead and says so in the run log.">
              <input type="checkbox" checked={newHarness.appServer} onChange={(event) => updateNewHarness({ appServer: event.target.checked })} />
            </Field>
          ) : null}
          {newHarness.type && newHarness.type !== 'exec' ? (
            <Field className="field-checkbox" label="Full access" hint="Runs the agent with no sandbox and no approval prompts. onett's agents work in throwaway copies, but they can still reach this machine and its network.">
              <input type="checkbox" checked={newHarness.fullAccess} onChange={(event) => updateNewHarness({ fullAccess: event.target.checked })} />
            </Field>
          ) : null}
          {newHarness.type === 'exec' ? <><Field label="Command" hint="The program and its arguments, for example ./my-agent.sh --json."><input aria-invalid={commandError !== null || fieldProblem('command') !== undefined} value={newHarness.command} onChange={(event) => updateNewHarness({ command: event.target.value })} /></Field>{commandError ? <p className="error-line" role="alert">{commandError}</p> : null}{fieldProblem('command') ? <p className="error-line" role="alert">{fieldProblem('command')}</p> : null}</> : null}
          {newHarness.type ? <><Field label="Name" hint="How the harness is listed. Lower-case letters, digits and dashes."><input value={newHarness.name} aria-invalid={harnessError !== null || fieldProblem('name') !== undefined} onChange={(event) => updateNewHarness({ name: event.target.value })} /></Field>{fieldProblem('name') ? <p className="error-line" role="alert">{fieldProblem('name')}</p> : null}</> : null}
          {harnessError ? <p className="error-line" role="alert">{harnessError}</p> : null}
          <Button type="button" variant="ghost" onClick={() => { setForm((prev) => ({ ...prev, harness: newHarness.previous, model: newHarness.previousForm.model, effort: newHarness.previousForm.effort, permissionMode: newHarness.previousForm.permissionMode })); setNewHarness(null); setHarnessError(null); }}>Cancel new harness</Button>
        </section>
      ) : null}

      <div className="agent-editor-row">
        <Field label="Context" hint="Files the agent reads, one path per line.">
          <textarea rows={3} spellCheck={false} className="mono" value={form.context.join('\n')} onChange={(event) => update({ context: event.target.value.split('\n') })} />
        </Field>
        <Field label="Tools" hint="Tool rules the agent may use, one per line.">
          <textarea rows={3} spellCheck={false} className="mono" value={form.tools.join('\n')} onChange={(event) => update({ tools: event.target.value.split('\n') })} />
        </Field>
      </div>

      <Field label="Args" hint="One per line.">
        <textarea rows={3} value={form.args.join('\n')} onChange={(event) => update({ args: event.target.value.split('\n') })} />
      </Field>

      <Field label="Prompt">
        <select value={form.promptMode} onChange={(event) => update({ promptMode: event.target.value as AgentForm['promptMode'] })}>
          <option value="text">Write the prompt here</option>
          <option value="ref">Use a prompt reference</option>
        </select>
      </Field>
      {form.promptMode === 'ref' ? (
        <Field label="Prompt reference" hint="A built-in as builtin:name, or a path to a Markdown file.">
          <input type="text" required autoComplete="off" value={form.promptRef} onChange={(event) => update({ promptRef: event.target.value })} />
        </Field>
      ) : (
        <Field label="Instructions">
          <textarea
            rows={10}
            required
            spellCheck={false}
            className="mono"
            value={form.promptText}
            onChange={(event) => update({ promptText: event.target.value })}
          />
        </Field>
      )}

      <AgentSaveFailure error={failure} />
      <div className="row-actions">
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {mode === 'new' ? 'Create agent' : 'Save agent'}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
