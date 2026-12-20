// The Agents page: every configured role as a card. Owners also add, edit, remove and restore
// agents here; each change is one save of the config file, the same as the config editor makes.
import { useEffect, useState } from 'react';
import { useCan } from '../auth';
import { AgentCard, commandCheckLabel, type AgentControls } from '../components/AgentCard';
import { AgentEditor } from '../components/AgentEditor';
import { Button } from '../components/Button';
import { Empty } from '../components/Empty';
import { ErrorLine } from '../components/ErrorLine';
import { PageHeader } from '../components/PageHeader';
import {
  blankForm,
  formFromAgent,
  formFromEntry,
  hasEntry,
  fileRouting,
  removeChanges,
  routeDropNote,
  routesNaming,
  resetChanges,
  restoreChanges,
  type AgentEntry,
} from '../lib/agentChanges';
import { useAgents, useConfigDocument, useSaveConfigDocument } from '../queries';
import type { AgentView, ConfigChange } from '../types';
import './settings.css';
import './Agents.css';

type Editing = { mode: 'new' } | { mode: 'edit'; agent: AgentView };

/** How long the "Saved" note stays on a card after a save. */
const SAVED_MS = 2600;

/** The Edit button in an agent's card (the card's root carries data-agent), or undefined. */
function editButtonFor(name: string): HTMLButtonElement | undefined {
  const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(name) : name;
  const card = document.querySelector(`[data-agent="${escaped}"]`);
  return Array.from(card?.querySelectorAll('button') ?? []).find((button) => button.textContent?.trim() === 'Edit');
}

/**
 * The editor replaces its row when it closes, and focus would fall to the page body. After the list
 * has rendered again, put focus back on the control the editor was opened from.
 */
function returnFocus(from: Editing | null) {
  window.setTimeout(() => {
    const target =
      from !== null && from.mode === 'edit'
        ? editButtonFor(from.agent.name)
        : from !== null
          ? document.querySelector<HTMLButtonElement>('[data-new-agent]')
          : null;
    if (target && !target.disabled) target.focus();
  }, 0);
}

export function Agents() {
  const owner = useCan('administer');
  const agents = useAgents();
  // Only owners may read the config file; viewers never ask for it.
  const configDoc = useConfigDocument(owner);
  const save = useSaveConfigDocument();
  const [editing, setEditing] = useState<Editing | null>(null);
  // The last remove, reset or restore that was refused, and the agent it was for. The card shows
  // it under its own buttons; the editor shows its own failures.
  const [failure, setFailure] = useState<{ name: string; error: unknown } | null>(null);
  // The agent whose change was saved last; its card says so for a moment.
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (saved === null) return;
    const timer = window.setTimeout(() => setSaved(null), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const doc = owner ? configDoc.data : undefined;
  const fileAgents: Record<string, AgentEntry> = (doc?.document as { agents?: Record<string, AgentEntry> } | undefined)?.agents ?? {};
  const routing = fileRouting(doc?.document, doc?.default_routing);
  const apply = (name: string, changes: ConfigChange[]) => {
    if (!doc) return;
    setFailure(null);
    save.mutate(
      { version: doc.version, changes },
      {
        onSuccess: () => setSaved(name),
        onError: (err) => {
          setFailure({ name, error: err });
          // The file may have changed under us (a conflict), so take the current one again.
          void configDoc.refetch();
        },
      },
    );
  };

  /** The editor's starting values: the file's entry when it has one, else the computed view. */
  const editForm = (agent: AgentView) =>
    hasEntry(fileAgents, agent.name) ? formFromEntry(agent.name, fileAgents[agent.name], agent) : formFromAgent(agent);

  /** The failure to show under this card: only the card whose action was refused. */
  const failureFor = (agent: AgentView): unknown =>
    failure !== null && failure.name === agent.name ? failure.error : null;

  const controlsFor = (agent: AgentView): AgentControls | undefined => {
    if (!owner) return undefined;
    return {
      busy: !doc || save.isPending,
      removeNote: ((refs) => (refs.length > 0 ? routeDropNote(refs) : undefined))(routesNaming(agent.name, routing)),
      onEdit: () => setEditing({ mode: 'edit', agent }),
      onRemove: () => apply(agent.name, removeChanges(agent, fileAgents, routing)),
      onReset: () => apply(agent.name, resetChanges(agent.name, fileAgents)),
      onRestore: () => apply(agent.name, restoreChanges(agent.name, fileAgents)),
    };
  };

  const card = (agent: AgentView) => (
    <AgentCard key={agent.name} agent={agent} controls={controlsFor(agent)} failure={failureFor(agent)} saved={saved === agent.name} />
  );

  const all = agents.data ?? [];
  const enabled = all.filter((a) => !a.disabled);
  const removed = all.filter((a) => a.disabled);
  const addable = owner && doc !== undefined && editing === null && !save.isPending;
  const customized = all.filter((a) => a.origin === 'edited' || a.origin === 'custom').length;
  const missing = enabled.filter(
    (a) => commandCheckLabel(a.harness_type, a.harness_cli_found, a.harness_command_check) === 'Command missing',
  ).length;

  // The editor takes the place of the card it edits; a new agent's editor comes first in the list.
  const editor =
    editing && doc ? (
      <AgentEditor
        key={editing.mode === 'edit' ? editing.agent.name : 'new'}
        mode={editing.mode}
        initial={editing.mode === 'edit' ? editForm(editing.agent) : blankForm()}
        existing={all}
        fileAgents={fileAgents}
        version={doc.version}
        harnessChoices={doc.harness_choices}
        onDone={(name) => {
          returnFocus(editing);
          setEditing(null);
          setSaved(name);
        }}
        onCancel={() => {
          returnFocus(editing);
          setEditing(null);
        }}
        onSaveError={() => void configDoc.refetch()}
      />
    ) : null;

  return (
    <>
      <PageHeader
        title="Agents"
        actions={
          owner ? (
            <Button data-new-agent variant="primary" disabled={!addable} onClick={() => setEditing({ mode: 'new' })}>
              New agent
            </Button>
          ) : undefined
        }
      />
      {agents.isSuccess && all.length > 0 ? (
        <p className="agents-summary">
          <span>{enabled.length === 1 ? '1 agent' : `${enabled.length} agents`}</span>
          {customized > 0 ? <span>{customized} customized</span> : null}
          {missing > 0 ? (
            <span className="st tone-danger">
              <span className="st-mark" aria-hidden="true" />
              {missing === 1 ? '1 command missing' : `${missing} commands missing`}
            </span>
          ) : null}
          {removed.length > 0 ? <span>{removed.length} removed</span> : null}
        </p>
      ) : null}
      {!owner ? <p className="why agents-viewer-note">Only an owner can add or change agents.</p> : null}
      {agents.error ? (
        <div className="retry-row">
          <ErrorLine error={agents.error} />
          <Button onClick={() => void agents.refetch()}>Try again</Button>
        </div>
      ) : null}
      {owner && configDoc.error ? (
        <div className="retry-row">
          <ErrorLine error={configDoc.error} />
          <span className="why">Agents cannot be changed until the config file loads.</span>
          <Button onClick={() => void configDoc.refetch()}>Try again</Button>
        </div>
      ) : null}

      {agents.isPending ? (
        <div className="agents-list agents-skel" role="status">
          <span className="sr-only">Loading agents…</span>
          <span className="skel" />
          <span className="skel" />
          <span className="skel" />
        </div>
      ) : null}

      {agents.isSuccess && all.length === 0 ? (
        <Empty>{owner ? 'No agents are configured. Add one with New agent.' : 'No agents are configured. Roles are set under agents in onett.yaml.'}</Empty>
      ) : null}
      <div className="agents-list">
        {editing?.mode === 'new' ? editor : null}
        {enabled.map((agent) =>
          editing?.mode === 'edit' && editing.agent.name === agent.name && editor ? editor : card(agent),
        )}
      </div>
      {removed.length > 0 ? (
        <>
          <h2 className="agents-heading">Removed</h2>
          <div className="agents-list">{removed.map(card)}</div>
        </>
      ) : null}
    </>
  );
}
