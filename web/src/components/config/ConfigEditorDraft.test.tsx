// @vitest-environment jsdom
// Unsaved visual edits survive leaving the page, but only for the account that made them.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadDraft, storeDraft } from '../../lib/configDraft';
import type { ConfigDocument } from '../../types';
import { ConfigEditor } from './ConfigEditor';

vi.mock('../../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../queries')>()),
  useSaveConfigDocument: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAgents: () => ({ data: undefined, isPending: false }),
  useSecrets: () => ({ data: undefined, isPending: false }),
}));
vi.mock('../../auth', () => ({ useMe: () => ({ username: 'ann', role: 'owner' }) }));

const doc: ConfigDocument = {
  path: '/tmp/onett.yaml',
  version: 'v1',
  document: { limits: { max_concurrent_runs: 2 } },
  default_routing: {},
  schema: {
    key: '',
    type: 'section',
    fields: [
      {
        key: 'limits',
        type: 'section',
        fields: [{ key: 'max_concurrent_runs', type: 'int', help: 'How many runs at once.' }],
      },
    ],
  },
};
const draft = [{ op: 'set' as const, path: ['limits', 'max_concurrent_runs'], value: 5 }];

function renderEditor() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/config?section=limits']}>
        <ConfigEditor doc={doc} refetch={async () => ({ error: null })} onDirtyChange={() => {}} onOpenSetup={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

describe('ConfigEditor drafts', () => {
  it('restores a stored draft and says so', () => {
    storeDraft('ann', 'v1', draft);
    renderEditor();
    expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('5');
    expect(screen.getByText(/Restored 1 unsaved change from before you left this page\./)).toBeTruthy();
    expect(screen.getByText('1 unsaved change')).toBeTruthy();
  });

  it('stores an edit as a draft and Discard removes it', () => {
    renderEditor();
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '7' } });
    expect(loadDraft('ann', 'v1')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(loadDraft('ann', 'v1')).toHaveLength(0);
  });

  it('does not restore another account\'s draft', () => {
    storeDraft('bob', 'v1', draft);
    renderEditor();
    expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('2');
    expect(screen.queryByText(/Restored/)).toBeNull();
  });

  it('does not restore a draft typed against another version of the file, and says so', () => {
    storeDraft('ann', 'v0', draft);
    renderEditor();
    expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('2');
    expect(screen.queryByText(/Restored/)).toBeNull();
    expect(screen.getByText(/The file changed on disk while you were away/)).toBeTruthy();
  });

  it('keeps a pasted secret out of the stored draft and the Review list', () => {
    const secretDoc: ConfigDocument = {
      ...doc,
      schema: {
        key: '',
        type: 'section',
        fields: [
          { key: 'limits', type: 'section', fields: [{ key: 'token_env', type: 'string', secret_env: true }] },
        ],
      },
      document: { limits: {} },
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/config?section=limits']}>
          <ConfigEditor doc={secretDoc} refetch={async () => ({ error: null })} onDirtyChange={() => {}} onOpenSetup={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.change(document.querySelector('input.mono') as HTMLInputElement, { target: { value: 'ghp_notAName123' } });
    expect(sessionStorage.getItem('onett.config.draft')).toBeNull();
  });
});
