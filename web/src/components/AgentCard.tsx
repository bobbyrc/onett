// One agent on the Agents page: what it is, what it runs with, what uses it, and (for an owner)
// the controls that change it. The page does the saving; the card only asks for an action.
import { useState } from 'react';
import type { AgentView } from '../types';
import { AgentSaveFailure } from './AgentSaveFailure';
import { agentLabel } from '../lib/agentLabel';
import { reflowPrompt } from '../lib/reflowPrompt';
import { Button } from './Button';
import { Callout } from './Callout';

/** The first lines of a prompt shown before "Show full prompt". */
const PREVIEW_LINES = 8;

/** The server always refuses to disable the chief of staff (chat needs it), so it has no Remove. */
const CHIEF_OF_STAFF = 'chief-of-staff';
const COMMAND_BASED_HARNESSES = new Set(['claude-code', 'codex', 'agy', 'exec']);

function commandCheckLabel(harnessType: string, found?: boolean, check?: string): string {
  if (check === 'found') return 'Command found';
  if (check === 'missing') return 'Command missing';
  if (check === 'not_required') return 'No external command required';
  if (check === 'unavailable') return 'Command check unavailable';
  if (found === undefined || (!COMMAND_BASED_HARNESSES.has(harnessType) && harnessType !== 'fake')) {
    return 'Command check unavailable';
  }
  if (harnessType === 'fake') return 'No external command required';
  return found ? 'Command found' : 'Command missing';
}

export interface AgentControls {
  /** True while a save is in flight: every control is disabled. */
  busy: boolean;
  /** Says which routes Remove also drops, shown before the click; absent when none name the agent. */
  removeNote?: string;
  onEdit: () => void;
  /** Takes the agent out of use: a built-in or edited agent is disabled, a custom one is deleted. */
  onRemove: () => void;
  onReset: () => void;
  onRestore: () => void;
  onCheckAgain?: () => void;
}

/** The badge text: a removed agent says so whatever its origin. */
export function agentBadge(a: AgentView): string {
  if (a.disabled) return 'removed';
  return a.origin === 'builtin' ? 'built-in' : a.origin;
}

/** A labelled list of paths or rules; nothing at all when there are none (or the server is older). */
function AgentList({ label, items, mono }: { label: string; items?: string[]; mono?: boolean }) {
  if (!items || items.length === 0) return null;
  return (
    <div className="agent-list">
      <span className="agent-list-label">{label}</span>
      <ul>
        {items.map((item, index) => (
          <li key={index} className={mono ? 'mono small' : 'small'}>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * `failure` is the reason the last action on this card was refused, or null. It is shown under
 * the card's own buttons, so the owner sees it next to the click that caused it.
 */
export function AgentCard({
  agent,
  controls,
  failure = null,
}: {
  agent: AgentView;
  controls?: AgentControls;
  failure?: unknown;
}) {
  const [expanded, setExpanded] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [roleDetailsOpen, setRoleDetailsOpen] = useState(false);

  const promptText = reflowPrompt(agent.prompt_text);
  const builtinText = agent.builtin_prompt_text === undefined ? undefined : reflowPrompt(agent.builtin_prompt_text);
  const lines = promptText.split('\n');
  const truncated = lines.length > PREVIEW_LINES && !expanded;
  const shownPrompt = truncated ? lines.slice(0, PREVIEW_LINES).join('\n') : promptText;
  const customized = agent.origin === 'edited' && !agent.prompt_updates;
  const canCompare = customized && agent.builtin_prompt_text !== undefined;
  const busy = controls?.busy ?? false;
  // A full prompt or a side-by-side compare needs the room of the whole grid row.
  const wide = roleDetailsOpen && (expanded || (canCompare && comparing));
  const commandCheck = commandCheckLabel(agent.harness_type, agent.harness_cli_found, agent.harness_command_check);

  return (
    <article className={wide ? 'card agent-card agent-card--wide' : 'card agent-card'}>
      <div className="card-head">
        <h3>{agentLabel(agent)}</h3>
        <span className="tag">{agentBadge(agent)}</span>
      </div>
      <p className="agent-key mono small muted">{agent.name}</p>
      <section className="agent-diagnostics" aria-label="Role status and execution checks">
        <p className="agent-diagnostic">
          <strong>{agent.disabled ? 'Role removed' : 'Enabled'}</strong>
        </p>
        {!agent.disabled ? (
          <>
            <p className="agent-diagnostic">
              <strong>Harness:</strong> {agent.harness} ({agent.harness_type})
            </p>
            <p className="agent-diagnostic">
              <strong>Model:</strong> {agent.model || 'Harness default'}
            </p>
            <p className="agent-diagnostic"><strong>{commandCheck}</strong></p>
            {commandCheck === 'Command missing' ? (
              <Callout tone="info" title="Harness unavailable">
                <p>onett cannot find the configured command for this harness on this machine. Check the harness command and PATH, then check again.</p>
                {controls?.onCheckAgain ? <Button onClick={controls.onCheckAgain}>Check again</Button> : null}
              </Callout>
            ) : null}
          </>
        ) : null}
        {agent.prompt_error ? (
          <details className="agent-prompt-error">
            <summary>
              Prompt could not be loaded <span className="muted">Show details</span>
            </summary>
            <p className="error-line">{agent.prompt_error}</p>
          </details>
        ) : null}
      </section>
      <details className="agent-role-details" onToggle={(event) => setRoleDetailsOpen(event.currentTarget.open)}>
        <summary>Role details</summary>
        <p className="muted">{agent.description || 'No description.'}</p>
        <AgentList label="Context" items={agent.context} mono />
        <AgentList label="Tools" items={agent.tools} mono />
        <dl className="kv">
        <dt>Effort</dt>
        <dd>{agent.effort || 'harness default'}</dd>
        <dt>Permissions</dt>
        <dd>{agent.permission_mode || 'harness default'}</dd>
        <dt>Used for</dt>
        <dd>
          {(agent.uses ?? []).length > 0 ? (
            <ul className="agent-uses">
              {(agent.uses ?? []).map((use, index) => (
                <li key={index}>
                  {use.kind ? <span className="tag">{use.kind}</span> : null}
                  {use.description}
                  {use.project ? <span className="muted"> in {use.project}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <span className="muted">Not used by any task.</span>
          )}
        </dd>
        </dl>

      <div className="agent-prompt-head">
        <span className="muted small">Prompt</span>
        {agent.prompt ? <span className="mono small muted">{agent.prompt}</span> : <span className="muted small">written inline</span>}
      </div>
      {!agent.prompt_error ? (
        <>
          {customized ? (
            <p className="muted small">Customized: no longer receives onett&apos;s prompt updates.</p>
          ) : null}
          {canCompare && comparing ? (
            <div className="agent-compare">
              <div>
                <span className="muted small">Your prompt</span>
                <pre className="agent-prompt">{promptText}</pre>
              </div>
              <div>
                <span className="muted small">Built-in</span>
                <pre className="agent-prompt">{builtinText}</pre>
              </div>
            </div>
          ) : (
            <pre className="agent-prompt">{shownPrompt}</pre>
          )}
          <div className="agent-prompt-links">
            {lines.length > PREVIEW_LINES ? (
              <button type="button" className="link-button small" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                {expanded ? 'Show less' : 'Show full prompt'}
              </button>
            ) : null}
            {canCompare ? (
              <button type="button" className="link-button small" aria-expanded={comparing} onClick={() => setComparing(!comparing)}>
                {comparing ? 'Hide built-in' : 'Compare with built-in'}
              </button>
            ) : null}
          </div>
        </>
      ) : null}
      </details>

      {controls?.removeNote && !agent.disabled ? <p className="muted small agent-route-note">{controls.removeNote}</p> : null}
      {controls ? (
        <div className="agent-actions users-actions">
          {agent.disabled ? (
            <Button variant="primary" disabled={busy} onClick={controls.onRestore}>
              Restore
            </Button>
          ) : (
            <>
              <Button disabled={busy} onClick={controls.onEdit}>
                Edit
              </Button>
              {agent.origin === 'custom' || agent.name !== CHIEF_OF_STAFF ? (
                <Button variant="danger" confirm disabled={busy} onClick={controls.onRemove}>
                  {agent.origin === 'custom' ? 'Delete' : 'Remove'}
                </Button>
              ) : null}
              {agent.origin === 'edited' ? (
                <Button variant="danger" confirm disabled={busy} onClick={controls.onReset}>
                  Reset to built-in
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      <AgentSaveFailure error={failure} />
    </article>
  );
}
