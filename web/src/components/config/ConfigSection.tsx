// Renders one node of the config schema by its type: sections, maps, lists, scalars and `any`.
// Every edit goes through the EditContext, which writes to the change list. Nothing here holds
// the file's values itself, so the page always shows what would be saved.
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { SchemaNode } from '../../types';
import {
  activeVariant,
  dotted,
  emptyValue,
  envRefName,
  getAt,
  hasProblemUnder,
  humanizeKey,
  singularize,
  splitOptionsForVariant,
  type Path,
} from '../../lib/configDoc';
import { cx } from '../../lib/format';
import { showHarnessField } from '../../lib/harnessSections';
import { AnyInput, ScalarInput, isScalarType } from './ConfigFieldInput';
import { EntryTest } from './EntryTest';
import { HelpText } from './HelpText';
import { SecretPicker } from './SecretPicker';
import { useAgents } from '../../queries';
import { ProjectEntry, type ProjectSectionView } from './ProjectEntry';
import { mergePolicyChoices, resolveMergePolicy } from '../../lib/mergePolicy';

export interface EditContext {
  /** The file with the pending changes applied: what the inputs show. */
  draft: unknown;
  /** Problems from the last refused save, keyed by dotted path. */
  problems: Map<string, string[]>;
  /** Sets a value. Used for scalars, whole lists, new entries and new list elements. */
  setValue: (path: Path, value: unknown) => void;
  /** Clears a value: removes its key, or drops the earlier edit when the file never had it. */
  clearValue: (path: Path) => void;
  /** The file as saved, without pending changes. Lets an entry tell whether it has unsaved edits. */
  saved?: unknown;
  /** A top-level map entry to bring into view (?entry=onett), so a link can open one project. */
  focusEntry?: string;
  /** Dotted paths of the rows and headings the search matched; absent or empty when no search is on. */
  found?: Set<string>;
}

/** Messages for one path, from the last refused save. */
function issuesAt(ctx: EditContext, path: Path): string[] {
  return ctx.problems.get(dotted(path)) ?? [];
}

function Issues({ messages }: { messages: string[] }) {
  return (
    <>
      {messages.map((message, index) => (
        <p key={index} className="error-line">
          {message}
        </p>
      ))}
    </>
  );
}

/** A node with its type-specific editor. The page and every nested block enter through here. */
export function NodeEditor({
  node,
  path,
  ctx,
  nested,
  variantSibling,
  multiline,
}: {
  node: SchemaNode;
  path: Path;
  ctx: EditContext;
  nested: boolean;
  /** Set on the discriminator field (`type`): the variant node its value selects. */
  variantSibling?: SchemaNode;
  multiline?: boolean;
}) {
  switch (node.type) {
    case 'section':
      return <SectionBlock node={node} path={path} ctx={ctx} nested={nested} />;
    case 'map':
      return <MapEditor node={node} path={path} ctx={ctx} />;
    case 'list':
      return <ListEditor node={node} path={path} ctx={ctx} />;
    case 'any':
      return <AnyEditor node={node} path={path} ctx={ctx} />;
    case 'variant':
      return <VariantEditor node={node} path={path} ctx={ctx} />;
    default:
      return <FieldRow node={node} path={path} ctx={ctx} variantSibling={variantSibling} multiline={multiline} />;
  }
}

/** Fields of a section or of a map entry, in schema order, indented one step. */
function FieldList({
  fields,
  path,
  ctx,
}: {
  fields: SchemaNode[];
  path: Path;
  ctx: EditContext;
}) {
  const variant = fields.find((f) => f.type === 'variant');
  return (
    <div className="config-indent">
      {fields.filter((field) => showHarnessField(path, field.key, ctx.draft)).map((field) => (
        <NodeEditor
          key={field.key}
          node={field}
          path={[...path, field.key]}
          ctx={ctx}
          nested={true}
          variantSibling={variant && field.key === variant.discriminator ? variant : undefined}
        />
      ))}
    </div>
  );
}

/**
 * An `options` map whose fields depend on the sibling `type`. With a known type it shows that
 * type's fields; with none, or one this onett does not know, it falls back to raw JSON.
 */
function VariantEditor({ node, path, ctx }: { node: SchemaNode; path: Path; ctx: EditContext }) {
  const active = activeVariant(node, ctx.draft, path.slice(0, -1));
  if (!active) return <AnyEditor node={node} path={path} ctx={ctx} />;
  if ((active.fields ?? []).length === 0) {
    return (
      <section className="config-section">
        <BlockHead node={node} path={path} ctx={ctx} label={humanizeKey(node.key)} />
        <p className="muted">This type has no options.</p>
      </section>
    );
  }
  return (
    <section className="config-section">
      <BlockHead node={node} path={path} ctx={ctx} label={humanizeKey(node.key)} />
      <FieldList fields={active.fields ?? []} path={path} ctx={ctx} />
    </section>
  );
}

/** The "Match" mark on a row or heading the search found: a word, so it is not colour alone. */
function MatchFlag() {
  return <span className="config-found-flag">Match</span>;
}

/** A heading with its help text and any problems on the block itself. */
function BlockHead({
  node,
  path,
  ctx,
  label,
}: {
  node: SchemaNode;
  path: Path;
  ctx: EditContext;
  label: string;
}) {
  const found = ctx.found?.has(dotted(path)) ?? false;
  return (
    <>
      {path.length === 1 ? (
        <h2 className="config-section-title config-section-title--top">{label}{found ? <MatchFlag /> : null}</h2>
      ) : (
        <h3 className="config-section-title">{label}{found ? <MatchFlag /> : null}</h3>
      )}
      {node.help ? <p className="config-field-help"><HelpText text={node.help} /></p> : null}
      <Issues messages={issuesAt(ctx, path)} />
    </>
  );
}

function SectionBlock({
  node,
  path,
  ctx,
  nested,
}: {
  node: SchemaNode;
  path: Path;
  ctx: EditContext;
  nested: boolean;
}) {
  const fields = node.fields ?? [];
  return (
    <section className="config-section">
      <BlockHead node={node} path={path} ctx={ctx} label={humanizeKey(node.key)} />
      {nested ? (
        <FieldList fields={fields} path={path} ctx={ctx} />
      ) : (
        fields.map((field) => (
          <NodeEditor key={field.key} node={field} path={[...path, field.key]} ctx={ctx} nested={true} />
        ))
      )}
    </section>
  );
}

/** One scalar: label, dotted path, help, the input, then the environment note and problems. */
function FieldRow({
  node,
  path,
  ctx,
  variantSibling,
  multiline,
}: {
  node: SchemaNode;
  path: Path;
  ctx: EditContext;
  variantSibling?: SchemaNode;
  multiline?: boolean;
}) {
  const id = useId();
  // A pending switch of `type` that would drop options, waiting for a yes or no.
  const [pending, setPending] = useState<{ next: string; dropped: string[] } | null>(null);
  const labelId = `${id}-label`;
  const value = getAt(ctx.draft, path);
  const issues = issuesAt(ctx, path);
  const envName = envRefName(value);
  const optionsPath = [...path.slice(0, -1), 'options'];
  const apply = (next: unknown) => {
    if (next === undefined) ctx.clearValue(path);
    else ctx.setValue(path, next);
  };
  const switchVariant = (next: string | undefined, dropped: string[], kept: Record<string, unknown>) => {
    apply(next);
    if (dropped.length > 0) {
      if (Object.keys(kept).length === 0) ctx.clearValue(optionsPath);
      else ctx.setValue(optionsPath, kept);
    }
  };
  const onChange = (next: unknown) => {
    if (!variantSibling || (next !== undefined && typeof next !== 'string')) {
      apply(next);
      return;
    }
    const target = next === undefined ? undefined : variantSibling.variants?.[next];
    const { kept, dropped } = splitOptionsForVariant(getAt(ctx.draft, optionsPath), target);
    if (dropped.length === 0) switchVariant(next, dropped, kept);
    else setPending({ next: next ?? '', dropped });
  };
  const unsaved = isUnsaved(ctx, path, value);
  const found = ctx.found?.has(dotted(path)) ?? false;
  return (
    <div className={cx('config-field', unsaved && 'config-field--unsaved', found && 'config-field--found', issues.length > 0 && 'config-field--invalid')} data-path={dotted(path)}>
      <div className="config-field-text">
        <div className="config-field-head">
          {node.type === 'bool' ? (
            <span id={labelId} className="config-field-label">
              {humanizeKey(node.key)}
            </span>
          ) : (
            <label htmlFor={id} className="config-field-label">
              {humanizeKey(node.key)}
            </label>
          )}
          <UnsavedFlag show={unsaved} />
          {found ? <MatchFlag /> : null}
        </div>
        {node.help ? <p className="config-field-help"><HelpText text={node.help} /></p> : null}
        <span className="config-field-path mono">{dotted(path)}</span>
      </div>
      <div className="config-field-control">
      <div className="config-field-input">
        {node.secret_env && node.type === 'string' ? (
          <SecretPicker
            id={id}
            fieldKey={node.key}
            help={node.help}
            type={getAt(ctx.draft, [...path.slice(0, -2), 'type'])}
            value={value}
            invalid={issues.length > 0}
            onChange={onChange}
          />
        ) : multiline && node.type === 'string' ? (
          <textarea
            id={id}
            className="config-input config-textarea"
            rows={4}
            aria-invalid={issues.length > 0 || undefined}
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => onChange(event.target.value === '' ? undefined : event.target.value)}
          />
        ) : (
          <ScalarInput
            id={id}
            labelledBy={node.type === 'bool' ? labelId : undefined}
            type={node.type}
            value={value}
            invalid={issues.length > 0}
            enumValues={node.enum}
            defaultValue={node.default}
            onChange={onChange}
          />
        )}
        {node.default !== undefined && value !== undefined ? (
          <button type="button" className="link-button config-reset" onClick={() => ctx.clearValue(path)}>
            Reset to default ({String(node.default)})
          </button>
        ) : null}
      </div>
      {node.default !== undefined && value === undefined && node.type === 'bool' ? (
        <p className="muted config-env">Default: {node.default ? 'on' : 'off'}.</p>
      ) : null}
      {pending ? (
        <p className="config-env" role="alert">
          Changing to {pending.next || '(not set)'} drops the options it does not use:{' '}
          <span className="mono">{pending.dropped.join(', ')}</span>.{' '}
          <button
            type="button"
            className="link-button"
            onClick={() => {
              const target = pending.next === '' ? undefined : variantSibling?.variants?.[pending.next];
              const { kept, dropped } = splitOptionsForVariant(getAt(ctx.draft, optionsPath), target);
              switchVariant(pending.next === '' ? undefined : pending.next, dropped, kept);
              setPending(null);
            }}
          >
            Change
          </button>{' '}
          <button type="button" className="link-button" onClick={() => setPending(null)}>
            Keep {typeof value === 'string' && value !== '' ? value : 'current'}
          </button>
        </p>
      ) : null}
      {node.secret_env ? (
        <p className="muted config-env">
          This is the name of an environment variable that holds the secret, not the secret itself.
        </p>
      ) : null}
      {envName ? (
        <p className="muted config-env">
          Read from the environment variable {envName} when onett loads the file.
        </p>
      ) : null}
      <Issues messages={issues} />
      </div>
    </div>
  );
}

/** True when the draft's value at `path` differs from the file's. Two unset values are equal. */
function isUnsaved(ctx: EditContext, path: Path, value: unknown): boolean {
  return 'saved' in ctx && JSON.stringify(value) !== JSON.stringify(getAt(ctx.saved, path));
}

/** The "Unsaved" mark beside a field's label: a shape and a word, so it is not colour alone. */
function UnsavedFlag({ show }: { show: boolean }) {
  return show ? (
    <span className="st tone-warn config-field-flag"><span className="st-mark" aria-hidden="true" />Unsaved</span>
  ) : null;
}

function AnyEditor({ node, path, ctx }: { node: SchemaNode; path: Path; ctx: EditContext }) {
  const id = useId();
  const value = getAt(ctx.draft, path);
  const issues = issuesAt(ctx, path);
  const unsaved = isUnsaved(ctx, path, value);
  const found = ctx.found?.has(dotted(path)) ?? false;
  return (
    <div className={cx('config-field', unsaved && 'config-field--unsaved', found && 'config-field--found', issues.length > 0 && 'config-field--invalid')} data-path={dotted(path)}>
      <div className="config-field-text">
        <div className="config-field-head">
          <label htmlFor={id} className="config-field-label">
            {humanizeKey(node.key)} (JSON)
          </label>
          <UnsavedFlag show={unsaved} />
          {found ? <MatchFlag /> : null}
        </div>
        {node.help ? <p className="config-field-help"><HelpText text={node.help} /></p> : null}
        <span className="config-field-path mono">{dotted(path)}</span>
      </div>
      <div className="config-field-control">
      <AnyInput
        id={id}
        value={value}
        invalid={issues.length > 0}
        onChange={(next) => {
          if (next === undefined) ctx.clearValue(path);
          else ctx.setValue(path, next);
        }}
      />
      <Issues messages={issues} />
      </div>
    </div>
  );
}

/** The add-a-name form for maps. It checks the name before it adds anything. */
function AddEntry({
  singular,
  taken,
  onAdd,
}: {
  singular: string;
  taken: string[];
  onAdd: (name: string) => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="config-add"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = name.trim();
        if (trimmed === '') {
          setError('Enter a name.');
          return;
        }
        if (taken.includes(trimmed)) {
          setError(`A ${singular} named ${trimmed} already exists.`);
          return;
        }
        setError(null);
        setName('');
        onAdd(trimmed);
      }}
    >
      <input
        className="config-input"
        aria-label={`New ${singular} name`}
        placeholder={`${singular} name`}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          setError(null);
        }}
      />
      <button type="submit" className="btn btn-secondary">
        Add {singular}
      </button>
      {error ? <p className="error-line config-add-error">{error}</p> : null}
    </form>
  );
}

function scrollIntoView(el: HTMLElement | null) {
  el?.scrollIntoView?.({ block: 'start' });
}

/** The one inline question open on a map entry, so only one entry asks at a time. */
type EntryAction = { op: 'remove' | 'rename'; name: string } | null;

function ProjectMapEditor({
  node,
  item,
  path,
  ctx,
  names,
  focused,
}: {
  node: SchemaNode;
  item: SchemaNode;
  path: Path;
  ctx: EditContext;
  names: string[];
  focused?: string;
}) {
  const value = getAt(ctx.draft, path);
  const projects = (value ?? {}) as Record<string, Record<string, unknown>>;
  const fields = item.fields ?? [];
  const field = (key: string) => fields.find((candidate) => candidate.key === key);
  const [action, setAction] = useState<EntryAction>(null);
  const [renameTo, setRenameTo] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const projectPath = (name: string): Path => [...path, name];
  const projectValue = (name: string) => projects[name] ?? {};
  const policyMap = ((ctx.draft as Record<string, unknown> | undefined)?.policies ?? {}) as Record<string, unknown>;
  const problemKeys = [...ctx.problems.keys()];
  const hasProblems = (name: string, keys: string[]) =>
    keys.some((key) => hasProblemUnder(problemKeys, [...projectPath(name), key]));
  const foundKeys = ctx.found ?? [];
  const hasMatches = (name: string, keys: string[]) =>
    keys.some((key) => hasProblemUnder(foundKeys, [...projectPath(name), key]));
  const renderField = (name: string, key: string, multiline = false, help?: string) => {
    const node = field(key);
    if (!node) return null;
    return (
      <NodeEditor
        key={key}
        node={help ? { ...node, help } : node}
        path={[...projectPath(name), key]}
        ctx={ctx}
        nested={true}
        multiline={multiline}
      />
    );
  };
  const count = (v: unknown) => Array.isArray(v) ? v.length : 0;
  const summaries = (name: string): { rowSummary: string; sections: ProjectSectionView[] } => {
    const project = projectValue(name);
    const policy = resolveMergePolicy(project.policy, policyMap);
    const loopNode = field('loops');
    const loopValues = (project.loops ?? {}) as Record<string, unknown>;
    const loopFields = (loopNode?.fields ?? []).filter((loop) => Object.hasOwn(loopValues, loop.key));
    const loopSummary = loopFields.map((loop) => humanizeKey(loop.key)).join(', ');
    const env = (project.env ?? {}) as Record<string, unknown>;
    const observers = Array.isArray(project.observe) ? project.observe as Record<string, unknown>[] : [];
    const roles = (project.agents ?? {}) as Record<string, unknown>;
    const routing = (project.routing ?? {}) as Record<string, unknown>;
    const setupCount = count(project.setup);
    const checkCount = count(project.checks);
    const deploy = project.deploy as Record<string, unknown> | undefined;
    const deploySummary = deploy?.type === 'command' ? 'Run a command' : deploy?.type === 'noop' ? 'No deploy' : 'No deploy';
    const repo = typeof project.repo === 'string' && project.repo ? project.repo : 'Repository not set';
    const branch = typeof project.default_branch === 'string' && project.default_branch ? project.default_branch : 'main';
    const rowSummary = [repo, branch, policy.label, deploySummary, `${checkCount} ${checkCount === 1 ? 'check' : 'checks'}`].join(' · ');
    const observerSummary = observers.map((observer) => String(observer.name || observer.type || 'observer')).join(', ') || 'none';
    const agentSummary = [...Object.keys(roles), ...Object.keys(routing).map((key) => `${key} route`)].join(', ') || 'none';
    const byId = (id: string, title: string, keys: string[], summary: string, content: ReactNode): ProjectSectionView => ({
      id,
      title,
      summary,
      content,
      hasProblem: hasProblems(name, keys),
      hasMatch: hasMatches(name, keys),
    });
    const groups = [
      byId('basics', 'Basics', ['repo', 'default_branch', 'policy', 'instructions', 'paused'], policy.label, <>
        {renderField(name, 'repo')}
        {renderField(name, 'default_branch')}
        <div className="config-field">
          <label className="config-field-label" htmlFor={`project-policy-${name}`}>Who merges</label>
          <select id={`project-policy-${name}`} className="config-input" value={typeof project.policy === 'string' && project.policy ? project.policy : ''} onChange={(event) => event.target.value ? ctx.setValue([...projectPath(name), 'policy'], event.target.value) : ctx.clearValue([...projectPath(name), 'policy'])}>
            <option value="">Use default policy</option>
            {typeof project.policy === 'string' && project.policy && !Object.hasOwn(policyMap, project.policy) && !['default', 'supervised'].includes(project.policy) ? <option value={project.policy}>{project.policy} · Custom policy</option> : null}
            {mergePolicyChoices(policyMap).map((choice) => <option key={choice.name} value={choice.name}>{choice.label}</option>)}
          </select>
          <p className="config-field-help">Projects without a policy use {resolveMergePolicy(undefined, policyMap).label}. {policy.summary}</p>
        </div>
        {renderField(name, 'instructions', true, "Added to every agent's instructions for this project.")}
        {renderField(name, 'paused')}
      </>),
      byId('setup', 'Before every task', ['setup', 'checks'], `${setupCount} setup, ${checkCount} ${checkCount === 1 ? 'check' : 'checks'}`, <>
        {renderField(name, 'setup')}
        {renderField(name, 'checks')}
      </>),
      byId('environment', 'Environment for agents', ['env'], `${Object.keys(env).length} ${Object.keys(env).length === 1 ? 'variable' : 'variables'}`, renderField(name, 'env')),
      byId('deploy', 'Deploy', ['deploy'], `${deploySummary}${deploy?.health_url ? ', health check' : ''}`, renderField(name, 'deploy')),
      byId('watch', 'Watch production', ['observe'], observerSummary, renderField(name, 'observe')),
      byId('issues', 'Issues', ['intake'], '', renderField(name, 'intake')),
      byId('agents', 'Agents and routing for this project', ['agents', 'routing'], agentSummary, <>
        {renderField(name, 'agents')}
        {renderField(name, 'routing')}
      </>),
      byId('loops', 'Loop overrides', ['loops'], loopSummary, <ProjectLoops
        node={loopNode}
        path={[...projectPath(name), 'loops']}
        value={loopValues}
        ctx={ctx}
      />),
      byId('advanced', 'Advanced', ['path'], '', renderField(name, 'path', false,
        "Leave blank to let onett keep its own copy in its data directory. Set a path only for a checkout dedicated to onett. onett can rewrite that checkout's Git settings, replace its origin remote with the configured repository, and, if the checkout is clean, switch it to the latest commit on the project's configured branch without keeping a branch checked out (detached HEAD).")),
    ];
    return { rowSummary, sections: groups };
  };

  const renameEntry = (oldName: string) => {
    const next = renameTo.trim();
    if (!next) return setRenameError('Enter a name.');
    if (next === oldName) return setAction(null);
    if (names.includes(next)) return setRenameError(`A project named ${next} already exists.`);
    ctx.clearValue(projectPath(oldName));
    ctx.setValue(projectPath(next), projectValue(oldName));
    setAction(null);
    setRenameError(null);
  };

  return (
    <section className="config-section">
      <BlockHead node={node} path={path} ctx={ctx} label="Projects" />
      {names.map((name) => {
        const openAction = action?.name === name ? action.op : null;
        const { rowSummary, sections } = summaries(name);
        const actions = openAction === 'remove' ? <>
          <span>Remove {name}?</span>
          <button type="button" className="link-button config-remove" onClick={() => { ctx.clearValue(projectPath(name)); setAction(null); }}>Remove</button>
          <button type="button" className="link-button" onClick={() => setAction(null)}>Keep</button>
        </> : <>
          <button type="button" className="link-button" onClick={() => { setAction({ op: 'rename', name }); setRenameTo(name); setRenameError(null); }}>Rename</button>
          <button type="button" className="link-button config-remove" onClick={() => setAction({ op: 'remove', name })}>Remove</button>
        </>;
        return <div key={name}>
          <ProjectEntry name={name} summary={rowSummary} focused={focused === name} actions={actions} sections={sections} />
          {openAction === 'rename' ? <form className="config-rename" onSubmit={(event) => { event.preventDefault(); renameEntry(name); }}>
            <input className="config-input" aria-label={`New name for ${name}`} value={renameTo} onChange={(event) => setRenameTo(event.target.value)} />
            <button type="submit" className="btn btn-secondary">Rename</button>
            <button type="button" className="btn btn-ghost" onClick={() => setAction(null)}>Cancel</button>
            {renameError ? <p className="error-line">{renameError}</p> : null}
          </form> : null}
          <Issues messages={issuesAt(ctx, projectPath(name))} />
        </div>;
      })}
      <p className="muted small">To add a project, use <Link to="/projects?add=1">Add project</Link> on the Projects page: onett checks the repository first.</p>
    </section>
  );
}

function ProjectLoops({ node, path, value, ctx }: { node?: SchemaNode; path: Path; value: Record<string, unknown>; ctx: EditContext }) {
  const fields = node?.fields ?? [];
  const configured = fields.filter((field) => Object.hasOwn(value, field.key));
  const choices = fields.filter((field) => !Object.hasOwn(value, field.key));
  const [choice, setChoice] = useState('');
  return <div className="project-loop-overrides">
    {configured.length ? configured.map((loop) => <NodeEditor key={loop.key} node={loop} path={[...path, loop.key]} ctx={ctx} nested={true} />) : <p className="muted">This project uses the global loop settings. Change them under Loops.</p>}
    {choices.length ? <div className="project-loop-add">
      <label htmlFor={`${path.join('-')}-add`}>Override a loop for this project</label>
      <select id={`${path.join('-')}-add`} className="config-input" value={choice} onChange={(event) => setChoice(event.target.value)}>
        <option value="">Choose a loop</option>
        {choices.map((loop) => <option key={loop.key} value={loop.key}>{humanizeKey(loop.key)}</option>)}
      </select>
      <button type="button" className="btn btn-secondary" disabled={!choice} onClick={() => { if (choice) ctx.setValue([...path, choice], emptyValue(fields.find((loop) => loop.key === choice)!)); setChoice(''); }}>Add override</button>
    </div> : null}
  </div>;
}

function MapEditor({ node, path, ctx }: { node: SchemaNode; path: Path; ctx: EditContext }) {
  const value = getAt(ctx.draft, path);
  const names =
    value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : [];
  const item: SchemaNode = node.item ?? { key: node.key, type: 'any' };
  const singular = singularize(node.key).replace(/_/g, ' ');
  const [action, setAction] = useState<EntryAction>(null);
  const [renameTo, setRenameTo] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  // Only a top-level map (path of one key) takes the link's entry; nested maps ignore it.
  const focused =
    path.length === 1 && ctx.focusEntry && names.includes(ctx.focusEntry) ? ctx.focusEntry : undefined;

  if (path.length === 1 && path[0] === 'projects' && item.type === 'section') {
    return <ProjectMapEditor node={node} item={item} path={path} ctx={ctx} names={names} focused={focused} />;
  }

  const add = (name: string) => ctx.setValue([...path, name], emptyValue(item));

  const renameEntry = (oldName: string) => {
    const next = renameTo.trim();
    if (next === '') {
      setRenameError('Enter a name.');
      return;
    }
    if (next === oldName) {
      setAction(null);
      return;
    }
    if (names.includes(next)) {
      setRenameError(`A ${singular} named ${next} already exists.`);
      return;
    }
    // A rename is the old key removed and the new key set to the same value.
    const old = getAt(ctx.draft, [...path, oldName]);
    ctx.clearValue([...path, oldName]);
    ctx.setValue([...path, next], old);
    setAction(null);
    setRenameError(null);
  };

  const head = <BlockHead node={node} path={path} ctx={ctx} label={humanizeKey(node.key)} />;

  if (isScalarType(item.type)) {
    const values = (value ?? {}) as Record<string, unknown>;
    return (
      <section className="config-section">
        {head}
        <table className="table config-map-table">
          <thead>
            <tr>
              <th scope="col">{humanizeKey(singular)}</th>
              <th scope="col">Value</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {names.map((name) => {
              const entryPath = [...path, name];
              const issues = issuesAt(ctx, entryPath);
              return (
                <tr key={name}>
                  <td className="mono">{name}</td>
                  <td>
                    <ScalarInput
                      id={dotted(entryPath)}
                      label={`${humanizeKey(singular)} ${name}`}
                      type={item.type}
                      value={values[name]}
                      invalid={issues.length > 0}
                      onChange={(next) => {
                        if (next === undefined) ctx.clearValue(entryPath);
                        else ctx.setValue(entryPath, next);
                      }}
                    />
                    <Issues messages={issues} />
                  </td>
                  <td>
                    <button type="button" className="link-button config-remove" onClick={() => ctx.clearValue(entryPath)}>
                      Remove
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <AddEntry singular={singular} taken={names} onAdd={add} />
      </section>
    );
  }

  return (
    <section className="config-section">
      {head}
      {path.length === 1 && path[0] === 'agents' ? <BuiltinAgentsNote written={names} /> : null}
      {names.map((name) => {
        const entryPath = [...path, name];
        const open = action?.name === name ? action.op : null;
        return (
          <div
            className={cx('card', 'config-entry', focused === name && 'config-entry-focus')}
            key={name}
            id={focused === name ? `config-entry-${name}` : undefined}
            ref={focused === name ? scrollIntoView : undefined}
          >
            <div className="config-entry-head">
              <span className="config-entry-name">{name}</span>
              <span className="row-actions">
                {open === 'remove' ? (
                  <>
                    <span>Remove {name}?</span>
                    <button
                      type="button"
                      className="link-button config-remove"
                      onClick={() => {
                        ctx.clearValue(entryPath);
                        setAction(null);
                      }}
                    >
                      Remove
                    </button>
                    <button type="button" className="link-button" onClick={() => setAction(null)}>
                      Keep
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => {
                        setAction({ op: 'rename', name });
                        setRenameTo(name);
                        setRenameError(null);
                      }}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="link-button config-remove"
                      onClick={() => setAction({ op: 'remove', name })}
                    >
                      Remove
                    </button>
                  </>
                )}
              </span>
            </div>
            {open === 'rename' ? (
              <form
                className="config-rename"
                onSubmit={(event) => {
                  event.preventDefault();
                  renameEntry(name);
                }}
              >
                <input
                  className="config-input"
                  aria-label={`New name for ${name}`}
                  value={renameTo}
                  onChange={(event) => setRenameTo(event.target.value)}
                />
                <button type="submit" className="btn btn-secondary">
                  Rename
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setAction(null)}>
                  Cancel
                </button>
                {renameError ? <p className="error-line">{renameError}</p> : null}
              </form>
            ) : null}
            <Issues messages={issuesAt(ctx, entryPath)} />
            {item.type === 'section' ? (
              <FieldList fields={item.fields ?? []} path={entryPath} ctx={ctx} />
            ) : (
              <NodeEditor node={{ ...item, key: name }} path={entryPath} ctx={ctx} nested={true} />
            )}
          </div>
        );
      })}
      {path.length === 1 && path[0] === 'projects' ? (
        <p className="muted small">
          To add a project, use <Link to="/projects?add=1">Add project</Link> on the Projects page: onett checks the repository
          first.
        </p>
      ) : (
        <AddEntry singular={singular} taken={names} onAdd={add} />
      )}
    </section>
  );
}

/**
 * The built-in agents the file does not write. They are in effect without an entry, so an empty
 * Agents list on a fresh install is not "no agents"; the Agents page edits them.
 */
function BuiltinAgentsNote({ written }: { written: string[] }) {
  const { data } = useAgents();
  const builtin = (data ?? []).filter((a) => a.origin === 'builtin' && !written.includes(a.name));
  if (builtin.length === 0) return null;
  return (
    <p className="muted" data-testid="builtin-agents-note">
      Built in, so not listed here: {builtin.map((a) => a.name).join(', ')}. Add an entry with the
      same name to replace one.
    </p>
  );
}

function ListEditor({ node, path, ctx }: { node: SchemaNode; path: Path; ctx: EditContext }) {
  const value = getAt(ctx.draft, path);
  const items = Array.isArray(value) ? value : [];
  const item: SchemaNode = node.item ?? { key: node.key, type: 'any' };
  const singular = singularize(node.key).replace(/_/g, ' ');
  const entryKind = path.length === 1 && path[0] === 'channels'
    ? 'channel'
    : path.length === 1 && path[0] === 'notify'
      ? 'notifier'
      : singular;
  const scalar = isScalarType(item.type);

  const add = () => {
    // An existing list gets the new element at its end; a missing list is created with it.
    if (Array.isArray(value)) ctx.setValue([...path, String(items.length)], emptyValue(item));
    else ctx.setValue(path, [emptyValue(item)]);
  };

  // Removing shifts the later indexes, so the whole list is set again rather than deleting one
  // index. That keeps the replayed changes matching what the owner sees.
  const removeAt = (index: number) => ctx.setValue(path, items.filter((_, i) => i !== index));

  return (
    <section className="config-section">
      <BlockHead node={node} path={path} ctx={ctx} label={humanizeKey(node.key)} />
      {items.map((element, index) => {
        const elementPath = [...path, String(index)];
        const issues = issuesAt(ctx, elementPath);
        if (scalar) {
          return (
            <div className="config-list-row" key={index}>
              <div className="config-list-input">
                <ScalarInput
                  id={dotted(elementPath)}
                  label={`${humanizeKey(singular)} ${index + 1}`}
                  type={item.type}
                  value={element}
                  invalid={issues.length > 0}
                  onChange={(next) => {
                    if (next === undefined) ctx.clearValue(elementPath);
                    else ctx.setValue(elementPath, next);
                  }}
                />
                <Issues messages={issues} />
              </div>
              <button type="button" className="link-button config-remove" onClick={() => removeAt(index)}>
                Remove
              </button>
            </div>
          );
        }
        const type = element && typeof element === 'object' ? (element as Record<string, unknown>).type : undefined;
        const title = (path[0] === 'channels' || path[0] === 'notify') && typeof type === 'string'
          ? `${type === 'ntfy' ? 'ntfy' : humanizeKey(type)} ${entryKind}`
          : `${humanizeKey(singular)} ${index + 1}`;
        return (
          <div className="card config-entry" key={index}>
            <div className="config-entry-head">
              <span className="config-entry-name">{title}</span>
              <span className="row-actions">
                <EntryTest path={elementPath} ctx={ctx} />
                <button type="button" className="link-button config-remove" onClick={() => removeAt(index)}>
                  Remove
                </button>
              </span>
            </div>
            <Issues messages={issues} />
            {item.type === 'section' ? (
              <FieldList fields={item.fields ?? []} path={elementPath} ctx={ctx} />
            ) : (
              <NodeEditor node={{ ...item, key: singular }} path={elementPath} ctx={ctx} nested={true} />
            )}
          </div>
        );
      })}
      <button type="button" className="btn btn-secondary config-list-add" onClick={add}>
        Add {entryKind}
      </button>
    </section>
  );
}
