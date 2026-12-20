// The bar at the top of the Inbox where the owner starts new work: a task, a goal, or a question
// for the orchestrator. It shows only to someone who may operate.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useCan } from '../auth';
import { cx } from '../lib/format';
import { splitWork, type WorkKind } from '../lib/newWork';
import { useCreateConversation, useCreateGoal, useCreateTask } from '../queries';
import type { ProjectView } from '../types';
import { Button } from './Button';
import { ErrorLine } from './ErrorLine';
import './NewWork.css';

const KINDS: { kind: WorkKind; label: string }[] = [
  { kind: 'task', label: 'Task' },
  { kind: 'goal', label: 'Goal' },
  { kind: 'ask', label: 'Ask' },
];
const PLACEHOLDER: Record<WorkKind, string> = {
  task: 'Fix the flaky cache test',
  goal: 'Get the test suite under five minutes',
  ask: "Why did last night's deploy roll back?",
};
const SUBMIT: Record<WorkKind, string> = { task: 'Start task', goal: 'Start goal', ask: 'Ask' };
const NOTE: Record<WorkKind, string> = {
  task: 'Task: one change on one project. An agent starts when one is free.',
  goal: 'Goal: a bigger outcome. The orchestrator splits it into tasks and keeps going until it is met.',
  ask: 'Ask: a question or an instruction for the orchestrator. Opens the conversation.',
};
const NOTE_MS = 6_000;
const FALLBACK_MOVE_MS = 720;
const FALLBACK_EASE = 'cubic-bezier(0.6, 0, 0.2, 1)';

interface Note { text: string; to?: string; link?: string }

/** The new task flies to the Queued stage so the owner sees where it went. Decoration only. */
function fly(title: string) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  if (typeof Element.prototype.animate !== 'function') return;
  const node = document.querySelector('[data-stage="queued"] .ib-node');
  const to = node?.getBoundingClientRect();
  if (!node || !to || to.width === 0) return;
  const bar = document.getElementById('new-work-input')?.getBoundingClientRect();
  const style = getComputedStyle(document.documentElement);
  const ms = parseFloat(style.getPropertyValue('--d-move')) || FALLBACK_MOVE_MS;
  const easing = style.getPropertyValue('--e-travel').trim() || FALLBACK_EASE;
  const ghost = document.createElement('span');
  ghost.className = 'nw-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.textContent = title;
  document.body.appendChild(ghost);
  const from = { left: bar?.left ?? to.left, top: bar?.top ?? to.top };
  const anim = ghost.animate(
    [
      { transform: `translate(${from.left}px, ${from.top}px)`, opacity: 1 },
      { transform: `translate(${to.left + to.width / 2}px, ${to.top + to.height / 2}px) scale(0.5)`, opacity: 0.3 },
    ],
    { duration: ms, easing },
  );
  anim.onfinish = () => ghost.remove();
  anim.oncancel = () => ghost.remove();
}

export function NewWork({ projects }: { projects: ProjectView[] | undefined }) {
  const canOperate = useCan('operate');
  const navigate = useNavigate();
  const createTask = useCreateTask();
  const createGoal = useCreateGoal();
  const createConversation = useCreateConversation();
  const [kind, setKind] = useState<WorkKind>('task');
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState('');
  const [note, setNote] = useState<Note | null>(null);
  const [shaking, setShaking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (!canOperate) return null;

  const names = (projects ?? []).map((p) => p.name);
  const project = names.includes(chosen) ? chosen : (names[0] ?? '');
  const busy = createTask.isPending || createGoal.isPending || createConversation.isPending;

  const say = (next: Note | null, resets = false) => {
    window.clearTimeout(timer.current);
    setNote(next);
    if (resets) timer.current = window.setTimeout(() => setNote(null), NOTE_MS);
  };
  const choose = (next: WorkKind) => {
    setKind(next);
    say(null);
    input.current?.focus();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) {
      input.current?.focus();
      say({ text: 'Type what you want first.' });
      return;
    }
    if (kind !== 'ask' && !project) {
      setShaking(true);
      say({ text: 'Add a project first: onett needs a repository to work on.', to: '/projects?add=1', link: 'Add a project' });
      return;
    }
    const { title, body } = splitWork(trimmed);
    if (kind === 'task') {
      createTask.mutate(
        { project, kind: 'feature', title, body, role: '', priority: 0, parent_id: '', source: 'api' },
        {
          onSuccess: (task) => {
            fly(title);
            setText('');
            say({ text: `Queued on ${project}.`, to: `/tasks/${task.id}`, link: 'Open task' }, true);
          },
        },
      );
    } else if (kind === 'goal') {
      createGoal.mutate(
        { project, title, body },
        {
          onSuccess: (goal) => {
            setText('');
            say({ text: `Goal started on ${project}. The orchestrator is planning it.`, to: `/goals/${goal.id}`, link: 'Open goal' }, true);
          },
        },
      );
    } else {
      createConversation
        .mutateAsync('New chat')
        .then((c) => navigate(`/chat/${c.id}`, { state: { message: trimmed, files: [] } }))
        .catch(() => {}); // the ErrorLine below shows it
    }
  };

  return (
    <form
      className={cx('nw', shaking && 'is-nope')}
      aria-label="Start new work"
      onSubmit={submit}
      onAnimationEnd={(e) => e.target === e.currentTarget && setShaking(false)}
    >
      <label className="nw-label" htmlFor="new-work-input">What should onett do?</label>
      <input
        ref={input}
        id="new-work-input"
        className="nw-input"
        type="text"
        autoComplete="off"
        placeholder={PLACEHOLDER[kind]}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="segmented nw-kind" role="group" aria-label="Kind of work">
        {KINDS.map((k) => (
          <button key={k.kind} type="button" className={cx(kind === k.kind && 'on')} aria-pressed={kind === k.kind} onClick={() => choose(k.kind)}>
            {k.label}
          </button>
        ))}
      </div>
      {kind !== 'ask' && names.length > 0 ? (
        <>
          <label className="sr-only" htmlFor="new-work-project">Project</label>
          <select id="new-work-project" className="nw-project" value={project} onChange={(e) => setChosen(e.target.value)}>
            {names.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </>
      ) : null}
      <Button type="submit" variant="primary" disabled={busy}>{SUBMIT[kind]}</Button>
      <p className="nw-note" role="status">
        {note ? (
          <>
            {note.text}
            {note.to ? <> <Link to={note.to}>{note.link}</Link></> : null}
          </>
        ) : (
          NOTE[kind]
        )}
      </p>
      <ErrorLine error={createTask.error ?? createGoal.error ?? createConversation.error} />
    </form>
  );
}
