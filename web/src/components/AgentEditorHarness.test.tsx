// @vitest-environment jsdom
// The agent editor lists the model, effort and permission values of the harness the agent runs
// on, and moving the agent to a harness of another type (claude to codex) swaps the lists and
// clears the old harness's values.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fireEvent } from '@testing-library/dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentView, HarnessChoices } from '../types';
import { ConfigApiError } from '../api';

const saveMutate = vi.hoisted(() => vi.fn());

vi.mock('../queries', () => ({
  useConfig: () => ({ data: { harnesses: { claude: { type: 'claude-code' }, codex: { type: 'codex' }, 'codex-alt': { type: 'codex' }, mine: { type: 'exec' }, __new__: { type: 'exec' } } } }),
  useSaveConfigDocument: () => ({ mutate: saveMutate, isPending: false }),
}));

import { AgentEditor } from './AgentEditor';
import { blankForm } from '../lib/agentChanges';

const choices: Record<string, HarnessChoices> = {
  'claude-code': {
    models: [{ value: 'opus', label: 'Opus' }],
    efforts: [{ value: 'high', label: 'High' }],
    permission_modes: [{ value: 'auto', label: 'Auto' }],
  },
  codex: {
    models: [{ value: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' }],
    efforts: [{ value: 'xhigh', label: 'Extra high' }],
    permission_modes: [{ value: 'read-only', label: 'Read-only' }, { value: 'danger-full-access', label: 'Full access', dangerous: true }],
  },
};

let root: Root | undefined;
let host: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host?.remove();
  saveMutate.mockReset();
});

function mount(harness = 'claude', settings: Partial<{ model: string; effort: string; permissionMode: string }> = {}, mode: 'new' | 'edit' = 'edit', existing: AgentView[] = [], fileAgents: Record<string, Record<string, unknown>> = {}, fileHarnesses: Record<string, { type: string; args?: string[] }> = {}) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const initial = { ...blankForm(), name: 'chief-of-staff', harness, model: harness === 'codex' ? 'gpt-6.2-sol' : 'opus', effort: harness === 'codex' ? 'xhigh' : 'high', permissionMode: harness === 'codex' ? 'read-only' : 'auto', ...settings };
  act(() =>
    root!.render(
      <AgentEditor
        mode={mode}
        initial={initial}
        existing={existing}
        fileAgents={fileAgents}
        fileHarnesses={{ claude: { type: 'claude-code' }, codex: { type: 'codex' }, 'codex-alt': { type: 'codex' }, mine: { type: 'exec' }, team: { type: 'exec' }, __new__: { type: 'exec' }, ...fileHarnesses }}
        version="v1"
        harnessChoices={choices}
        onDone={() => {}}
        onCancel={() => {}}
        onSaveError={() => {}}
      />,
    ),
  );
}

/** The control inside the field labelled `label`. */
function control(label: string): HTMLInputElement | HTMLSelectElement {
  const field = [...host.querySelectorAll('label.field-control')].find((l) => l.querySelector('.field-label')?.textContent === label);
  return field!.querySelector('input, select')!;
}

function optionTexts(el: Element): string[] {
  return [...el.querySelectorAll('option')].map((o) => o.textContent || o.getAttribute('value') || '');
}

function pick(select: HTMLSelectElement, value: string) {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('AgentEditor harness choices', () => {
  it("lists the claude harness's values for a claude agent", () => {
    mount();
    expect(control('Effort').tagName).toBe('SELECT');
    expect(optionTexts(control('Effort'))).toEqual(['Harness default', 'High']);
    expect(control('Effort').value).toBe('high');
    const list = host.querySelector(`#${CSS.escape(control('Model').getAttribute('list')!)}`)!;
    expect([...list.querySelectorAll('option')].map((o) => o.value)).toEqual(['opus']);
  });

  it("switches to the codex harness's values and clears Claude's", () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'harness:codex');
    expect(control('Model').value).toBe('');
    expect(control('Effort').value).toBe('');
    expect(optionTexts(control('Effort'))).toEqual(['Harness default', 'Extra high']);
    expect(optionTexts(control('Permission mode'))).toEqual(['Harness default', 'Read-only', 'Full access (skips safety checks)']);
    const list = host.querySelector(`#${CSS.escape(control('Model').getAttribute('list')!)}`)!;
    expect([...list.querySelectorAll('option')].map((o) => o.value)).toEqual(['gpt-6.2-sol']);
  });

  it('falls back to text fields for a harness that lists nothing', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'harness:mine');
    expect(control('Effort').tagName).toBe('INPUT');
    expect(control('Model').hasAttribute('list')).toBe(false);
  });

  it('saves a new Codex app-server harness and role in one config document request', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    pick([...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!, 'codex');
    const appServer = [...host.querySelectorAll('label')].find((label) => label.textContent?.includes('Keep one Codex process per chat'))!.querySelector('input')!;
    act(() => appServer.click());
    expect(control('Name').value).toBe('codex-app-server');
    expect(optionTexts(control('Effort'))).toContain('Extra high');

    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(saveMutate).toHaveBeenCalledTimes(1);
    const request = saveMutate.mock.calls[0][0];
    expect(request.changes).toEqual([
      { op: 'set', path: ['harnesses', 'codex-app-server'], value: { type: 'codex', codex: { full_access: false, app_server: true } } },
      expect.objectContaining({ op: 'set', path: ['agents', 'chief-of-staff'], value: expect.objectContaining({ harness: 'codex-app-server' }) }),
    ]);
  });

  it('restores Codex settings after switching draft type away and back before saving', () => {
    mount('codex');
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    const type = [...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!;
    pick(type, 'claude-code');
    pick(type, 'codex');
    expect(control('Permission mode').value).toBe('read-only');
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const request = saveMutate.mock.calls[0][0];
    expect(request.changes).toContainEqual(expect.objectContaining({ op: 'set', path: ['agents', 'chief-of-staff'], value: expect.objectContaining({ harness: 'codex-2', model: 'gpt-6.2-sol', effort: 'xhigh', permission_mode: 'read-only' }) }));
  });

  it('keeps inherited Codex read-only when returning to an app-server draft', () => {
    mount('codex', { permissionMode: '' }, 'edit', [], {}, { codex: { type: 'codex', args: ['--sandbox', 'read-only'] } });
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    const type = [...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!;
    pick(type, 'claude-code');
    pick(type, 'codex');
    expect(control('Permission mode').value).toBe('read-only');
    const appServer = [...host.querySelectorAll('label')].find((label) => label.textContent?.includes('Keep one Codex process per chat'))!.querySelector('input')!;
    act(() => appServer.click());
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const request = saveMutate.mock.calls[0][0];
    expect(request.changes).toContainEqual(expect.objectContaining({
      op: 'set', path: ['agents', 'chief-of-staff'], value: expect.objectContaining({ harness: 'codex-app-server', permission_mode: 'read-only' }),
    }));
  });

  it('makes inherited Claude Plan explicit when creating another Claude harness', () => {
    mount('claude', { permissionMode: '' }, 'edit', [], {}, { claude: { type: 'claude-code', args: ['--permission-mode', 'plan'] } });
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    const type = [...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!;
    pick(type, 'claude-code');
    expect(control('Permission mode').value).toBe('plan');
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const request = saveMutate.mock.calls[0][0];
    expect(request.changes).toContainEqual(expect.objectContaining({
      op: 'set', path: ['agents', 'chief-of-staff'], value: expect.objectContaining({ harness: 'claude-2', permission_mode: 'plan' }),
    }));
  });

  it('keeps read-only permission when choosing an existing harness of the active draft type', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    const type = [...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!;
    pick(type, 'codex');
    act(() => fireEvent.change(control('Permission mode'), { target: { value: 'read-only' } }));
    pick(control('Harness') as HTMLSelectElement, 'harness:codex');
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const request = saveMutate.mock.calls[0][0];
    expect(request.changes).toContainEqual(expect.objectContaining({
      op: 'set', path: ['agents', 'chief-of-staff'], value: expect.objectContaining({ harness: 'codex', permission_mode: 'read-only' }),
    }));
  });

  it('keeps the active draft permission over cached settings when selecting another harness of that type', () => {
    mount('codex', { permissionMode: 'workspace-write' });
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    const type = [...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!;
    pick(type, 'claude-code');
    pick(type, 'codex');
    act(() => fireEvent.change(control('Permission mode'), { target: { value: 'read-only' } }));
    pick(control('Harness') as HTMLSelectElement, 'harness:codex-alt');
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const request = saveMutate.mock.calls[0][0];
    expect(request.changes).toContainEqual(expect.objectContaining({
      op: 'set', path: ['agents', 'chief-of-staff'], value: expect.objectContaining({ harness: 'codex-alt', permission_mode: 'read-only' }),
    }));
  });

  it('keeps Full access scoped to the selected draft type', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    const type = [...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!;
    pick(type, 'claude-code');
    const fullAccess = [...host.querySelectorAll('label')].find((label) => label.querySelector('.field-label')?.textContent === 'Full access')!.querySelector('input')!;
    act(() => fullAccess.click());
    pick(type, 'exec');
    act(() => fireEvent.change(control('Command'), { target: { value: 'agent' } }));
    pick(type, 'codex');
    expect([...host.querySelectorAll('label')].find((label) => label.querySelector('.field-label')?.textContent === 'Full access')!.querySelector('input')!.checked).toBe(false);
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const request = saveMutate.mock.calls[0][0];
    expect(request.changes).toContainEqual(expect.objectContaining({ op: 'set', path: ['harnesses', 'codex-2'], value: { type: 'codex' } }));
  });

  it('rebases a new harness draft when Start from changes the agent template', () => {
    const template = { name: 'template', origin: 'custom', disabled: false, harness: 'claude', harness_type: 'claude-code', harness_cli_found: true, model: 'opus', effort: 'high', permission_mode: 'auto', prompt: '', prompt_text: 'Template prompt', prompt_updates: false, description: '', args: [], kinds: [], uses: [] } as AgentView;
    mount('', {}, 'new', [template], { template: { harness: 'claude', model: 'opus', effort: 'high', permission_mode: 'auto', prompt_text: 'Template prompt' } });
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    const type = [...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!;
    pick(type, 'codex');
    pick(control('Start from') as HTMLSelectElement, 'template');
    expect(host.querySelector('[aria-label="New harness"]')).toBeNull();
    expect((control('Harness') as HTMLSelectElement).value).toBe('harness:claude');
    expect(control('Model').value).toBe('opus');
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(saveMutate.mock.calls[0][0].changes).not.toContainEqual(expect.objectContaining({ path: ['harnesses', 'codex-2'] }));
  });

  it('canceling new harness creation restores the prior harness settings', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    pick([...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!, 'codex');
    expect(control('Model').value).toBe('');
    act(() => (host.querySelector('button[type="button"]') as HTMLButtonElement).click());
    expect((control('Harness') as HTMLSelectElement).value).toBe('harness:claude');
    expect(control('Model').value).toBe('opus');
    expect(control('Effort').value).toBe('high');
    expect(control('Permission mode').value).toBe('auto');
    expect(host.querySelector('[aria-label="New harness"]')).toBeNull();
  });

  it('restores prior settings when selecting the original harness from the open draft', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    pick([...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!, 'codex');
    pick(control('Harness') as HTMLSelectElement, 'harness:claude');
    expect(control('Model').value).toBe('opus');
    expect(control('Effort').value).toBe('high');
    expect(control('Permission mode').value).toBe('auto');
    expect(host.querySelector('[aria-label="New harness"]')).toBeNull();
  });

  it('restores original Codex permissions after exploring another type and reselecting Codex', () => {
    mount('codex');
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    const type = [...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!;
    pick(type, 'claude-code');
    pick(type, 'codex');
    pick(type, 'claude-code');
    pick(control('Harness') as HTMLSelectElement, 'harness:codex');
    expect(control('Permission mode').value).toBe('read-only');
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(saveMutate.mock.calls[0][0].changes).toContainEqual(expect.objectContaining({
      op: 'set', path: ['agents', 'chief-of-staff'], value: expect.objectContaining({ harness: 'codex', permission_mode: 'read-only' }),
    }));
  });

  it('restores the original role permission when abandoning a changed draft for its original harness', () => {
    mount('codex');
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    const type = [...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!;
    pick(type, 'codex');
    act(() => fireEvent.change(control('Permission mode'), { target: { value: 'danger-full-access' } }));
    pick(type, 'claude-code');
    pick(control('Harness') as HTMLSelectElement, 'harness:codex');
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const request = saveMutate.mock.calls[0][0];
    expect(request.changes).toContainEqual(expect.objectContaining({
      op: 'set', path: ['agents', 'chief-of-staff'], value: expect.objectContaining({ harness: 'codex', permission_mode: 'read-only' }),
    }));
  });

  it('makes a Codex harness read-only explicit when its source harness args enforce it', () => {
    mount('codex', { permissionMode: '' }, 'edit', [], {}, { codex: { type: 'codex', args: ['--sandbox', 'read-only'] } });
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    const type = [...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!;
    pick(type, 'codex');
    expect(control('Permission mode').value).toBe('read-only');
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const request = saveMutate.mock.calls[0][0];
    expect(request.changes).toContainEqual(expect.objectContaining({
      op: 'set', path: ['agents', 'chief-of-staff'], value: expect.objectContaining({ harness: 'codex-2', permission_mode: 'read-only' }),
    }));
  });

  it('clears draft settings when a blank role selects a configured harness of another type', () => {
    mount('', {}, 'new');
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    const type = [...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!;
    pick(type, 'codex');
    act(() => fireEvent.change(control('Permission mode'), { target: { value: 'danger-full-access' } }));
    pick(control('Harness') as HTMLSelectElement, 'harness:claude');
    expect(control('Model').value).toBe('');
    expect(control('Effort').value).toBe('');
    expect(control('Permission mode').value).toBe('');
  });

  it('shows a refused harness type beside Runs on while preserving the draft', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    pick([...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!, 'codex');
    act(() => fireEvent.change(control('Name'), { target: { value: 'codex-2 ' } }));
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const options = saveMutate.mock.calls[0][1];
    act(() => options.onError(new ConfigApiError(422, 'invalid', [{ path: 'harnesses.codex-2.type', message: 'invalid type' }])));
    expect(host.querySelector('[aria-label="New harness"]')).not.toBeNull();
    expect(control('Name').value).toBe('codex-2 ');
    const typeField = [...host.querySelectorAll('label.field-control')].find((label) => label.querySelector('.field-label')?.textContent === 'Runs on')!;
    expect(typeField.textContent).toContain('invalid type');
  });

  it('checks collisions against the versioned document harnesses, including built-ins', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    pick([...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!, 'codex');
    act(() => fireEvent.change(control('Name'), { target: { value: 'codex' } }));
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(saveMutate).not.toHaveBeenCalled();
    expect(host.textContent).toContain('A harness named codex already exists');
  });

  it('rejects a document harness name missing from the running config snapshot', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    pick([...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!, 'codex');
    act(() => fireEvent.change(control('Name'), { target: { value: 'team' } }));
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(saveMutate).not.toHaveBeenCalled();
    expect(host.textContent).toContain('A harness named team already exists');
  });

  it('keeps an edited harness name when its options change', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    pick([...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!, 'codex');
    act(() => fireEvent.change(control('Name'), { target: { value: 'team-codex' } }));
    const appServer = [...host.querySelectorAll('label')].find((label) => label.textContent?.includes('Keep one Codex process per chat'))!.querySelector('input')!;
    act(() => appServer.click());
    expect(control('Name').value).toBe('team-codex');
  });

  it('preserves role settings for a same-type new harness and unrelated edits on cancel', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    pick([...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!, 'claude-code');
    expect(control('Model').value).toBe('opus');
    expect(control('Effort').value).toBe('high');
    act(() => fireEvent.change(control('Title'), { target: { value: 'Updated title' } }));
    act(() => [...host.querySelectorAll('button')].find((button) => button.textContent === 'Cancel new harness')!.click());
    expect(control('Title').value).toBe('Updated title');
    expect(control('Model').value).toBe('opus');
  });

  it('keeps a real __new__ harness distinct from the create action', () => {
    mount();
    const select = control('Harness') as HTMLSelectElement;
    pick(select, 'harness:__new__');
    expect(select.value).toBe('harness:__new__');
    expect(host.querySelector('[aria-label="New harness"]')).toBeNull();
  });

  it('blocks duplicate and invalid harness names before saving', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'action:new-harness');
    pick([...host.querySelectorAll('select')].find((select) => [...select.options].some((option) => option.textContent === 'Choose a type'))!, 'codex');
    act(() => fireEvent.change(control('Name'), { target: { value: 'codex' } }));
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(saveMutate).not.toHaveBeenCalled();
    expect(host.textContent).toContain('A harness named codex already exists');

    act(() => fireEvent.change(control('Name'), { target: { value: 'Bad_Name' } }));
    act(() => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(host.textContent).toContain('Use lower-case letters, digits and dashes only.');
    expect(saveMutate).not.toHaveBeenCalled();
  });
});
