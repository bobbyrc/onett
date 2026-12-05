import type { AgentView, ProjectView, SecretView, Stats } from '../types';
import { OWNER_UNREACHABLE_MESSAGE } from './ownerUnreachable';

export interface SetupStep {
  id: 'project' | 'agents' | 'policy' | 'reach' | 'secrets';
  label: string;
  /** What is left to do, or what was found. */
  detail: string;
  done: boolean;
  to: string;
  /** The label of the button that does the step, e.g. "Add a project". */
  action: string;
  /** True when the step cannot be done yet because it waits for a project. */
  waits?: boolean;
}

/** The data the checklist reads. `undefined` means not loaded yet (or not allowed): the step is left out. */
export interface SetupInputs {
  projects?: Pick<ProjectView, 'name' | 'policy'>[];
  agents?: (Pick<AgentView, 'name' | 'disabled' | 'harness_cli_found'> & Partial<Pick<AgentView, 'harness_type' | 'harness_command_check'>>)[];
  stats?: Pick<Stats, 'owner_unreachable'>;
  secrets?: Pick<SecretView, 'name' | 'set' | 'referenced_by'>[];
}

/**
 * The first-run steps. A step whose data has not loaded is left out, so the card never claims
 * "all done" (or "not done") from missing information. Secrets are owner-only: pass `undefined`
 * for anyone else and that step is skipped.
 */
export function setupSteps(in_: SetupInputs): SetupStep[] {
  const steps: SetupStep[] = [];
  const { projects, agents, stats, secrets } = in_;

  if (projects) {
    steps.push({
      id: 'project',
      label: 'Add a project',
      detail: projects.length > 0 ? `${projects.length} configured` : 'No project yet: tell onett which repository to work on.',
      done: projects.length > 0,
      to: '/projects?add=1',
      action: 'Add a project',
    });
  }
  if (agents) {
    const enabled = agents.filter((a) => !a.disabled);
    const check = (a: typeof enabled[number]) => {
      if (a.harness_command_check) return a.harness_command_check;
      if (a.harness_type === 'fake') return 'not_required';
      if (!['claude-code', 'codex', 'agy', 'exec'].includes(a.harness_type ?? '')) return 'unavailable';
      if (a.harness_cli_found === true) return 'found';
      return a.harness_cli_found === false ? 'missing' : 'unavailable';
    };
    const ready = enabled.filter((a) => check(a) === 'found').length;
    const missing = enabled.filter((a) => check(a) === 'missing').length;
    const commandless = enabled.filter((a) => check(a) === 'not_required').length;
    const unavailable = enabled.filter((a) => check(a) === 'unavailable').length;
    const parts: string[] = [];
    if (ready > 0) parts.push(`Command found for ${ready} enabled agent${ready === 1 ? '' : 's'}`);
    if (missing > 0) parts.push(`${missing} enabled with no CLI found`);
    if (unavailable > 0) parts.push(`${unavailable} command checks unavailable`);
    if (commandless > 0) parts.push(`${commandless} enabled ${commandless === 1 ? 'agent does' : 'agents do'} not require an external command`);
    let detail = parts.join('; ');
    if (enabled.length === 0) detail = 'No agent is enabled.';
    else if (ready === 0 && missing > 0 && unavailable === 0 && commandless === 0) detail = 'No enabled agent has its CLI installed: run onett doctor.';
    else if (ready === 0 && unavailable === enabled.length) detail = 'Command check unavailable for enabled agents.';
    steps.push({
      id: 'agents',
      label: 'Agent commands found',
      detail,
      done: ready > 0 || commandless > 0,
      to: '/config?section=agents',
      action: 'Open agents',
    });
  }
  if (projects) {
    // A project with no policy of its own uses the default, so any project resolves one.
    steps.push({
      id: 'policy',
      label: 'Choose a policy',
      detail: projects.length > 0 ? 'Every project has a policy (the default counts)' : 'Add a project first; the default policy applies to it.',
      done: projects.length > 0,
      to: '/config?section=policies',
      action: 'Choose a policy',
      waits: projects.length === 0,
    });
  }
  if (stats) {
    steps.push({
      id: 'reach',
      label: 'Reach me',
      detail: stats.owner_unreachable ? OWNER_UNREACHABLE_MESSAGE : 'A notifier or channel can reach you',
      done: !stats.owner_unreachable,
      to: '/config?mode=setup',
      action: 'Set up a channel',
    });
  }
  if (secrets) {
    const missing = secrets.filter((s) => !s.set && s.referenced_by.length > 0);
    steps.push({
      id: 'secrets',
      label: 'Secrets set',
      detail: missing.length > 0 ? `Not set: ${missing.map((s) => s.name).join(', ')}` : 'Every secret the config refers to is set',
      done: missing.length === 0,
      to: '/config?mode=secrets',
      action: 'Set secrets',
    });
  }
  return steps;
}

/** True when there is something to show: some step loaded and not every loaded step is done. */
export function setupIncomplete(steps: SetupStep[]): boolean {
  return steps.length > 0 && steps.some((s) => !s.done);
}
