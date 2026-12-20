import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SECTIONS, sectionFor } from './nav';

describe('navigation sections', () => {
  it('finds the section of a page and of the pages under it', () => {
    expect(sectionFor('/').label).toBe('Inbox');
    expect(sectionFor('/approvals').label).toBe('Inbox');
    expect(sectionFor('/tasks/01ABC').label).toBe('Work');
    expect(sectionFor('/chat/task/01ABC').label).toBe('Chat');
    expect(sectionFor('/triggers/01ABC').label).toBe('Operations');
    expect(sectionFor('/users').label).toBe('Settings');
    expect(sectionFor('/nowhere').label).toBe('Inbox');
  });

  it('does not take /tasksomething for a page under /tasks', () => {
    expect(sectionFor('/tasksomething').label).toBe('Inbox');
  });

  // Every list page the router serves has a link, so no page can only be reached by typing its URL.
  it('links every top-level route in App.tsx', () => {
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
    const routes = [...app.matchAll(/<Route path="(\/[a-z]*)" element={(?!<Navigate)/g)].map((m) => m[1]);
    expect(routes.length).toBeGreaterThan(10);
    const linked = SECTIONS.flatMap((section) => section.pages.map((page) => page.to));
    expect([...linked].sort()).toEqual([...routes].sort());
  });
});
