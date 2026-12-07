// The inputs of the Config editor that depend on other entries of the document: a dropdown of
// the harnesses, agents, policies or projects defined in it, and an agent's model, effort and
// permission mode in the words of the harness it runs on. Both read the draft, so an entry added
// a moment ago and not yet saved is already a choice.
import { refOptions, isUndefinedRef, agentEntryOf, agentHarnessType, type HarnessWord, type RefKind, type RefOption } from '../../lib/configRefs';
import type { Path } from '../../lib/configDoc';
import { useAgents } from '../../queries';
import { ChoiceInput, ModelInput, choicesFor, effortHint, modelHint, permissionHint } from '../HarnessSettingInputs';
import type { EditContext } from './ConfigSection';

interface Common {
  id: string;
  /** The accessible name, for an input with no visible label of its own (a table cell). */
  label?: string;
  invalid?: boolean;
  onChange: (next: unknown) => void;
}

/** A dropdown of names, plus a note when the current value is not one of them. */
function RefSelect({
  target,
  options,
  value,
  defaultValue,
  id,
  label,
  invalid,
  onChange,
}: Common & { target: RefKind; options: RefOption[]; value: unknown; defaultValue?: string | number | boolean }) {
  const current = typeof value === 'string' ? value : '';
  const missing = isUndefinedRef(options, value);
  // A value that is not defined stays selected, so the dropdown never shows something else than
  // the file holds.
  const shown = missing ? [...options, { value: current, label: current }] : options;
  return (
    <>
      <select
        id={id}
        className="config-input"
        aria-label={label}
        aria-invalid={invalid || missing || undefined}
        value={current}
        onChange={(event) => onChange(event.target.value === '' ? undefined : event.target.value)}
      >
        <option value="">{defaultValue === undefined ? '(not set)' : `(default: ${String(defaultValue)})`}</option>
        {shown.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {missing ? (
        <p className="muted config-env" data-testid="ref-undefined">
          {current} is not defined under {target}.
        </p>
      ) : null}
    </>
  );
}

function AgentRefSelect(props: Common & { target: 'agents'; path: Path; ctx: EditContext; value: unknown; defaultValue?: string | number | boolean }) {
  const { data } = useAgents();
  const { ctx, path, ...rest } = props;
  return <RefSelect {...rest} options={refOptions('agents', ctx.draft, path, data)} />;
}

/** The input of a setting that names an entry of the map `ref`. */
export function RefInput(props: Common & { target: RefKind; path: Path; ctx: EditContext; value: unknown; defaultValue?: string | number | boolean }) {
  if (props.target === 'agents') return <AgentRefSelect {...props} target="agents" />;
  const { ctx, path, ...rest } = props;
  return <RefSelect {...rest} options={refOptions(props.target, ctx.draft, path)} />;
}

/** True when the setting at `path` is one that an agent writes in its harness's words. */
export function isHarnessWord(path: Path): boolean {
  return agentEntryOf(path) !== undefined;
}

/** An agent's model, effort or permission mode: the choices of the harness the agent runs on. */
export function AgentSettingInput({
  path,
  ctx,
  value,
  id,
  label,
  invalid,
  onChange,
}: Common & { path: Path; ctx: EditContext; value: unknown }) {
  const { data } = useAgents();
  const entry = agentEntryOf(path);
  const kind = path[path.length - 1] as HarnessWord;
  const choices = choicesFor(ctx.harnessChoices, entry ? agentHarnessType(ctx.draft, entry, data) : undefined);
  const text = typeof value === 'string' ? value : '';
  const set = (next: string) => onChange(next === '' ? undefined : next);
  const list = kind === 'model' ? choices.models : kind === 'effort' ? choices.efforts : choices.permission_modes;
  const hint = kind === 'model' ? modelHint(choices) : kind === 'effort' ? effortHint(choices) : permissionHint(choices);
  const common = { id, className: 'config-input', 'aria-label': label, invalid, value: text, onChange: set };
  return (
    <>
      {kind === 'model' ? (
        <ModelInput {...common} list={list} />
      ) : (
        <ChoiceInput {...common} list={list} />
      )}
      {kind === 'model' || list.length === 0 ? <p className="muted config-env">{hint}</p> : null}
    </>
  );
}
