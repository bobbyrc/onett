// The agent editor sheet: a new agent, or the settings of an existing one. It saves the whole
// entry in one config change and stays open with the server's reason when the save is refused.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useConfig, useSaveConfigDocument } from '../queries';
import { agentLabel } from '../lib/agentLabel';
import { blankForm, formFromAgent, formFromEntry, hasEntry, saveChanges, type AgentEntry, type AgentForm } from '../lib/agentChanges';
import { optionLabel, pickerOptions, switchHarness } from '../lib/agentHarness';
import type { AgentView, HarnessChoices, SettingsChoice } from '../types';
import { Button } from './Button';
import { AgentSaveFailure } from './AgentSaveFailure';
import { Field } from './Field';

const NO_CHOICES: HarnessChoices = { models: [], efforts: [], permission_modes: [] };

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
  /** The config document version the save is based on. */
  version: string;
  /** What each harness type offers for model, effort and permission mode, keyed by type. */
  harnessChoices?: Record<string, HarnessChoices>;
  /** Called after a successful save with the saved agent's name. */
  onDone: (name: string) => void;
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

  const harnesses = config.data?.harnesses ?? {};
  const harnessNames = Object.keys(harnesses);
  const typeOf = (name: string): string | undefined => (Object.hasOwn(harnesses, name) ? harnesses[name].type : undefined);
  const harnessType = typeOf(form.harness);
  const choices = (harnessType && Object.hasOwn(harnessChoices, harnessType) ? harnessChoices[harnessType] : undefined) ?? NO_CHOICES;
  // An agent may name a harness that is not in the list (a file edited by hand): keep it selectable.
  const harnessOptions = form.harness && !harnessNames.includes(form.harness) ? [form.harness, ...harnessNames] : harnessNames;

  const update = (patch: Partial<AgentForm>) => setForm((prev) => ({ ...prev, ...patch }));

  /** The reason a new agent's name cannot be used, or null. Shared by blur and submit. */
  const nameProblem = (raw: string): string | null => {
    const name = raw.trim();
    if (!name) return 'A name is required.';
    if (existing.some((a) => a.name === name)) return `An agent named "${name}" already exists.`;
    return null;
  };

  const chooseStart = (name: string) => {
    setStartFrom(name);
    const source = existing.find((a) => a.name === name);
    const start = hasEntry(fileAgents, name)
      ? formFromEntry(name, fileAgents[name], source)
      : source
        ? formFromAgent(source)
        : blankForm();
    // Keep the name the owner typed; everything else comes from the chosen agent, or is blank.
    setForm({ ...start, name: form.name });
  };

  const cancel = () => {
    // Unsaved typing is only dropped after the owner says so.
    const changed = JSON.stringify(form) !== JSON.stringify(initial);
    if (changed && !window.confirm('Discard your changes to this agent?')) return;
    onCancel();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const name = form.name.trim();
    if (mode === 'new') {
      const problem = nameProblem(form.name);
      if (problem) return setNameError(problem);
    }
    setNameError(null);
    setFailure(null);
    const args = form.args.map((arg) => arg.trim()).filter(Boolean);
    save.mutate(
      { version, changes: saveChanges({ ...form, name, args }) },
      {
        onSuccess: () => onDone(name),
        onError: (err) => {
          setFailure(err);
          onSaveError();
        },
      },
    );
  };

  return (
    <form ref={formRef} className="card agent-editor fx-enter" onSubmit={submit} aria-label={mode === 'new' ? 'New agent' : `Edit ${form.name}`}>
      <h2 className="agent-editor-title">{mode === 'new' ? 'New agent' : <>Edit <span className="mono">{form.name}</span></>}</h2>

      <fieldset className="agent-editor-group">
        <legend>Who it is</legend>
        {mode === 'new' ? (
          <div className="agent-editor-row">
            <Field
              label="Name"
              hint={nameError ? <span className="field-error">{nameError}</span> : 'The role name that tasks are routed to.'}
            >
              <input
                type="text"
                name="name"
                autoComplete="off"
                autoFocus
                required
                aria-invalid={nameError !== null}
                value={form.name}
                onChange={(event) => {
                  update({ name: event.target.value });
                  if (nameError) setNameError(null);
                }}
                onBlur={() => setNameError(nameProblem(form.name))}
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
      </fieldset>

      <fieldset className="agent-editor-group">
        <legend>What it runs on</legend>
        <div className="agent-editor-row">
          <Field label="Harness" hint="Which configured harness runs this agent.">
            <select required value={form.harness} onChange={(event) => setForm((prev) => switchHarness(prev, event.target.value, typeOf))}>
              <option value="">Choose a harness</option>
              {harnessOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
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
      </fieldset>

      <fieldset className="agent-editor-group">
        <legend>What it reads and may use</legend>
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
      </fieldset>

      <fieldset className="agent-editor-group">
        <legend>Prompt</legend>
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
      </fieldset>

      <AgentSaveFailure error={failure} />
      <div className="agent-editor-footer">
        <Button variant="ghost" onClick={cancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : mode === 'new' ? 'Create agent' : 'Save agent'}
        </Button>
      </div>
    </form>
  );
}
