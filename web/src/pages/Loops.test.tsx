// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ owner: true, save: vi.fn(), savePending: false, document: null as unknown, documentLoading: false, documentError: null as Error | null, documentRefetch: vi.fn(), loopRows: [] as unknown[], refreshedRows: null as unknown[] | null, loopRefetchError: false }));
vi.mock('../auth', () => ({ useCan: (action: string) => action === 'administer' ? mocks.owner : true }));
vi.mock('../queries', () => ({
  useLoops: () => ({ data: mocks.loopRows, isSuccess: !mocks.loopRefetchError, error: mocks.loopRefetchError ? new Error('refresh failed') : null, refetch: async () => { if (!mocks.loopRefetchError && mocks.refreshedRows) mocks.loopRows = mocks.refreshedRows; return { isError: mocks.loopRefetchError, data: mocks.refreshedRows ?? mocks.loopRows }; } }),
  useRunLoop: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false }),
  useConfigDocument: () => ({ data: mocks.document, isLoading: mocks.documentLoading, error: mocks.documentError, refetch: mocks.documentRefetch }),
  useSaveConfigDocument: () => ({ mutateAsync: mocks.save, isPending: mocks.savePending }),
}));

import { Loops } from './Loops';

const configDoc = {
  version: 'v1', path: '', default_routing: {},
  document: {
    self_project: 'onett',
    loops: { issue_intake: { enabled: true, every: '5m', label: 'onett' }, self_update: { every: '5m' } },
    projects: { onett: { loops: {} }, home: { loops: { issue_intake: { enabled: false, every: '12m', label: 'preserve-me' } } } },
  },
  schema: { key: '', type: 'section', fields: [{ key: 'loops', type: 'section', fields: [{ key: 'issue_intake', type: 'section', fields: [{ key: 'enabled', type: 'bool', default: true }] }, { key: 'self_update', type: 'section', fields: [{ key: 'enabled', type: 'bool' }, { key: 'every', type: 'duration', default: '5m' }] }] }] },
};

const row = (project: string, enabled = true, every = '5m') => ({ name: 'issue_intake', project, enabled, every, last_run_at: '', last_error: '' });
function renderPage() { return render(<MemoryRouter><Loops /></MemoryRouter>); }
function saveProjectEnabled(project: string, choice: 'on' | 'off') {
  fireEvent.click(screen.getAllByRole('button', { name: `Edit schedule Issue Intake for ${project}` })[0]);
  fireEvent.change(screen.getAllByLabelText('Enabled')[0], { target: { value: choice } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
}

beforeEach(() => {
  mocks.owner = true;
  mocks.document = configDoc;
  mocks.documentLoading = false;
  mocks.documentError = null;
  mocks.documentRefetch.mockReset().mockImplementation(async () => ({ isError: false, data: mocks.document }));
  mocks.loopRows = [row('onett'), row('home', false, '12m')];
  mocks.refreshedRows = null;
  mocks.loopRefetchError = false;
  mocks.save.mockReset().mockResolvedValue({ version: 'v2' });
  mocks.savePending = false;
});
afterEach(cleanup);

describe('Loops settings', () => {
  it('keeps factory defaults available with zero runtime projects and saves only the selected loop fields', async () => {
    mocks.loopRows = [];
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Enabled'), { target: { value: 'off' } });
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].changes).toEqual([
      { op: 'set', path: ['loops', 'issue_intake', 'enabled'], value: false },
      { op: 'set', path: ['loops', 'issue_intake', 'every'], value: '10m' },
    ]);
  });

  it('keeps an invalid interval draft and names the expected duration form', async () => {
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '5 minutes' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(screen.getAllByRole('alert')[0]).toHaveTextContent('Enter a duration greater than zero, such as 30s, 5m or 1h.'));
    expect(screen.getAllByLabelText('Run every')[0]).toHaveValue('5 minutes');
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('shows a 422 config edit error when the API has no structured problems', async () => {
    const { ConfigApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ConfigApiError(422, 'loops.issue_intake.every: parent is not a mapping or list', []));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('loops.issue_intake.every: parent is not a mapping or list');
    expect(screen.getByLabelText('Run every')).toHaveValue('10m');
  });

  it('does not validate an unchanged legacy interval when saving only Enabled', async () => {
    mocks.document = { ...configDoc, document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { ...configDoc.document.loops.issue_intake, every: '.5h' } } } };
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getAllByLabelText('Enabled')[0], { target: { value: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].changes).toEqual([{ op: 'set', path: ['loops', 'issue_intake', 'enabled'], value: false }]);
    expect(screen.queryByText('Enter a duration greater than zero, such as 30s, 5m or 1h.')).toBeNull();
  });

  it('preserves numeric factory and project intervals when only changing Enabled', async () => {
    mocks.document = {
      ...configDoc,
      document: {
        ...configDoc.document,
        loops: { ...configDoc.document.loops, issue_intake: { enabled: true, every: 0 } },
        projects: { ...configDoc.document.projects, home: { loops: { issue_intake: { enabled: true, every: 0 } } } },
      },
    };
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getAllByLabelText('Enabled')[0], { target: { value: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save.mock.calls[0][0].changes).toEqual([
      { op: 'set', path: ['loops', 'issue_intake', 'enabled'], value: false },
    ]);

    mocks.save.mockClear();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByRole('combobox', { name: 'Enabled' })[0], { target: { value: 'off' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save.mock.calls[0][0].changes).toEqual([
      { op: 'set', path: ['projects', 'home', 'loops', 'issue_intake', 'enabled'], value: false },
    ]);
  });

  it('preserves a YAML off factory override when only changing its interval', async () => {
    mocks.document = { ...configDoc, document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: 'off', every: '12m' } } } };
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    expect(within(screen.getByRole('region', { name: 'Factory loop defaults' })).getByLabelText('Enabled')).toHaveValue('off');
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].changes).toEqual([{ op: 'set', path: ['loops', 'issue_intake', 'every'], value: '10m' }]);
  });

  it('shows factory references as a separate choice and clears only the selected Enabled override', async () => {
    mocks.document = { ...configDoc, document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: '${ISSUE_INTAKE_ENABLED}', every: '12m' } } } };
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    const enabled = within(screen.getByRole('region', { name: 'Factory loop defaults' })).getByLabelText('Enabled');
    expect(enabled).toHaveValue('reference');
    expect(within(enabled).getByRole('option', { name: 'Keep configured value' })).toBeTruthy();
    fireEvent.change(enabled, { target: { value: 'default' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].changes).toEqual([{ op: 'delete', path: ['loops', 'issue_intake', 'enabled'] }]);
  });

  it('shows merged factory values and links unsafe edits to Config', () => {
    mocks.document = {
      ...configDoc,
      document: { ...configDoc.document, loops: { issue_intake: { '<<': { enabled: false, every: '12m' } } } },
    };
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    const panel = screen.getByRole('region', { name: 'Factory loop defaults' });
    expect(within(panel).getByLabelText('Enabled')).toHaveValue('off');
    expect(within(panel).getByLabelText('Run every')).toHaveValue('12m');
    expect(within(panel).getByText(/Enabled uses a YAML merge/)).toHaveTextContent('Config → Loops');
    expect(within(panel).getByText(/Run every uses a YAML merge/)).toHaveTextContent('Config → Loops');
    expect(within(panel).getByLabelText('Enabled')).toBeDisabled();
    expect(within(panel).getByLabelText('Run every')).toBeDisabled();
    expect(within(panel).getByRole('button', { name: 'Save defaults' })).toBeDisabled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('shows factory defaults inherited from the parent loops merge and disables unsafe edits', () => {
    mocks.document = {
      ...configDoc,
      document: {
        ...configDoc.document,
        loops: { '<<': { issue_intake: { enabled: false, every: '12m' } } },
      },
    };
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    const panel = screen.getByRole('region', { name: 'Factory loop defaults' });
    expect(within(panel).getByLabelText('Enabled')).toHaveValue('off');
    expect(within(panel).getByLabelText('Run every')).toHaveValue('12m');
    expect(within(panel).getByText(/Enabled uses a YAML merge/)).toBeTruthy();
    expect(within(panel).getByLabelText('Enabled')).toBeDisabled();
    expect(within(panel).getByRole('button', { name: 'Save defaults' })).toBeDisabled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('explains and disables project edits inherited through a parent YAML merge', () => {
    mocks.document = {
      ...configDoc,
      document: {
        ...configDoc.document,
        projects: {
          ...configDoc.document.projects,
          home: { '<<': { loops: { issue_intake: { enabled: false, every: '12m' } } } },
        },
      },
    };
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    expect(screen.getAllByLabelText('Enabled').find((control) => control.tagName === 'SELECT')).toHaveValue('off');
    expect(screen.getAllByText(/This project loop uses shared YAML/)[0]).toHaveTextContent('Config → Projects');
    expect(screen.getAllByRole('button', { name: 'Save' })[0]).toBeDisabled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('preserves a YAML off project override when only changing its interval', async () => {
    mocks.document = {
      ...configDoc,
      document: {
        ...configDoc.document,
        projects: {
          ...configDoc.document.projects,
          home: { loops: { issue_intake: { enabled: 'off', every: '12m' } } },
        },
      },
    };
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    expect(screen.getAllByLabelText('Enabled').find((control) => control.tagName === 'SELECT')).toHaveValue('off');
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '10m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].changes).toEqual([{ op: 'set', path: ['projects', 'home', 'loops', 'issue_intake', 'every'], value: '10m' }]);
  });

  it('directs nested merge-backed project edits to Config instead of attempting an unsafe write', () => {
    mocks.document = {
      ...configDoc,
      document: {
        ...configDoc.document,
        projects: {
          ...configDoc.document.projects,
          home: { loops: { issue_intake: { '<<': [{ '<<': { enabled: false, label: 'shared' }, every: '12m' }, { description: 'keep' }] } } },
        },
      },
    };
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    expect(screen.getAllByText(/This project loop uses shared YAML/)[0]).toHaveTextContent('Config → Projects');
    expect(screen.getAllByLabelText('Run every')[0]).toBeDisabled();
    expect(screen.getAllByRole('button', { name: 'Save' })[0]).toBeDisabled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('shows a null project Enabled value as inherited', () => {
    mocks.document = {
      ...configDoc,
      document: {
        ...configDoc.document,
        projects: { ...configDoc.document.projects, home: { loops: { issue_intake: { enabled: null, every: '12m' } } } },
      },
    };
    renderPage();
    expect(screen.getAllByText('Enabled inherited · interval override')).toHaveLength(2);
  });

  it('refuses to clear an Enabled value supplied through a YAML merge and links to Config', () => {
    mocks.document = {
      ...configDoc,
      document: {
        ...configDoc.document,
        projects: {
          ...configDoc.document.projects,
          home: { loops: { issue_intake: { '<<': { enabled: false, every: '30m', label: 'shared' }, enabled: true } } },
        },
      },
    };
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    expect(screen.getAllByText(/This project loop uses shared YAML/)[0]).toHaveTextContent('Config → Projects');
    expect(screen.getAllByLabelText('Enabled').find((control) => control.tagName === 'SELECT')).toBeDisabled();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('preserves YAML n factory and project overrides when only changing their intervals', async () => {
    mocks.document = {
      ...configDoc,
      document: {
        ...configDoc.document,
        loops: { ...configDoc.document.loops, issue_intake: { enabled: 'n', every: '12m' } },
        projects: { ...configDoc.document.projects, home: { loops: { issue_intake: { enabled: 'n', every: '12m' } } } },
      },
    };
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    expect(screen.getAllByLabelText('Enabled')[0]).toHaveValue('off');
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save.mock.calls[0][0].changes).toEqual([{ op: 'set', path: ['loops', 'issue_intake', 'every'], value: '10m' }]);

    mocks.save.mockClear();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    expect(screen.getAllByLabelText('Enabled').find((control) => control.tagName === 'SELECT')).toHaveValue('off');
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '10m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save.mock.calls[0][0].changes).toEqual([{ op: 'set', path: ['projects', 'home', 'loops', 'issue_intake', 'every'], value: '10m' }]);
  });

  it('preserves environment-backed Enabled values when only changing factory or project schedules', async () => {
    mocks.document = {
      ...configDoc,
      document: {
        ...configDoc.document,
        loops: { ...configDoc.document.loops, issue_intake: { enabled: '${ISSUE_INTAKE_ENABLED}', every: '12m' } },
        projects: { ...configDoc.document.projects, home: { loops: { issue_intake: { enabled: '${ISSUE_INTAKE_ENABLED}', every: '12m' } } } },
      },
    };
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save.mock.calls[0][0].changes).toEqual([{ op: 'set', path: ['loops', 'issue_intake', 'every'], value: '10m' }]);

    mocks.save.mockClear();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '10m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save.mock.calls[0][0].changes).toEqual([{ op: 'set', path: ['projects', 'home', 'loops', 'issue_intake', 'every'], value: '10m' }]);
  });

  it('returns keyboard focus to the project edit button on Cancel', () => {
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    const cancel = screen.getAllByRole('button', { name: 'Cancel' })[0];
    cancel.focus();
    fireEvent.click(cancel);
    expect((document.activeElement as HTMLButtonElement).dataset.loopEditKey).toBe(JSON.stringify(['home', 'issue_intake']));
  });

  it('shows a generic server write failure as unsaved and keeps the draft', async () => {
    mocks.save.mockRejectedValue(new Error('write config: disk full'));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('write config: disk full');
    expect(screen.getByLabelText('Run every')).toHaveValue('10m');
    expect(screen.queryByText(/Settings saved/)).toBeNull();
  });

  it('shows initial config load errors and offers retry while factory editing is disabled', () => {
    mocks.document = null;
    mocks.documentError = new Error('offline');
    renderPage();
    expect(screen.getByText(/Couldn’t load loop settings/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mocks.documentRefetch).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Edit factory defaults' })).toBeDisabled();
  });

  it('keeps factory Self-update On draft and gives the recovery link when an empty env command is refused', async () => {
    const { ConfigApiError } = await import('../api');
    mocks.loopRows = [];
    mocks.document = {
      ...configDoc,
      document: { ...configDoc.document, loops: { ...configDoc.document.loops, self_update: { enabled: false, every: '5m', command: '${ONETT_UPDATE_COMMAND}' } } },
    };
    mocks.save.mockRejectedValue(new ConfigApiError(422, 'invalid', [{ path: 'loops.self_update.command', message: 'required when self_update is enabled' }]));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Loop'), { target: { value: 'self_update' } });
    fireEvent.change(screen.getByLabelText('Enabled'), { target: { value: 'on' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByRole('link', { name: 'Self-update settings' })).toHaveAttribute('href', '/config?section=self-update');
    expect(screen.getByLabelText('Enabled')).toHaveValue('on');
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it('keeps an existing Enabled reference available while drafting On or Off', () => {
    mocks.document = { ...configDoc, document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: '${ISSUE_INTAKE_ENABLED}', every: '12m' } } } };
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    const enabled = within(screen.getByRole('region', { name: 'Factory loop defaults' })).getByLabelText('Enabled');
    fireEvent.change(enabled, { target: { value: 'off' } });
    expect(within(enabled).getByRole('option', { name: 'Keep configured value' })).toBeTruthy();
    fireEvent.change(enabled, { target: { value: 'reference' } });
    expect(enabled).toHaveValue('reference');
    expect(mocks.save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    cleanup();
    mocks.document = {
      ...configDoc,
      document: { ...configDoc.document, projects: { ...configDoc.document.projects, home: { loops: { issue_intake: { enabled: '${PROJECT_ENABLED}', every: '12m' } } } } },
    };
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    const projectEnabled = screen.getAllByLabelText('Enabled').find((control) => control.tagName === 'SELECT') as HTMLSelectElement;
    fireEvent.change(projectEnabled, { target: { value: 'on' } });
    expect(within(projectEnabled).getByRole('option', { name: 'Keep configured value' })).toBeTruthy();
    fireEvent.change(projectEnabled, { target: { value: 'reference' } });
    expect(projectEnabled).toHaveValue('reference');
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('offers latest-settings recovery after an explicit project Enabled save conflicts', async () => {
    const { ConfigApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ConfigApiError(409, 'changed', []));
    renderPage();
    saveProjectEnabled('onett', 'off');
    expect((await screen.findAllByText('Settings changed while you were editing.')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Load latest settings' })[0]);
    await waitFor(() => expect(mocks.documentRefetch).toHaveBeenCalled());
    expect((await screen.findAllByText(/Latest settings loaded/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for onett' })[0]).toBeEnabled();
  });

  it('keeps factory defaults locked after config refresh succeeds but runtime refresh fails', async () => {
    const { ConfigApiError } = await import('../api');
    mocks.save.mockRejectedValueOnce(new ConfigApiError(409, 'changed', []));
    mocks.documentRefetch.mockResolvedValue({ isError: false, data: { ...configDoc, version: 'v2' } });
    renderPage();
    saveProjectEnabled('onett', 'off');
    expect((await screen.findAllByText('Settings changed while you were editing.')).length).toBeGreaterThan(0);
    mocks.loopRefetchError = true;
    fireEvent.click(screen.getAllByRole('button', { name: 'Load latest settings' })[0]);
    expect((await screen.findAllByText(/Couldn’t refresh the loop status/)).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Edit factory defaults' })).toBeDisabled();
  });

  it('keeps project editing versioned while runtime rows are stale after a saved write', async () => {
    mocks.loopRefetchError = true;
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByText('Settings saved. Onett couldn’t reload the settings.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for onett' })[0]).toBeEnabled();
  });

  it('keeps project edits locked until both latest config and runtime rows load after conflict', async () => {
    const { ConfigApiError } = await import('../api');
    const latest = { ...configDoc, version: 'v2', document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: false, every: '5m' } } } };
    mocks.save.mockRejectedValueOnce(new ConfigApiError(409, 'changed', []));
    mocks.documentRefetch.mockImplementation(async () => { mocks.document = latest; return { isError: false, data: latest }; });
    renderPage();
    saveProjectEnabled('onett', 'off');
    expect((await screen.findAllByText('Settings changed while you were editing.')).length).toBeGreaterThan(0);

    mocks.loopRefetchError = true;
    fireEvent.click(screen.getAllByRole('button', { name: 'Load latest settings' })[0]);
    expect((await screen.findAllByText(/Couldn’t refresh the loop status/)).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Load latest settings' })[0]).toBeEnabled();
    expect(screen.getAllByRole('button', { name: 'Save' })[0]).toBeDisabled();

    mocks.loopRefetchError = false;
    mocks.refreshedRows = [row('onett', false), row('home', false, '12m')];
    fireEvent.click(screen.getAllByRole('button', { name: 'Load latest settings' })[0]);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Cancel' })[0]).toBeEnabled());
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for onett' })[0]).toBeEnabled();
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('keeps reload-hook failure visible when loop data refresh succeeds', async () => {
    const { ApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ApiError(500, 'the config was applied, but the daemon could not reload it: channel restart failed'));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByText(/Refreshing page data doesn’t retry that reload hook/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh settings' }));
    expect(await screen.findByText('Loop data refreshed. The daemon reload hook still failed.')).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent(/doesn’t retry that reload hook/);
  });

  it('keeps a factory draft on its opening version when refreshing displayed settings', async () => {
    const { ApiError } = await import('../api');
    mocks.save.mockRejectedValueOnce(new ApiError(500, 'the config was applied, but the daemon could not reload it: channel restart failed'));
    const latest = { ...configDoc, version: 'v3', document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: false, every: '15m' } } } };
    mocks.documentRefetch.mockResolvedValue({ isError: false, data: latest });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '11m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByText(/Refreshing page data doesn’t retry that reload hook/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh settings' }));
    await waitFor(() => expect(screen.getByText(/Loop data refreshed/)).toBeTruthy());
    mocks.save.mockResolvedValue({ version: 'v4' });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1][0].version).toBe('v1');
    expect(mocks.save.mock.calls[1][0].changes).toEqual([{ op: 'set', path: ['loops', 'issue_intake', 'every'], value: '10m' }]);
  });

  it('uses the refreshed document as the baseline when switching a clean factory draft', async () => {
    const { ApiError } = await import('../api');
    mocks.save.mockRejectedValueOnce(new ApiError(500, 'the config was applied, but the daemon could not reload it: channel restart failed'));
    const latest = { ...configDoc, version: 'v3', document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: true, every: '15m', label: 'onett' } } } };
    mocks.documentRefetch.mockImplementation(async () => {
      mocks.document = latest;
      mocks.refreshedRows = [row('onett', true, '15m'), row('home', false, '12m')];
      return { isError: false, data: latest };
    });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '11m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByText(/Refreshing page data doesn’t retry that reload hook/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh settings' }));
    await waitFor(() => expect(screen.getByText('Loop data refreshed. The daemon reload hook still failed.')).toBeTruthy());
    const factory = within(screen.getByRole('region', { name: 'Factory loop defaults' }));
    fireEvent.change(factory.getByLabelText('Loop'), { target: { value: 'self_update' } });
    fireEvent.change(factory.getByLabelText('Loop'), { target: { value: 'issue_intake' } });
    fireEvent.change(factory.getByLabelText('Run every'), { target: { value: '5m' } });
    fireEvent.click(factory.getByRole('button', { name: 'Save defaults' }));

    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1][0].version).toBe('v3');
    expect(mocks.save.mock.calls[1][0].changes).toEqual([{ op: 'set', path: ['loops', 'issue_intake', 'every'], value: '5m' }]);
  });

  it('keeps a project draft on its opening version when refreshing displayed settings', async () => {
    const { ApiError } = await import('../api');
    mocks.save.mockRejectedValueOnce(new ApiError(500, 'the config was applied, but the daemon could not reload it: channel restart failed'));
    const latest = { ...configDoc, version: 'v3', document: { ...configDoc.document, projects: { ...configDoc.document.projects, home: { loops: { issue_intake: { enabled: true, every: '15m' } } } } } };
    mocks.documentRefetch.mockResolvedValue({ isError: false, data: latest });
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '11m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    expect(await screen.findByText(/Refreshing page data doesn’t retry that reload hook/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh settings' }));
    await waitFor(() => expect(screen.getByText(/Loop data refreshed/)).toBeTruthy());
    mocks.save.mockResolvedValue({ version: 'v4' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1][0].version).toBe('v1');
    expect(mocks.save.mock.calls[1][0].changes).toEqual([{ op: 'set', path: ['projects', 'home', 'loops', 'issue_intake', 'every'], value: '10m' }]);
  });

  it('keeps the conflict and draft when loading latest settings fails with cached data', async () => {
    const { ConfigApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ConfigApiError(409, 'changed', []));
    mocks.documentRefetch.mockImplementation(async () => {
      mocks.documentError = new Error('offline');
      return { isError: true, data: configDoc };
    });
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '20m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    expect((await screen.findAllByText('Settings changed while you were editing.')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Load latest settings' })[0]);
    expect((await screen.findAllByText(/Couldn’t load latest settings/)).length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Run every')[0]).toHaveValue('20m');
    expect(screen.getAllByRole('button', { name: 'Load latest settings' }).length).toBeGreaterThan(0);
  });

  it('keeps the factory draft visible and disables stale save after a conflict refresh fails', async () => {
    const { ConfigApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ConfigApiError(409, 'changed', []));
    mocks.documentRefetch.mockImplementation(async () => {
      mocks.documentError = new Error('offline');
      return { isError: true, data: configDoc };
    });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Load latest settings' }))[0]);
    expect(await screen.findByText(/Couldn’t load latest settings/)).toBeTruthy();
    expect(screen.getByLabelText('Run every')).toHaveValue('10m');
    expect(screen.getByRole('button', { name: 'Save defaults' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Load latest settings' })).toBeTruthy();
  });

  it('keeps the factory draft after loading latest settings and requires reopening to edit that version', async () => {
    const { ConfigApiError } = await import('../api');
    mocks.save.mockRejectedValueOnce(new ConfigApiError(409, 'changed', []));
    let refreshes = 0;
    mocks.documentRefetch.mockImplementation(async () => {
      refreshes += 1;
      if (refreshes === 1) return { isError: true, data: configDoc };
      const latest = { ...configDoc, version: 'v3', document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: false, every: '7m' } } } };
      mocks.document = latest;
      mocks.refreshedRows = [row('onett', false, '7m'), row('home', false, '12m')];
      return { isError: false, data: latest };
    });
    const view = renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Load latest settings' }))[0]);
    expect(await screen.findByText(/Couldn’t load latest settings/)).toBeTruthy();
    expect(screen.getByLabelText('Run every')).toHaveValue('10m');
    expect(screen.getByRole('button', { name: 'Save defaults' })).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Load latest settings' })[0]);
    await waitFor(() => expect(screen.getByText(/Latest settings loaded/)).toBeTruthy());
    expect(within(screen.getByRole('region', { name: 'Factory loop defaults' })).getByLabelText('Enabled')).toHaveValue('on');
    expect(screen.getByLabelText('Run every')).toHaveValue('10m');
    expect(screen.getByRole('button', { name: 'Save defaults' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    view.rerender(<MemoryRouter><Loops /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    expect(within(screen.getByRole('region', { name: 'Factory loop defaults' })).getByLabelText('Enabled')).toHaveValue('off');
    expect(screen.getByLabelText('Run every')).toHaveValue('7m');
  });

  it('keeps a conflicted draft when latest settings load, and requires reopening before saving', async () => {
    const { ConfigApiError } = await import('../api');
    mocks.document = { ...configDoc, version: 'v2' };
    const latest = { ...configDoc, version: 'v3', document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: false, every: '15m' } } } };
    mocks.save.mockRejectedValueOnce(new ConfigApiError(409, 'changed', []));
    mocks.documentRefetch.mockImplementation(async () => { mocks.document = latest; mocks.refreshedRows = [row('onett', false, '15m'), row('home', false, '12m')]; return { isError: false, data: latest }; });
    const view = renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Load latest settings' }))[0]);
    await waitFor(() => expect(screen.getByText(/Latest settings loaded/)).toBeTruthy());
    expect(screen.getByLabelText('Run every')).toHaveValue('10m');
    expect(screen.getByRole('button', { name: 'Save defaults' })).toBeDisabled();
    expect(mocks.save).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    view.rerender(<MemoryRouter><Loops /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    const factory = within(screen.getByRole('region', { name: 'Factory loop defaults' }));
    expect(factory.getByLabelText('Enabled')).toHaveValue('off');
    expect(factory.getByLabelText('Run every')).toHaveValue('15m');
    fireEvent.change(factory.getByLabelText('Run every'), { target: { value: '12m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1][0].version).toBe('v3');
    expect(mocks.save.mock.calls[1][0].changes).toEqual([{ op: 'set', path: ['loops', 'issue_intake', 'every'], value: '12m' }]);
  });

  it('allows reopening a project editor after loading the latest version for a conflict', async () => {
    const { ConfigApiError } = await import('../api');
    const latest = {
      ...configDoc,
      version: 'v3',
      document: {
        ...configDoc.document,
        projects: { ...configDoc.document.projects, home: { loops: { issue_intake: { enabled: false, every: '15m' } } } },
      },
    };
    mocks.save.mockRejectedValueOnce(new ConfigApiError(409, 'changed', []));
    mocks.documentRefetch.mockImplementation(async () => {
      mocks.document = latest;
      mocks.refreshedRows = [row('onett', true, '5m'), row('home', false, '15m')];
      return { isError: false, data: latest };
    });
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '20m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    expect((await screen.findAllByText('Settings changed while you were editing.')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Load latest settings' })[0]);
    expect((await screen.findAllByText(/Latest settings loaded/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    const edit = screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0];
    await waitFor(() => expect(edit).toBeEnabled());
    fireEvent.click(edit);
    expect(screen.getAllByLabelText('Run every')[0]).toHaveValue('15m');
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '12m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1][0].version).toBe('v3');
    expect(mocks.save.mock.calls[1][0].changes).toEqual([{ op: 'set', path: ['projects', 'home', 'loops', 'issue_intake', 'every'], value: '12m' }]);
  });

  it('refreshes runtime rows with config before unlocking a conflicted project editor', async () => {
    const { ConfigApiError } = await import('../api');
    const latest = {
      ...configDoc,
      version: 'v2',
      document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: false, every: '5m' } } },
    };
    mocks.save.mockRejectedValueOnce(new ConfigApiError(409, 'changed', []));
    mocks.documentRefetch.mockImplementation(async () => { mocks.document = latest; return { isError: false, data: latest }; });
    mocks.refreshedRows = [row('onett', false), row('home', false, '12m')];
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '20m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    expect((await screen.findAllByText('Settings changed while you were editing.')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Load latest settings' })[0]);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Cancel' })[0]).toBeEnabled());
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);

    expect(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for onett' })[0]).toBeEnabled();
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('keeps edits versioned when runtime rows differ from the refreshed config', async () => {
    const { ConfigApiError } = await import('../api');
    const latest = {
      ...configDoc,
      version: 'v2',
      document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: false, every: '5m' } } },
    };
    mocks.save.mockRejectedValueOnce(new ConfigApiError(409, 'changed', []));
    mocks.documentRefetch.mockImplementation(async () => { mocks.document = latest; return { isError: false, data: latest }; });
    mocks.refreshedRows = [row('onett', true), row('home', false, '12m')];
    renderPage();
    saveProjectEnabled('onett', 'off');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Load latest settings' }))[0]);
    expect((await screen.findAllByText(/Latest settings loaded/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for onett' })[0]).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Edit factory defaults' })).toBeEnabled();
    expect(mocks.save).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for onett' })[0]);
    expect(screen.getAllByLabelText('Enabled')[0]).toHaveValue('default');
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('keeps a daemon reload-hook failure visible after refreshing runtime and config reads', async () => {
    const { ApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ApiError(500, 'the config was applied, but the daemon could not reload it: channel rebuild failed'));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t reload the settings/);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh settings' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Loop data refreshed. The daemon reload hook still failed.'));
    expect(screen.getByRole('alert')).toHaveTextContent('Refreshing page data doesn’t retry that reload hook');
    expect(screen.getByRole('alert')).toHaveTextContent('channel rebuild failed');
  });

  it('keeps the factory save confirmation after a successful settings refresh', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved factory defaults for Issue Intake.'));
  });

  it('prevents replacing a project draft while its conflict refresh is pending', async () => {
    const { ConfigApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ConfigApiError(409, 'changed', []));
    let finishRefresh!: (value: unknown) => void;
    mocks.documentRefetch.mockImplementation(() => new Promise((resolve) => { finishRefresh = resolve; }));
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '20m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Load latest settings' }))[0]);
    expect(screen.getAllByRole('button', { name: 'Cancel' })[0]).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit factory defaults' })).toBeDisabled();
    finishRefresh({ isError: false, data: { ...configDoc, version: 'v2' } });
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Cancel' })[0]).toBeEnabled());
  });

  it('does not let a pending factory save close or replace its editor', () => {
    const view = renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    mocks.savePending = true;
    view.rerender(<MemoryRouter><Loops /></MemoryRouter>);
    const factory = within(screen.getByRole('region', { name: 'Factory loop defaults' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(factory.getByLabelText('Loop')).toBeDisabled();
    expect(factory.getByLabelText('Run every')).toBeDisabled();
    expect(factory.getByLabelText('Enabled')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit factory defaults' })).toBeDisabled();
    expect(screen.getByRole('region', { name: 'Factory loop defaults' })).toBeTruthy();
  });

  it('prevents another project row from replacing the active draft while a save is pending', async () => {
    let finishSave!: (value: unknown) => void;
    mocks.save.mockImplementation(() => new Promise((resolve) => { finishSave = resolve; }));
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '20m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    expect(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for onett' })[0]).toBeDisabled();
    finishSave({ version: 'v2' });
    await waitFor(() => expect(screen.queryByLabelText('Run every')).toBeNull());
  });

  it('shows a project Self-update rollback error instead of masking it with the command hint', async () => {
    mocks.loopRows = [{ ...row('onett', false), name: 'self_update' }];
    const { ApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ApiError(500, 'the config was saved, but the daemon could not reload it: store unavailable'));
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit Self Update for onett' })[0]);
    fireEvent.change(screen.getAllByLabelText('Enabled')[0], { target: { value: 'on' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(screen.getAllByRole('alert').some((alert) => alert.textContent?.includes('Save failed; Onett restored the previous settings.'))).toBe(true));
    expect(screen.getAllByRole('alert').some((alert) => within(alert).queryByRole('link', { name: 'Self-update settings' }) !== null)).toBe(false);
    expect(screen.getAllByLabelText('Enabled').some((control) => (control as HTMLSelectElement).value === 'on')).toBe(true);
  });

  it('replaces a previous Self-update command hint with a later save failure', async () => {
    mocks.loopRows = [{ ...row('onett', false), name: 'self_update' }];
    const { ApiError, ConfigApiError } = await import('../api');
    mocks.save.mockRejectedValueOnce(new ConfigApiError(422, 'invalid', [{ path: 'loops.self_update.command', message: 'required' }]))
      .mockRejectedValueOnce(new ApiError(500, 'the config was saved, but the daemon could not reload it: store unavailable'));
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit Self Update for onett' })[0]);
    fireEvent.change(screen.getAllByLabelText('Enabled')[0], { target: { value: 'on' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    expect((await screen.findAllByRole('link', { name: 'Self-update settings' })).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(screen.getAllByRole('alert').some((alert) => alert.textContent?.includes('Save failed; Onett restored the previous settings.'))).toBe(true));
    expect(screen.getAllByRole('alert').some((alert) => within(alert).queryByRole('link', { name: 'Self-update settings' }) !== null)).toBe(false);
  });

  it('keeps a rejected factory draft and explains that reload failure rolled settings back', async () => {
    const { ApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ApiError(500, 'the config was saved, but the daemon could not reload it: listen failed'));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Save failed; Onett restored the previous settings.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('the config was saved');
    expect(screen.getByLabelText('Run every')).toHaveValue('10m');
    expect(screen.queryByText(/^Settings saved\./)).toBeNull();
    expect((mocks.document as typeof configDoc).document.loops.issue_intake.every).toBe('5m');
    expect((mocks.document as typeof configDoc).document.loops.issue_intake.enabled).toBe(true);
  });

  it('does not claim restored settings when the API reports rollback failure', async () => {
    const { ApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ApiError(500, 'the config was saved, but the daemon could not reload it: listen failed (also failed to restore config: disk full)'));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The attempted settings may remain on disk and take effect after restart.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('the config was saved');
    expect(screen.getByLabelText('Run every')).toHaveValue('10m');
  });

  it('explains that settings may remain on disk when restoring the previous config fails', async () => {
    const { ApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ApiError(500, 'the config was saved, but the daemon could not reload it: listen failed (also failed to restore config: disk full)'));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The attempted settings may remain on disk and take effect after restart.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Onett restored the previous settings.');
    expect(screen.getByLabelText('Run every')).toHaveValue('10m');
  });

  it('does not replay an applied draft after refresh finds newer settings', async () => {
    mocks.save.mockResolvedValue({ version: 'v2' });
    const newer = { ...configDoc, version: 'v3', document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: true, every: '15m' } } } };
    let refresh = 0;
    mocks.documentRefetch.mockImplementation(async () => {
      refresh += 1;
      if (refresh === 1) return { isError: true, data: configDoc };
      mocks.document = newer;
      return { isError: false, data: newer };
    });
    mocks.refreshedRows = [row('onett', true, '15m'), row('home', false, '12m')];
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Settings saved. Onett couldn’t reload the settings.');
    expect(screen.queryByRole('region', { name: 'Factory loop defaults' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh settings' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Loop data refreshed.'));
    expect(screen.getAllByText('every 15m').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Edit factory defaults' })).toBeEnabled();
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('points project Self-update command refusals to project settings', async () => {
    mocks.loopRows = [{ ...row('onett', false), name: 'self_update' }];
    const { ConfigApiError } = await import('../api');
    mocks.save.mockRejectedValue(new ConfigApiError(422, 'invalid', [{ path: 'projects.onett.loops.self_update.command', message: 'required' }]));
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit Self Update for onett' })[0]);
    fireEvent.change(screen.getAllByLabelText('Enabled')[0], { target: { value: 'on' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    const links = await screen.findAllByRole('link', { name: 'Project settings' });
    expect(links.every((link) => link.getAttribute('href') === '/config?section=projects')).toBe(true);
    expect(screen.getAllByRole('alert').some((alert) => alert.textContent?.includes('for this project'))).toBe(true);
    expect(screen.getAllByLabelText('Enabled').some((control) => (control as HTMLSelectElement).value === 'on')).toBe(true);
  });

  it('clears only the factory interval when the enabled override is Off', async () => {
    mocks.document = { ...configDoc, document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: false, every: '10m', label: 'preserve-me' } } } };
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use built-in interval' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].changes).toEqual([
      { op: 'delete', path: ['loops', 'issue_intake', 'every'] },
    ]);
  });

  it('offers a dedicated schedule action for ordinary project loops', () => {
    renderPage();
    expect(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for onett' }).length).toBeGreaterThan(0);
  });

  it('closes a project editor when its runtime row disappears and leaves other editing available', async () => {
    const view = renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '20m' } });
    mocks.loopRows = [row('onett')];
    view.rerender(<MemoryRouter><Loops /></MemoryRouter>);
    expect(await screen.findByRole('status')).toHaveTextContent(/disappeared from the runtime list.*any unsaved edits were discarded/i);
    expect(screen.queryByLabelText('Run every')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    expect(screen.getByRole('region', { name: 'Factory loop defaults' })).toBeTruthy();
  });

  it('keeps slash-containing project names intact when editing and saving', async () => {
    mocks.document = {
      ...configDoc,
      document: {
        ...configDoc.document,
        projects: { ...configDoc.document.projects, 'team/service': { loops: {} } },
      },
    };
    mocks.loopRows = [...mocks.loopRows, row('team/service')];
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for team/service' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every').at(-1)!, { target: { value: '20m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' }).at(-1)!);
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].changes).toEqual([
      { op: 'set', path: ['projects', 'team/service', 'loops', 'issue_intake', 'every'], value: '20m' },
    ]);
  });

  it('preserves interval inheritance when only changing an enabled switch', async () => {
    renderPage();
    saveProjectEnabled('onett', 'off');
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].changes).toEqual([
      { op: 'set', path: ['projects', 'onett', 'loops', 'issue_intake', 'enabled'], value: false },
    ]);
  });

  it('keeps an existing project interval override when changing only Enabled', async () => {
    renderPage();
    saveProjectEnabled('home', 'on');
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].changes).toEqual([
      { op: 'set', path: ['projects', 'home', 'loops', 'issue_intake', 'enabled'], value: true },
    ]);
  });

  it('retains the last runtime rows after a refresh failure following a saved write', async () => {
    mocks.loopRefetchError = true;
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByText('Settings saved. Onett couldn’t reload the settings.')).toBeTruthy();
    expect(screen.getAllByText('onett').length).toBeGreaterThan(0);
    expect(screen.getAllByText('home').length).toBeGreaterThan(0);
  });

  it('keeps a confirmed save outcome when a later read retry also fails', async () => {
    mocks.loopRefetchError = true;
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByText('Settings saved. Onett couldn’t reload the settings.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh settings' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh settings' })).toBeEnabled());
    expect(screen.getByRole('status')).toHaveTextContent('Settings saved. Onett couldn’t reload the settings.');
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('stages project reset so Cancel preserves saved overrides', async () => {
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset project override' })[0]);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.getAllByLabelText('Run every')[0]).toHaveValue('5m');
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.getAllByText(/Enabled override · interval override/).length).toBeGreaterThan(0);
  });

  it('clears only the project enabled and interval overrides after staged reset is saved', async () => {
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset project override' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].changes).toEqual([
      { op: 'delete', path: ['projects', 'home', 'loops', 'issue_intake', 'enabled'] },
      { op: 'delete', path: ['projects', 'home', 'loops', 'issue_intake', 'every'] },
    ]);
  });

  it('does not open factory editing until the config document has loaded', () => {
    mocks.document = null;
    mocks.documentLoading = true;
    renderPage();
    expect(screen.getByRole('button', { name: 'Edit factory defaults' })).toBeDisabled();
    expect(screen.queryByRole('region', { name: 'Factory loop defaults' })).toBeNull();
  });

  it('confirms an Off project edit as Off even when changing its interval', async () => {
    mocks.refreshedRows = [row('onett', false, '8m'), row('home', false, '12m')];
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for onett' })[0]);
    const enabledControl = screen.getAllByRole('combobox', { name: 'Enabled' })[0] as HTMLSelectElement;
    fireEvent.change(enabledControl, { target: { value: 'off' } });
    expect(enabledControl).toHaveValue('off');
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '8m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    expect(await screen.findByRole('status')).toHaveTextContent('Is off; interval is 8m.');
    expect(screen.getByRole('status')).toHaveTextContent('interval is 8m.');
  });

  it('uses readable loop names and explains conditional project defaults in the editor', () => {
    mocks.loopRows = [
      { ...row('onett'), name: 'deploy_watch' },
      { ...row('onett', false), name: 'retro' },
      { ...row('onett', false), name: 'self_update' },
    ];
    const { container } = renderPage();
    expect(container.querySelector('.loop-id')).toBeNull();
    expect(screen.queryByText('deploy_watch')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit Retro for onett' })[0]);
    expect(screen.getAllByText(/enabled by default only for the self project/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit Self Update for onett' })[0]);
    expect(screen.getAllByText(/needs an update command/).length).toBeGreaterThan(0);
  });

  it('hides editing controls from viewers', () => {
    mocks.owner = false;
    renderPage();
    expect(screen.queryByRole('button', { name: 'Edit factory defaults' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^every/ })).toBeNull();
  });

  it('keeps Self-update Off until a command exists and links refused On saves to its settings', async () => {
    mocks.loopRows = [row('onett', false), { ...row('onett', false), name: 'self_update' }];
    mocks.save.mockRejectedValue(new Error('loops.self_update.command is required'));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Loop'), { target: { value: 'self_update' } });
    expect(screen.getByText(/needs an update command/)).toBeTruthy();
    fireEvent.change(screen.getAllByLabelText('Enabled').find((element) => element.tagName === 'SELECT')!, { target: { value: 'on' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByRole('link', { name: 'Self-update settings' })).toHaveAttribute('href', '/config?section=self-update');
    expect(within(screen.getByRole('region', { name: 'Factory loop defaults' })).getByLabelText('Enabled')).toHaveValue('on');
  });

  it('blocks factory Self-update On with no factory command, including whitespace-only commands', async () => {
    mocks.loopRows = [];
    mocks.document = { ...configDoc, document: { ...configDoc.document, loops: { ...configDoc.document.loops, self_update: { command: '   ' } } } };
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Loop'), { target: { value: 'self_update' } });
    fireEvent.change(screen.getByLabelText('Enabled'), { target: { value: 'on' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByText(/Configure a factory update command before turning Self-update on/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Self-update settings' })).toHaveAttribute('href', '/config?section=self-update');
    expect(screen.getByLabelText('Enabled')).toHaveValue('on');
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('clears only a project interval override when Use factory interval is chosen', async () => {
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Use factory interval' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].changes).toEqual([
      { op: 'delete', path: ['projects', 'home', 'loops', 'issue_intake', 'every'] },
    ]);
  });

  it('recognizes a numeric zero project interval override and stages clearing only that field', async () => {
    mocks.document = {
      ...configDoc,
      document: {
        ...configDoc.document,
        projects: { ...configDoc.document.projects, home: { loops: { issue_intake: { enabled: false, every: 0 } } } },
      },
    };
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    expect(screen.getAllByRole('button', { name: 'Use factory interval' })[0]).toBeEnabled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Use factory interval' })[0]);
    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.getAllByRole('combobox', { name: 'Enabled' })[0]).toHaveValue('off');
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Use factory interval' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save.mock.calls[0][0].changes).toEqual([
      { op: 'delete', path: ['projects', 'home', 'loops', 'issue_intake', 'every'] },
    ]);
  });

  it('keeps a numeric zero project interval override clearable after conflict recovery', async () => {
    const { ConfigApiError } = await import('../api');
    const latest = {
      ...configDoc,
      version: 'v2',
      document: {
        ...configDoc.document,
        projects: { ...configDoc.document.projects, home: { loops: { issue_intake: { enabled: false, every: 0 } } } },
      },
    };
    mocks.document = latest;
    mocks.documentRefetch.mockResolvedValue({ isError: false, data: latest });
    mocks.save.mockRejectedValueOnce(new ConfigApiError(409, 'changed', []));
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '10m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Load latest settings' }))[0]);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Use factory interval' })[0]).toBeEnabled());
    expect(screen.getAllByRole('combobox', { name: 'Enabled' })[0]).toHaveValue('off');

    fireEvent.click(screen.getAllByRole('button', { name: 'Use factory interval' })[0]);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button', { name: 'Save' })[0]).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('restores keyboard focus to Edit factory defaults after Cancel', () => {
    renderPage();
    const opener = screen.getByRole('button', { name: 'Edit factory defaults' });
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Edit factory defaults' })).toHaveFocus();
  });

  it('keeps an editor on its opening document while preventing a second editor from opening', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    mocks.document = { ...configDoc, version: 'v2' };
    expect(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]).toBeDisabled();
  });

  it('asks before replacing a dirty factory draft with another loop', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.change(screen.getByLabelText('Loop'), { target: { value: 'self_update' } });
    expect(confirm).not.toHaveBeenCalled();
    expect(await screen.findByRole('group', { name: 'Unsaved loop changes' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Loop')).toHaveValue('issue_intake');
    expect(screen.getByLabelText('Run every')).toHaveValue('10m');
    fireEvent.change(screen.getByLabelText('Loop'), { target: { value: 'self_update' } });
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.getByLabelText('Loop')).toHaveValue('self_update');
    expect(screen.getByLabelText('Run every')).toHaveValue('5m');
    confirm.mockRestore();
  });

  it('clears a pending loop choice when the factory editor is canceled', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.change(screen.getByLabelText('Loop'), { target: { value: 'self_update' } });
    expect(await screen.findByRole('group', { name: 'Unsaved loop changes' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    expect(screen.queryByRole('group', { name: 'Unsaved loop changes' })).toBeNull();
    expect(screen.getByLabelText('Loop')).toHaveValue('issue_intake');
    expect(screen.getByLabelText('Run every')).toHaveValue('5m');
  });

  it('clears a pending loop choice when closing factory defaults from the header', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.change(screen.getByLabelText('Loop'), { target: { value: 'self_update' } });
    expect(await screen.findByRole('group', { name: 'Unsaved loop changes' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    expect(screen.queryByRole('group', { name: 'Unsaved loop changes' })).toBeNull();
    expect(screen.getByLabelText('Loop')).toHaveValue('issue_intake');
    expect(screen.getByLabelText('Run every')).toHaveValue('5m');
  });

  it('does not lock controls when equivalent durations use different Go spellings', async () => {
    const { ConfigApiError } = await import('../api');
    mocks.save.mockRejectedValueOnce(new ConfigApiError(409, 'changed', []));
    mocks.refreshedRows = [row('onett', true, '5m0s'), row('home', false, '12m')];
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Load latest settings' }))[0]);
    expect((await screen.findAllByText(/Latest settings loaded/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]).toBeEnabled();
  });

  it('does not compare factory Self-update On with projects where it cannot run', async () => {
    const { ConfigApiError } = await import('../api');
    const latest = {
      ...configDoc,
      document: { ...configDoc.document, loops: { ...configDoc.document.loops, self_update: { enabled: true, command: './update', every: '5m' } } },
    };
    mocks.document = latest;
    mocks.loopRows = [row('onett'), row('home', false, '12m'), { ...row('onett'), name: 'self_update' }, { ...row('home', false), name: 'self_update' }];
    mocks.refreshedRows = mocks.loopRows;
    mocks.save.mockRejectedValueOnce(new ConfigApiError(409, 'changed', []));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Load latest settings' }))[0]);
    expect((await screen.findAllByText(/Latest settings loaded/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]).toBeEnabled();
  });

  it('does not create a project Enabled override from a stale runtime switch', async () => {
    mocks.document = {
      ...configDoc,
      document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: false, every: '5m' } }, projects: { onett: { loops: {} }, home: { loops: {} } } },
    };
    mocks.refreshedRows = [row('onett', false), row('home', false)];
    mocks.documentRefetch.mockImplementation(async () => {
      mocks.document = { ...configDoc, version: 'v2', document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { every: '5m' } }, projects: { onett: { loops: {} }, home: { loops: {} } } } };
      return { isError: false, data: mocks.document };
    });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(within(screen.getByRole('region', { name: 'Factory loop defaults' })).getByLabelText('Enabled'), { target: { value: 'default' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    expect(screen.getAllByLabelText('Enabled')[0]).toHaveValue('default');
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect((mocks.document as typeof configDoc).document.projects.home.loops.issue_intake).toBeUndefined();
  });

  it('does not write from project status when the runtime and config snapshots disagree', () => {
    mocks.document = { ...configDoc, document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: false, every: '5m' } } } };
    mocks.loopRows = [row('onett', true), row('home', false, '12m')];
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for onett' })[0]);
    expect(screen.getAllByLabelText('Enabled')[0]).toHaveValue('default');
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('does not report a failed read as saved after a rejected config write', async () => {
    const { ConfigApiError } = await import('../api');
    mocks.save.mockRejectedValueOnce(new ConfigApiError(409, 'changed', []));
    mocks.loopRefetchError = true;
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit schedule Issue Intake for home' })[0]);
    fireEvent.change(screen.getAllByLabelText('Run every')[0], { target: { value: '20m' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Load latest settings' }))[0]);
    expect((await screen.findAllByText(/Couldn’t refresh the loop status/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Refresh settings' })[0]);
    expect(await screen.findByText(/Loop data could not be refreshed/)).toBeTruthy();
    expect(screen.queryByText(/Settings saved/)).toBeNull();
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('submits an editor using the version it opened with after a document refetch', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Edit factory defaults' }));
    fireEvent.change(screen.getByLabelText('Run every'), { target: { value: '10m' } });
    mocks.document = { ...configDoc, version: 'v2', document: { ...configDoc.document, loops: { ...configDoc.document.loops, issue_intake: { enabled: false, every: '5m' } } } };
    fireEvent.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].version).toBe('v1');
    expect(mocks.save.mock.calls[0][0].changes).toEqual([{ op: 'set', path: ['loops', 'issue_intake', 'every'], value: '10m' }]);
  });

  it('keeps the refused Self-update project choice in its row with its recovery link', async () => {
    mocks.loopRows = [{ ...row('onett', false), name: 'self_update' }];
    mocks.save.mockRejectedValue(new Error('loops.self_update.command is required'));
    renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit Self Update for onett' })[0]);
    fireEvent.change(screen.getAllByLabelText('Enabled')[0], { target: { value: 'on' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(screen.getAllByRole('alert').some((alert) => within(alert).queryByRole('link', { name: 'Self-update settings' }) !== null)).toBe(true));
    expect(screen.getAllByLabelText('Enabled').some((control) => (control as HTMLSelectElement).value === 'on')).toBe(true);
  });

  it('keeps the Triggers schedule read-only and links to its rules', () => {
    mocks.loopRows = [{ ...row('onett', true, '1m'), name: 'triggers' }];
    renderPage();
    expect(screen.getAllByRole('link', { name: 'Manage triggers' })[0]).toHaveAttribute('href', '/triggers');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});
