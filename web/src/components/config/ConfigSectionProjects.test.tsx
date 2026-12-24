// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { SchemaNode } from '../../types';
import { NodeEditor, type EditContext } from './ConfigSection';
import { problemsByPath } from '../../lib/configDoc';

const section = (key: string, fields: SchemaNode[]): SchemaNode => ({ key, type: 'section', fields });
const str = (key: string): SchemaNode => ({ key, type: 'string' });
const projects: SchemaNode = {
  key: 'projects',
  type: 'map',
  item: section('', [
    str('repo'), str('default_branch'), str('policy'), str('instructions'), str('path'),
    { key: 'setup', type: 'list', item: section('', [str('name'), str('run')]) },
    { key: 'checks', type: 'list', item: section('', [str('name'), str('run')]) },
    { key: 'env', type: 'map', item: str('') },
    section('deploy', [str('type'), str('health_url')]),
    { key: 'observe', type: 'list', item: section('', [str('name'), str('type')]) },
    { key: 'intake', type: 'list', item: section('', [str('name'), str('command')]) },
    { key: 'agents', type: 'map', item: section('', [str('harness')]) },
    { key: 'routing', type: 'map', item: str('') },
    section('loops', [section('issue_intake', [{ key: 'enabled', type: 'bool' }]), section('pr_shepherd', [{ key: 'enabled', type: 'bool' }])]),
  ]),
};

let root: Root | undefined;
let host: HTMLElement;
let writes: Array<{ path: string[]; value: unknown }>;
beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(() => { act(() => root?.unmount()); root = undefined; host?.remove(); });

const initial = {
  projects: {
    onett: {
      repo: 'bobbyrc/onett', default_branch: 'main', policy: 'default',
      deploy: { type: 'command', health_url: 'http://localhost/health' },
      checks: [{ name: 'lint', run: 'go vet ./...' }], env: { FOO: 'bar' },
      intake: [{ name: 'bugs', command: 'onett task create' }],
      loops: { issue_intake: { enabled: true } },
    },
    'home-lab': { repo: 'bobbyrc/home-lab' },
  },
};

function render(focusEntry?: string, problems = new Map<string, string[]>()) {
  writes = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  function Harness() {
    const [draft, setDraft] = useState(initial);
    const ctx: EditContext = {
      draft,
      saved: initial,
      problems,
      focusEntry,
      setValue: (path, value) => {
        writes.push({ path, value });
        setDraft((current) => {
          const next = structuredClone(current);
          let at = next as unknown as Record<string, unknown>;
          for (const key of path.slice(0, -1)) {
            if (!at[key] || typeof at[key] !== 'object') at[key] = {};
            at = at[key] as Record<string, unknown>;
          }
          at[path[path.length - 1]] = value;
          return next;
        });
      },
      clearValue: (path) => {
        writes.push({ path, value: undefined });
        setDraft((current) => {
          const next = structuredClone(current);
          let at = next as unknown as Record<string, unknown>;
          for (const key of path.slice(0, -1)) {
            if (!at[key] || typeof at[key] !== 'object') at[key] = {};
            at = at[key] as Record<string, unknown>;
          }
          delete at[path[path.length - 1]];
          return next;
        });
      },
    };
    return <NodeEditor node={projects} path={['projects']} ctx={ctx} nested={false} />;
  }
  act(() => root?.render(<MemoryRouter><Harness /></MemoryRouter>));
}

function button(label: string) {
  const found = [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

describe('project settings map', () => {
  it('keeps projects compact and opens only Basics, with the deep link opening its entry', () => {
    render();
    expect(host.querySelectorAll('.project-entry')).toHaveLength(2);
    expect(host.textContent).toContain('bobbyrc/onett · main · All risk levels can merge automatically · Run a command · 1 check');
    expect(host.querySelectorAll('.project-entry')[1].textContent).toContain('bobbyrc/home-lab · main');
    expect(host.querySelectorAll('.config-field-label')).toHaveLength(0);
    act(() => button('Edit').click());
    expect(host.textContent).toContain('Deploy · Run a command, health check');
    act(() => button('Deploy · Run a command, health check').click());
    expect([...host.querySelectorAll('.config-field-label')].some((label) => label.textContent === 'Repo')).toBe(true);
    expect(host.querySelector('.project-subsection-content label[for="projects.onett.checks.0.run"]')).toBeNull();
    act(() => root?.unmount());
    host.remove();
    render('onett');
    expect(host.querySelector('#config-entry-onett')).not.toBeNull();
    expect([...host.querySelectorAll('.config-field-label')].some((label) => label.textContent === 'Repo')).toBe(true);
  });

  it('can clear the explicit policy to inherit the effective default', () => {
    render('onett');
    const policy = host.querySelector('#project-policy-onett') as HTMLSelectElement;
    expect(policy.value).toBe('default');
    expect([...policy.options].some((option) => option.value === '' && option.textContent === 'Use default policy')).toBe(true);
    act(() => { policy.value = ''; policy.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(writes.at(-1)).toMatchObject({ path: ['projects', 'onett', 'policy'], value: undefined });
  });

  it('lists only configured loop overrides and adds a draft at the project loop path', () => {
    render('onett');
    act(() => button('Loop overrides · Issue intake').click());
    expect(host.textContent).toContain('Issue intake');
    expect(host.textContent).not.toContain('Pr shepherd · Enabled');
    const select = host.querySelector('.project-loop-add select') as HTMLSelectElement;
    expect([...select.options].map((option) => option.value)).toContain('pr_shepherd');
    act(() => { select.value = 'pr_shepherd'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    act(() => button('Add override').click());
    expect(writes.at(-1)).toMatchObject({ path: ['projects', 'onett', 'loops', 'pr_shepherd'], value: {} });
  });

  it('opens the subsection that contains a refused-save problem', () => {
    render(undefined, problemsByPath([{ path: 'projects.onett.intake[0].name', message: 'must be set' }]));
    const setup = button('Issues has problems');
    expect(setup.getAttribute('aria-expanded')).toBe('true');
    const issuesSection = [...host.querySelectorAll('.project-subsection')].find((section) => section.textContent?.includes('Issues'));
    expect(issuesSection?.querySelector('.config-field')).not.toBeNull();
    expect(issuesSection?.textContent).toContain('must be set');
  });
});
