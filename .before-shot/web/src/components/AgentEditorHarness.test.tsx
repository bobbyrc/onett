// @vitest-environment jsdom
// The agent editor lists the model, effort and permission values of the harness the agent runs
// on, and moving the agent to a harness of another type (claude to codex) swaps the lists and
// clears the old harness's values.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { HarnessChoices } from '../types';

vi.mock('../queries', () => ({
  useConfig: () => ({ data: { harnesses: { claude: { type: 'claude-code' }, codex: { type: 'codex' }, mine: { type: 'exec' } } } }),
  useSaveConfigDocument: () => ({ mutate: vi.fn(), isPending: false }),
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
    permission_modes: [{ value: 'danger-full-access', label: 'Full access', dangerous: true }],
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
});

function mount() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const initial = { ...blankForm(), name: 'chief-of-staff', harness: 'claude', model: 'opus', effort: 'high', permissionMode: 'auto' };
  act(() =>
    root!.render(
      <AgentEditor
        mode="edit"
        initial={initial}
        existing={[]}
        fileAgents={{}}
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
    pick(control('Harness') as HTMLSelectElement, 'codex');
    expect(control('Model').value).toBe('');
    expect(control('Effort').value).toBe('');
    expect(optionTexts(control('Effort'))).toEqual(['Harness default', 'Extra high']);
    expect(optionTexts(control('Permission mode'))).toEqual(['Harness default', 'Full access (skips safety checks)']);
    const list = host.querySelector(`#${CSS.escape(control('Model').getAttribute('list')!)}`)!;
    expect([...list.querySelectorAll('option')].map((o) => o.value)).toEqual(['gpt-6.2-sol']);
  });

  it('falls back to text fields for a harness that lists nothing', () => {
    mount();
    pick(control('Harness') as HTMLSelectElement, 'mine');
    expect(control('Effort').tagName).toBe('INPUT');
    expect(control('Model').hasAttribute('list')).toBe(false);
  });
});
