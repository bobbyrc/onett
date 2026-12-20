// @vitest-environment jsdom
// The "Find a setting" box: what it matches, what it says, and that a value is never searched.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigDocument } from '../../types';
import { ConfigEditor } from './ConfigEditor';

vi.mock('../../queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../queries')>()),
  useSaveConfigDocument: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAgents: () => ({ data: undefined, isPending: false }),
  useSecrets: () => ({ data: undefined, isPending: false }),
}));
vi.mock('../../auth', () => ({ useMe: () => ({ username: 'ann', role: 'owner' }) }));

function makeDoc(addr = ':7777'): ConfigDocument {
  return {
    path: '/tmp/onett.yaml',
    version: 'v1',
    document: { limits: { max_concurrent_runs: 2, stall_timeout: '10m' }, server: { addr } },
    default_routing: {},
    schema: {
      key: '',
      type: 'section',
      fields: [
        {
          key: 'limits',
          type: 'section',
          fields: [
            { key: 'max_concurrent_runs', type: 'int', help: 'How many runs at once.' },
            { key: 'stall_timeout', type: 'string' },
          ],
        },
        { key: 'server', type: 'section', fields: [{ key: 'addr', type: 'string', help: 'Where the API listens.' }] },
      ],
    },
  };
}

function renderEditor(url = '/config?section=limits', doc = makeDoc()) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <ConfigEditor doc={doc} refetch={async () => ({ error: null })} onDirtyChange={() => {}} onOpenSetup={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const box = () => screen.getByLabelText('Find a setting') as HTMLInputElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const row = (path: string) => document.querySelector(`[data-path="${path}"]`) as HTMLElement;

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

describe('Find a setting', () => {
  it('has a visible label, counts matches and offers the group that has them', () => {
    renderEditor();
    expect(box()).toBeTruthy();
    type('listens');
    expect(screen.getByText('1 match in 1 group')).toBeTruthy();
    expect(screen.getByText(/Nothing in Limits & budget matches/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Server (1)' }));
    expect(within(row('server.addr')).getByText('Match')).toBeTruthy();
  });

  it('says when nothing matches and Clear search empties the box', () => {
    renderEditor();
    type('zzz');
    expect(screen.getByText(/No setting matches/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(box().value).toBe('');
  });

  it('never searches a value', () => {
    renderEditor('/config?section=limits', makeDoc('127.0.0.1:7777'));
    type('7777');
    expect(screen.getByText(/No setting matches/)).toBeTruthy();
  });

  it('marks matches from ?find= on load', () => {
    renderEditor('/config?section=limits&find=stall');
    expect(within(row('limits.stall_timeout')).getByText('Match')).toBeTruthy();
    expect(within(row('limits.max_concurrent_runs')).queryByText('Match')).toBeNull();
  });

  it('clears on Escape', () => {
    renderEditor('/config?section=limits&find=stall');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(box().value).toBe('');
  });
});
