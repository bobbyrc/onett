import { describe, expect, it } from 'vitest';
import { taskSourceLabel } from './taskSource';

const CHAT = '01a1af1c-27cc-7007-a8b8-d595656c8f28';

describe('taskSourceLabel', () => {
  it('names a chat source and links to its conversation', () => {
    expect(taskSourceLabel({ source: `chat:${CHAT}` })).toEqual({ text: 'chat', href: `/chat/${CHAT}`, ref: '' });
  });
  it('keeps plain sources as they are', () => {
    expect(taskSourceLabel({ source: 'api' })).toEqual({ text: 'api', ref: '' });
    expect(taskSourceLabel({ source: 'github_issue', source_ref: 'github_issue:42' })).toEqual({
      text: 'github_issue',
      ref: 'github_issue:42',
    });
  });
  it('links a follow-up to its parent task', () => {
    expect(taskSourceLabel({ source: 'followup', parent_id: 'p1', source_ref: `chat:${CHAT}` })).toEqual({
      text: 'follow-up of parent task',
      href: '/tasks/p1',
      ref: '',
    });
  });
  it('links a follow-up without a parent to the chat in its ref', () => {
    expect(taskSourceLabel({ source: 'followup', source_ref: `chat:${CHAT}` })).toEqual({
      text: 'follow-up from chat',
      href: `/chat/${CHAT}`,
      ref: '',
    });
  });
  it('never puts a conversation id in the text', () => {
    const l = taskSourceLabel({ source: `chat:${CHAT}`, source_ref: `chat:${CHAT}` });
    expect(JSON.stringify(l).replace(l.href ?? '', '')).not.toContain(CHAT);
  });
  it('names a review task and links to the task under review', () => {
    expect(taskSourceLabel({ source: 'shepherd', parent_id: 'p1', source_ref: 'review:p1:9f3c1a7e5b2d4086' })).toEqual({
      text: 'review of parent task',
      href: '/tasks/p1',
      ref: 'at 9f3c1a7',
    });
  });
  it('shows no "at" part for a review ref with no sha', () => {
    expect(taskSourceLabel({ source: 'shepherd', parent_id: 'p1', source_ref: 'review:p1' }).ref).toBe('');
    expect(taskSourceLabel({ source: 'shepherd', parent_id: 'p1', source_ref: 'review:p1:' }).ref).toBe('');
  });
  it('falls back to the parent id in the ref when parent_id is missing', () => {
    expect(taskSourceLabel({ source: 'shepherd', source_ref: 'review:p9:abc1234' }).href).toBe('/tasks/p9');
  });
});
