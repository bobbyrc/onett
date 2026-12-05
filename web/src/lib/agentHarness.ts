// The Agents editor's harness-dependent fields. Model, effort and permission mode are written in
// the harness's own words (Claude Code's "opus", Codex's "gpt-6.2-sol"), so the editor lists the
// values of the harness the agent runs on and clears them when the agent moves to another type.
import type { SettingsChoice } from '../types';
import type { AgentForm } from './agentChanges';

/**
 * The options of a picker: the harness's choices, plus the current value when it is not one of
 * them (a value written by hand), so opening the editor never drops what the file holds.
 */
export function pickerOptions(list: SettingsChoice[], current: string): SettingsChoice[] {
  if (!current || list.some((c) => c.value === current)) return list;
  return [...list, { value: current, label: current }];
}

/** What an option shows: a choice that skips safety checks says so, as the chat's picker does. */
export function optionLabel(choice: SettingsChoice): string {
  return choice.dangerous ? `${choice.label} (skips safety checks)` : choice.label;
}

/**
 * Whether moving an agent from harness `from` to harness `to` clears its model, effort and
 * permission mode. A harness of another type does not understand the old one's words (Codex has
 * no "opus"), so those are cleared and the new harness's defaults apply. A harness of the same
 * type keeps them, and so does a first pick (no harness before), where nothing was written for
 * another type yet.
 */
export function harnessChangeClears(from: string | undefined, to: string, typeOf: (name: string) => string | undefined): boolean {
  return !!from && typeOf(from) !== typeOf(to);
}

/** The form after the owner picks another harness; see harnessChangeClears. */
export function switchHarness(form: AgentForm, harness: string, typeOf: (name: string) => string | undefined): AgentForm {
  return harnessChangeClears(form.harness, harness, typeOf) ? { ...form, harness, model: '', effort: '', permissionMode: '' } : { ...form, harness };
}
