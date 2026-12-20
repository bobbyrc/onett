// What is moving by itself on the Inbox, grouped by project: one row per task that is moving or
// queued, and one per chat turn (a run with no task). Pure: the arguments are not changed.
import type { ProjectView, Run } from '../types';
import type { LineToken } from './line';

export interface MovingGroup {
  name: string;
  /** Moving tasks first, then queued ones. */
  tasks: LineToken[];
  /** Chat turns: runs that belong to no task. */
  chats: Run[];
}

export interface Moving {
  groups: MovingGroup[];
  /** Chat turns of no configured project. */
  loose: Run[];
  count: number;
}

/** Groups the moving work by project, A to Z. A project with nothing moving gets no group. */
export function movingGroups(projects: ProjectView[], tokens: LineToken[], runs: Run[]): Moving {
  const names = projects.map((project) => project.name).sort((a, b) => a.localeCompare(b));
  // A run with a task is that task's row; the run itself is on the task's page.
  const turns = runs.filter((run) => !run.task_id);
  const groups: MovingGroup[] = [];
  for (const name of names) {
    const own = tokens.filter((token) => token.project === name);
    const tasks = [...own.filter((token) => token.state === 'moving'), ...own.filter((token) => token.state === 'queued')];
    const chats = turns.filter((run) => run.project === name);
    if (tasks.length > 0 || chats.length > 0) groups.push({ name, tasks, chats });
  }
  const loose = turns.filter((run) => !names.includes(run.project));
  const count = groups.reduce((sum, group) => sum + group.tasks.length + group.chats.length, 0) + loose.length;
  return { groups, loose, count };
}
