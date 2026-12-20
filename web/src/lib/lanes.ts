// Who is moving on the Overview page, grouped by project: each project with runs, moving tasks or
// queued work gets a group, the rest fold into one quiet line, and runs with no configured project
// stay loose. Pure: the arguments are not changed.
import type { ProjectView, Run } from '../types';
import type { LineToken } from './line';

export interface MovingGroup {
  name: string;
  project: ProjectView;
  runs: Run[];
  tasks: LineToken[];
  queued: number;
}

export interface Moving {
  groups: MovingGroup[];
  quiet: ProjectView[];
  loose: Run[];
  count: number;
}

/** Groups the moving work by project, A to Z. */
export function movingGroups(projects: ProjectView[], tokens: LineToken[], runs: Run[]): Moving {
  const names = new Set(projects.map((project) => project.name));
  const sorted = [...projects].sort((a, b) => a.name.localeCompare(b.name));
  const groups: MovingGroup[] = [];
  const quiet: ProjectView[] = [];

  for (const project of sorted) {
    const ownRuns = runs.filter((run) => run.project === project.name);
    const ownTokens = tokens.filter((token) => token.project === project.name);
    // A run row already shows a task that is at its run stage, so the task is left out here.
    const tasks = ownTokens.filter(
      (token) => token.state === 'moving' && !(token.stage === 'run' && runs.some((run) => run.task_id === token.id)),
    );
    const queued = ownTokens.filter((token) => token.state === 'queued').length;
    if (ownRuns.length > 0 || tasks.length > 0 || queued > 0) {
      groups.push({ name: project.name, project, runs: ownRuns, tasks, queued });
    } else {
      quiet.push(project);
    }
  }

  const loose = runs.filter((run) => !names.has(run.project));
  const count = groups.reduce((sum, group) => sum + group.runs.length + group.tasks.length + group.queued, 0) + loose.length;
  return { groups, quiet, loose, count };
}
