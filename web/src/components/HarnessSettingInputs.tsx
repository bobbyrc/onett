// The model, effort and permission-mode inputs of an agent, shared by the Agents page's editor
// and the Config page. All three are written in the harness's own words, so they list what the
// agent's harness type offers (harness_choices of GET /config/document) and fall back to plain
// text when it lists nothing.
import { useId } from 'react';
import { optionLabel, pickerOptions } from '../lib/agentHarness';
import type { HarnessChoices, SettingsChoice } from '../types';

export const NO_CHOICES: HarnessChoices = { models: [], efforts: [], permission_modes: [] };

/** The choices of the harness type `type`, or none when the type is unknown or lists nothing. */
export function choicesFor(all: Record<string, HarnessChoices> | undefined, type: string | undefined): HarnessChoices {
  return (type && all && Object.hasOwn(all, type) ? all[type] : undefined) ?? NO_CHOICES;
}

export const modelHint = (c: HarnessChoices) =>
  c.models.length > 0 ? "Pick one of the harness's models or type another. Empty for its default." : 'Leave empty for the harness default.';
export const effortHint = (c: HarnessChoices) =>
  c.efforts.length > 0 ? 'Reasoning effort.' : "Reasoning effort, in the harness's words. Empty for its default.";
export const permissionHint = (c: HarnessChoices) =>
  c.permission_modes.length > 0 ? 'Permission mode or sandbox.' : "Permission mode or sandbox, in the harness's words. Empty for its default.";

/**
 * A setting in the harness's words: a dropdown of the harness's choices, or a text field when the
 * harness lists none (an exec harness, or an older server).
 */
export function ChoiceInput({
  list,
  value,
  onChange,
  id,
  className,
  invalid,
  'aria-describedby': describedBy,
  'aria-label': ariaLabel,
}: {
  list: SettingsChoice[];
  value: string;
  onChange: (value: string) => void;
  id?: string;
  className?: string;
  invalid?: boolean;
  /** Set by Field, which links its hint to the control. */
  'aria-describedby'?: string;
  'aria-label'?: string;
}) {
  const common = { id, className, 'aria-describedby': describedBy, 'aria-label': ariaLabel, 'aria-invalid': invalid || undefined };
  if (list.length === 0) {
    return <input type="text" autoComplete="off" spellCheck={false} {...common} value={value} onChange={(event) => onChange(event.target.value)} />;
  }
  return (
    <select {...common} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">Harness default</option>
      {pickerOptions(list, value).map((c) => (
        <option key={c.value} value={c.value} title={c.hint}>
          {optionLabel(c)}
        </option>
      ))}
    </select>
  );
}

/** A model: a text box that suggests the harness's models and accepts any other. */
export function ModelInput({
  list,
  value,
  onChange,
  id,
  className,
  invalid,
  'aria-describedby': describedBy,
  'aria-label': ariaLabel,
}: {
  list: SettingsChoice[];
  value: string;
  onChange: (value: string) => void;
  id?: string;
  className?: string;
  invalid?: boolean;
  /** Set by Field, which links its hint to the control. */
  'aria-describedby'?: string;
  'aria-label'?: string;
}) {
  const listId = useId();
  return (
    <>
      <input
        type="text"
        autoComplete="off"
        spellCheck={false}
        id={id}
        className={className}
        aria-describedby={describedBy}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        list={list.length > 0 ? listId : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {list.length > 0 ? (
        <datalist id={listId}>
          {list.map((c) => (
            <option key={c.value} value={c.value} label={c.label} />
          ))}
        </datalist>
      ) : null}
    </>
  );
}
