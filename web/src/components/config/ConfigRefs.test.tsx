// @vitest-environment jsdom
// The Config editor's dropdowns for settings that name another entry, and an agent's
// harness-worded settings. Rendered for real with react-dom and jsdom, on the real schema.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import schemaJson from '../../lib/configSchema.fixture.json';
import type { HarnessChoices, SchemaNode } from '../../types';
import { NodeEditor, type EditContext } from './ConfigSection';

vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api')>()),
  listAgents: () => Promise.resolve([{ name: 'chief', disabled: false, harness: 'claude' }]),
  listSecrets: () => Promise.resolve({ secrets: [] }),
}));

const schema = schemaJson as unknown as SchemaNode;
const top = (key: string) => schema.fields?.find((f) => f.key === key) as SchemaNode;

const choices: Record<string, HarnessChoices> = {
  'claude-code': {
    models: [{ value: 'opus', label: 'Opus' }],
    efforts: [{ value: 'high', label: 'High' }],
    permission_modes: [{ value: 'plan', label: 'Plan' }],
  },
  codex: {
    models: [{ value: 'gpt-6.2-sol', label: 'GPT 6.2 Sol' }],
    efforts: [{ value: 'xhigh', label: 'Extra high' }],
    permission_modes: [{ value: 'workspace-write', label: 'Workspace write' }],
  },
};

let root: Root | undefined;
let host: HTMLElement;
let latest: Record<string, unknown>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host?.remove();
});

function Page({ initial, section }: { initial: Record<string, unknown>; section: string }) {
  const [draft, setDraft] = useState<Record<string, unknown>>(initial);
  latest = draft;
  const edit = (path: string[], fn: (at: Record<string, unknown>, key: string) => void) =>
    setDraft((d) => {
      const next = structuredClone(d);
      let at = next;
      for (const key of path.slice(0, -1)) at = (at[key] ??= {}) as Record<string, unknown>;
      fn(at, path[path.length - 1]);
      return next;
    });
  const ctx: EditContext = {
    draft,
    problems: new Map(),
    harnessChoices: choices,
    setValue: (path, value) => edit(path, (at, key) => void (at[key] = value)),
    clearValue: (path) => edit(path, (at, key) => void delete at[key]),
  };
  return <NodeEditor node={top(section)} path={[section]} ctx={ctx} nested={false} />;
}

async function render(section: string, initial: Record<string, unknown>) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root?.render(
      <QueryClientProvider client={client}>
        <Page initial={initial} section={section} />
      </QueryClientProvider>,
    );
  });
  // Let the agents query settle.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const select = (id: string) => host.querySelector(`[id="${id}"]`) as HTMLSelectElement | HTMLInputElement;
const optionTexts = (el: Element) => [...el.querySelectorAll('option')].map((o) => o.textContent);
function pick(el: HTMLSelectElement | HTMLInputElement, value: string) {
  act(() => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const agentsOf = () => latest.agents as Record<string, Record<string, unknown>>;

describe('reference dropdowns', () => {
  const doc = {
    harnesses: { claude: { type: 'claude-code' }, codex: { type: 'codex' }, unsaved: { type: 'exec' } },
    agents: { engineer: { harness: 'claude', model: 'opus', effort: 'high', permission_mode: 'plan' } },
  };

  it('lists harnesses from the draft, including ones not yet saved', async () => {
    await render('agents', doc);
    const options = [...host.querySelectorAll('select')].find((s) => optionTexts(s).includes('unsaved')) as HTMLSelectElement;
    expect(optionTexts(options)).toEqual(['(not set)', 'claude', 'codex', 'unsaved']);
    expect(options.value).toBe('claude');
  });

  it('keeps an undefined harness selected and says it is not defined', async () => {
    await render('agents', { ...doc, agents: { engineer: { harness: 'gone' } } });
    const options = [...host.querySelectorAll('select')].find((s) => optionTexts(s).includes('gone')) as HTMLSelectElement;
    expect(options.value).toBe('gone');
    expect(host.querySelector('[data-testid="ref-undefined"]')?.textContent).toContain('gone is not defined');
  });

  it('lists agents for a route, built-in ones too, and marks a removed agent', async () => {
    await render('routing', {
      agents: { engineer: { harness: 'claude' }, retired: { harness: 'claude', disabled: true } },
      routing: { bugfix: 'engineer' },
    });
    const route = select('routing.bugfix') as HTMLSelectElement;
    expect(optionTexts(route)).toEqual(['(not set)', 'chief', 'engineer', 'retired (removed)']);
    expect(route.value).toBe('engineer');
    pick(route, 'chief');
    expect((latest.routing as Record<string, string>).bugfix).toBe('chief');
  });
});

describe('an agent on a harness', () => {
  const doc = {
    harnesses: { claude: { type: 'claude-code' }, codex: { type: 'codex' }, codex2: { type: 'codex' } },
    agents: { engineer: { harness: 'codex', model: 'gpt-6.2-sol', effort: 'xhigh', permission_mode: 'workspace-write' } },
  };
  const findSelect = (text: string) => [...host.querySelectorAll('select')].find((s) => optionTexts(s).includes(text)) as HTMLSelectElement;

  it("offers the harness type's models, efforts and permission modes", async () => {
    await render('agents', doc);
    expect([...(host.querySelector('datalist') as Element).querySelectorAll('option')].map((o) => o.value)).toEqual(['gpt-6.2-sol']);
    expect(optionTexts(findSelect('Extra high'))).toEqual(['Harness default', 'Extra high']);
    expect(optionTexts(findSelect('Workspace write'))).toEqual(['Harness default', 'Workspace write']);
    expect(host.textContent).toContain("Pick one of the harness's models or type another.");
  });

  it('clears model, effort and permission mode when the harness type changes', async () => {
    await render('agents', doc);
    pick(findSelect('codex2'), 'claude');
    expect(agentsOf().engineer).toEqual({ harness: 'claude' });
  });

  it('keeps them when the new harness has the same type', async () => {
    await render('agents', doc);
    pick(findSelect('codex2'), 'codex2');
    expect(agentsOf().engineer).toEqual({ ...doc.agents.engineer, harness: 'codex2' });
  });
});

describe('harness type', () => {
  it('shows each type with its name', async () => {
    await render('harnesses', { harnesses: { h: { type: 'codex' } } });
    const dropdown = [...host.querySelectorAll('select')].find((s) => optionTexts(s).includes('Codex (codex)')) as HTMLSelectElement;
    expect(optionTexts(dropdown)).toContain('Claude Code (claude-code)');
    expect(optionTexts(dropdown)).toContain('Antigravity (agy)');
    expect(optionTexts(dropdown)).toContain('Custom command (exec)');
    expect(dropdown.value).toBe('codex');
  });
});
