// One agent on the Agents page. The row shows what it is, whether it runs, what it is used for
// and (for an owner) its Edit button. Details, the prompt and the destructive actions sit below
// it, and a removal, reset or delete asks first in a dialog. The page does the saving; the card
// only asks for an action.
import { useState } from 'react';
import type { AgentView } from '../types';
import { AgentSaveFailure } from './AgentSaveFailure';
import { agentLabel } from '../lib/agentLabel';
import { cx } from '../lib/format';
import { diffLines } from '../lib/promptDiff';
import { reflowPrompt } from '../lib/reflowPrompt';
import { Button } from './Button';
import { Modal } from './Modal';

/** The first lines of a prompt shown before "Show full prompt". */
const PREVIEW_LINES = 8;

/** The server always refuses to disable the chief of staff (chat needs it), so it has no Remove. */
const CHIEF_OF_STAFF = 'chief-of-staff';
const COMMAND_BASED_HARNESSES = new Set(['claude-code', 'codex', 'agy', 'exec']);

/** The words that say whether the harness's command was found, for an agent's harness type. */
export function commandCheckLabel(harnessType: string, found?: boolean, check?: string): string {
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
 * the card's own buttons, so the owner sees it next to the click that caused it. `saved` is true
 * for a moment after a change to this agent was saved.
 */
export function AgentCard({
  agent,
  controls,
  failure = null,
  saved = false,
}: {
  agent: AgentView;
  controls?: AgentControls;
  failure?: unknown;
  /** True for a moment after a change to this agent was saved: the card says so. */
  saved?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [roleDetailsOpen, setRoleDetailsOpen] = useState(false);
  const [asking, setAsking] = useState<'delete' | 'reset' | null>(null);

  const promptText = reflowPrompt(agent.prompt_text);
  const builtinText = agent.builtin_prompt_text === undefined ? undefined : reflowPrompt(agent.builtin_prompt_text);
  const lines = promptText.split('\n');
  const truncated = lines.length > PREVIEW_LINES && !expanded;
  const shownPrompt = truncated ? lines.slice(0, PREVIEW_LINES).join('\n') : promptText;
  const customized = agent.origin === 'edited' && !agent.prompt_updates;
  const canCompare = customized && agent.builtin_prompt_text !== undefined;
  const diff = canCompare && comparing && builtinText !== undefined ? diffLines(promptText, builtinText) : null;
  const busy = controls?.busy ?? false;
  // A full prompt or a side-by-side compare needs the room of the whole grid row.
  const wide = roleDetailsOpen && (expanded || (canCompare && comparing));
  const commandCheck = commandCheckLabel(agent.harness_type, agent.harness_cli_found, agent.harness_command_check);
  const kinds = [...new Set((agent.uses ?? []).map((use) => use.kind).filter((kind): kind is string => Boolean(kind)))];
  const checkTone = commandCheck === 'Command found' ? 'tone-ok' : commandCheck === 'Command missing' ? 'tone-danger' : 'tone-muted';
  const name = agentLabel(agent);

  return (
    <article
      data-agent={agent.name}
      className={cx('card agent-card', wide && 'agent-card--wide', agent.disabled && 'agent-card--removed', saved && 'fx-attention tone-ok')}
    >
      <div className="agent-face">
        <div className="agent-id">
          <div className="card-head">
            <h3>{name}</h3>
            <span className="tag">{agentBadge(agent)}</span>
          </div>
          <p className="agent-key mono small muted">{agent.name}</p>
          <p className="agent-desc muted">{agent.description || 'No description.'}</p>
          {customized ? <p className="agent-custom small">Customized: no longer receives onett&apos;s prompt updates.</p> : null}
        </div>

        <section className="agent-diagnostics" aria-label="Role status and execution checks">
          <span className="agent-label">Runs on</span>
          <p className={cx('agent-diagnostic st', agent.disabled ? 'tone-muted' : 'tone-ok')}>
            <span className="st-mark" aria-hidden="true" />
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
              <p className={cx('agent-diagnostic st', checkTone)}>
                <span className="st-mark" aria-hidden="true" />
                <strong>{commandCheck}</strong>
              </p>
              {commandCheck === 'Command missing' ? (
                <p className="agent-diagnostic agent-diagnostic-note">
                  Ask the onett administrator to check the harness command on the daemon host.
                </p>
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

        <div className="agent-uses-face">
          <span className="agent-label">Used for</span>
          {(agent.uses ?? []).length === 0 ? (
            <span className="muted">Not used by any task.</span>
          ) : kinds.length > 0 ? (
            kinds.map((kind) => (
              <span key={kind} className="tag">
                {kind}
              </span>
            ))
          ) : (
            <span>{(agent.uses ?? []).length === 1 ? '1 route' : `${(agent.uses ?? []).length} routes`}</span>
          )}
        </div>

        {controls ? (
          <div className="agent-face-actions">
            {agent.disabled ? (
              <Button variant="primary" disabled={busy} onClick={controls.onRestore}>
                Restore
              </Button>
            ) : (
              <Button disabled={busy} onClick={controls.onEdit}>
                Edit
              </Button>
            )}
          </div>
        ) : null}
      </div>

      <details className="agent-role-details" onToggle={(event) => setRoleDetailsOpen(event.currentTarget.open)}>
        <summary>Role details</summary>
        <div className="agent-details-body">
          <div className="agent-details-facts">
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
          </div>

          <div>
            <div className="agent-prompt-head">
              <span className="agent-label">Prompt</span>
              {agent.prompt ? <span className="mono small muted">{agent.prompt}</span> : <span className="muted small">written inline</span>}
              {diff ? (
                <span className="muted small">
                  {diff.changed === 0 ? 'Same as the built-in' : diff.changed === 1 ? '1 line differs' : `${diff.changed} lines differ`}
                </span>
              ) : null}
            </div>
            {!agent.prompt_error ? (
              <>
                {diff ? (
                  <div className="agent-compare">
                    <div>
                      <span className="muted small">Your prompt</span>
                      <pre className="agent-prompt">
                        {diff.mine.map((line, index) => (
                          <span key={index} className={cx('agent-line', line.changed && 'agent-line--added')}>
                            {line.text}
                            {'\n'}
                          </span>
                        ))}
                      </pre>
                    </div>
                    <div>
                      <span className="muted small">Built-in</span>
                      <pre className="agent-prompt">
                        {diff.base.map((line, index) => (
                          <span key={index} className={cx('agent-line', line.changed && 'agent-line--removed')}>
                            {line.text}
                            {'\n'}
                          </span>
                        ))}
                      </pre>
                    </div>
                  </div>
                ) : (
                  <pre className="agent-prompt">{shownPrompt}</pre>
                )}
                <div className="agent-prompt-links">
                  {lines.length > PREVIEW_LINES && !diff ? (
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
          </div>

          {controls && !agent.disabled ? (
            <div className="agent-danger">
              {controls.removeNote ? <p className="muted small agent-route-note">{controls.removeNote}</p> : null}
              <div className="agent-actions">
                {agent.origin === 'custom' ? (
                  <Button variant="danger" disabled={busy} onClick={() => setAsking('delete')}>
                    Delete
                  </Button>
                ) : agent.name !== CHIEF_OF_STAFF ? (
                  <Button variant="danger" confirm disabled={busy} onClick={controls.onRemove}>
                    Remove
                  </Button>
                ) : (
                  <span className="why">The chief of staff cannot be removed: chat needs it.</span>
                )}
                {agent.origin === 'edited' ? (
                  <Button variant="danger" disabled={busy} onClick={() => setAsking('reset')}>
                    Reset to built-in
                  </Button>
                ) : null}
              </div>
              {agent.origin !== 'custom' && agent.name !== CHIEF_OF_STAFF ? (
                <p className="muted small">Remove switches the agent off. It can be restored from the Removed list.</p>
              ) : null}
            </div>
          ) : null}
        </div>
      </details>

      {saved ? (
        <p className="agent-saved st tone-ok st-say" role="status">
          <span className="st-mark" aria-hidden="true" />
          Saved
        </p>
      ) : null}
      <AgentSaveFailure error={failure} />

      <Modal
        open={asking !== null}
        title={asking === 'delete' ? `Delete ${name}?` : `Reset ${name} to the built-in?`}
        onClose={() => setAsking(null)}
      >
        <div className="agent-confirm">
          <p>
            {asking === 'delete' ? (
              <>
                The agent <span className="mono">{agent.name}</span>, its settings and its prompt are removed from onett.yaml. This cannot be undone.
              </>
            ) : (
              <>
                Your changes to <span className="mono">{agent.name}</span> (its settings and its prompt) are removed from onett.yaml, and it follows
                onett&apos;s built-in again. This cannot be undone.
              </>
            )}
          </p>
          {asking === 'delete' && controls?.removeNote ? <p className="muted small">{controls.removeNote}</p> : null}
          <div className="form-footer">
            {/* First in the order, so the Modal focuses the safe choice. */}
            <Button variant="ghost" onClick={() => setAsking(null)}>
              Keep it as it is
            </Button>
            <Button
              variant="danger-fill"
              disabled={busy}
              onClick={() => {
                const act = asking === 'delete' ? controls?.onRemove : controls?.onReset;
                setAsking(null);
                act?.();
              }}
            >
              {asking === 'delete' ? `Delete ${agent.name}` : `Reset ${agent.name}`}
            </Button>
          </div>
        </div>
      </Modal>
    </article>
  );
}
