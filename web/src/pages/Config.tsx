// The Config page. Owners get the editor (visual by default, YAML as the other tab). Everyone
// else gets the read-only view with secrets hidden. A 403 from the document also falls back to
// the read-only view, in case the role changed while the page was open.
import { useState } from 'react';
import { ApiError } from '../api';
import { useCan } from '../auth';
import { clearDrafts } from '../lib/configDraft';
import { useConfig, useConfigDocument, useReloadConfig } from '../queries';
import { useParamState } from '../useParamState';
import { Button } from '../components/Button';
import { ChannelSetup } from '../components/config/ChannelSetup';
import { ConfigEditor } from '../components/config/ConfigEditor';
import { SecretsPanel } from '../components/config/SecretsPanel';
import { YamlEditor } from '../components/config/YamlEditor';
import { Callout } from '../components/Callout';
import { ErrorLine } from '../components/ErrorLine';
import { JsonView } from '../components/JsonView';
import { PageHeader } from '../components/PageHeader';
import './settings.css';
import './Config.css';

type Mode = 'visual' | 'yaml' | 'secrets' | 'setup';

export function Config() {
  return useCan('administer') ? <OwnerConfig /> : <ViewerConfig />;
}

/** Everyone who is not an owner: the redacted file as JSON, and Reload for operators. */
function ViewerConfig() {
  const config = useConfig();
  const reload = useReloadConfig();
  const canOperate = useCan('operate');

  return (
    <>
      <PageHeader
        title="Config"
        actions={
          canOperate ? (
            <Button disabled={reload.isPending} onClick={() => reload.mutate()}>
              Reload
            </Button>
          ) : undefined
        }
      />
      <Callout tone="muted">Only an owner can change settings. Secrets are hidden.</Callout>
      <p className="config-path">
        <span className="muted small">File</span>
        <span className="mono">{config.data?.path || '—'}</span>
        {reload.isSuccess ? <span className="st tone-ok st-say" role="status"><span className="st-mark" aria-hidden="true" />Reloaded from file</span> : null}
      </p>
      {config.error ? (
        <div className="retry-row">
          <ErrorLine error={config.error} />
          <Button onClick={() => void config.refetch()}>Try again</Button>
        </div>
      ) : (
        <ErrorLine error={reload.error} />
      )}
      {config.isPending ? (
        <div className="config-skel" role="status">
          <span className="sr-only">Loading config…</span>
          <span className="skel" />
        </div>
      ) : null}
      {config.data ? <JsonView value={config.data} /> : null}
    </>
  );
}

/** The owner's page: the visual editor, the YAML tab, the Secrets tab or the guided Setup, chosen with ?mode= in the URL. */
function OwnerConfig() {
  const [modeParam, setModeParam] = useParamState('mode');
  const mode: Mode = modeParam === 'yaml' || modeParam === 'secrets' || modeParam === 'setup' ? modeParam : 'visual';
  const doc = useConfigDocument();
  const reload = useReloadConfig();
  // Whether the open editor has unsaved edits; it reports this up so a switch can ask first.
  const [dirty, setDirty] = useState(false);

  const loading = (
    <div className="config-skel" role="status">
      <span className="sr-only">Loading config…</span>
      <span className="skel" />
      <span className="skel" />
    </div>
  );

  if (doc.error instanceof ApiError && doc.error.status === 403) return <ViewerConfig />;

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    if (dirty && !window.confirm('Discard unsaved changes?')) return;
    clearDrafts();
    setDirty(false);
    setModeParam(next === 'visual' ? '' : next);
  };

  return (
    <>
      <PageHeader
        title="Config"
        actions={
          <>
            <div className="segmented" role="group" aria-label="Editor mode">
              <button
                type="button"
                className={mode === 'visual' ? 'on' : undefined}
                aria-pressed={mode === 'visual'}
                onClick={() => switchMode('visual')}
              >
                Visual
              </button>
              <button
                type="button"
                className={mode === 'setup' ? 'on' : undefined}
                aria-pressed={mode === 'setup'}
                onClick={() => switchMode('setup')}
              >
                Setup
              </button>
              <button
                type="button"
                className={mode === 'yaml' ? 'on' : undefined}
                aria-pressed={mode === 'yaml'}
                onClick={() => switchMode('yaml')}
              >
                YAML
              </button>
              <button
                type="button"
                className={mode === 'secrets' ? 'on' : undefined}
                aria-pressed={mode === 'secrets'}
                onClick={() => switchMode('secrets')}
              >
                Secrets
              </button>
            </div>
            <Button disabled={reload.isPending} onClick={() => reload.mutate()}>
              {reload.isPending ? 'Reloading…' : 'Reload from file'}
            </Button>
          </>
        }
      />
      <p className="config-path">
        <span className="muted small">File</span>
        <span className="mono">{doc.data?.path ?? ''}</span>
        {reload.isSuccess ? <span className="st tone-ok st-say" role="status"><span className="st-mark" aria-hidden="true" />Reloaded from file</span> : null}
      </p>
      {doc.error ? (
        <div className="retry-row">
          <ErrorLine error={doc.error} />
          <Button onClick={() => void doc.refetch()}>Try again</Button>
        </div>
      ) : (
        <ErrorLine error={reload.error} />
      )}

      {mode === 'secrets' ? (
        <SecretsPanel />
      ) : mode === 'setup' ? (
        doc.data ? <ChannelSetup doc={doc.data} /> : doc.isPending ? loading : null
      ) : mode === 'yaml' ? (
        <YamlEditor onDirtyChange={setDirty} />
      ) : doc.data ? (
        <ConfigEditor doc={doc.data} refetch={doc.refetch} onDirtyChange={setDirty} onOpenSetup={() => switchMode('setup')} />
      ) : doc.isPending ? loading : null}
    </>
  );
}
