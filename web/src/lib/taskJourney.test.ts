import { describe, expect, it } from 'vitest';
import type { TaskStatus } from '../types';
import { journeyLabel, journeyOf, STAGE_COUNT, taskJourney, type JourneyInput, type Stage, type StageState } from './taskJourney';

const states = (stages: Stage[]) => stages.map((s) => s.state);
const run = (input: Partial<JourneyInput> & { status: TaskStatus }) =>
  taskJourney({ hasPR: false, merged: false, ...input });

describe('taskJourney', () => {
  it('has nine stages with the labels in order', () => {
    expect(run({ status: 'queued' }).stages.map((s) => s.label)).toEqual([
      'Queued',
      'Agent run',
      'PR open',
      'CI',
      'Review',
      'Merge',
      'Deploy',
      'Health check',
      'Done',
    ]);
    expect(STAGE_COUNT).toBe(9);
  });

  it('marks a queued task current at the first stage, with the rest ahead', () => {
    const j = run({ status: 'queued' });
    expect(states(j.stages)).toEqual(['current', ...Array(8).fill('ahead')]);
    expect(j.at).toBe(0);
  });

  it('marks a running task current at the agent run', () => {
    const j = run({ status: 'running' });
    expect(states(j.stages)).toEqual(['passed', 'current', ...Array(7).fill('ahead')]);
    expect(j.at).toBe(1);
    expect(j.where).toBe('Agent run');
  });

  it('lights CI and review together for review, and passes what came before', () => {
    const j = run({ status: 'review', hasPR: true });
    expect(states(j.stages)).toEqual(['passed', 'passed', 'passed', 'current', 'current', ...Array(4).fill('ahead')]);
    expect(j.at).toBe(3);
    expect(j.where).toBe('CI and review');
  });

  it('marks awaiting_approval current at merge', () => {
    const j = run({ status: 'awaiting_approval', hasPR: true });
    expect(states(j.stages)).toEqual([...Array(5).fill('passed'), 'current', ...Array(3).fill('ahead')]);
    expect(j.at).toBe(5);
    expect(j.where).toBe('Merge');
  });

  it('marks merged current at deploy', () => {
    const j = run({ status: 'merged', hasPR: true, merged: true });
    expect(states(j.stages)).toEqual([...Array(6).fill('passed'), 'current', ...Array(2).fill('ahead')]);
    expect(j.at).toBe(6);
  });

  it('marks deploying current at deploy, or at the health check while verifying', () => {
    const deploy = run({ status: 'deploying', hasPR: true, merged: true, deployState: 'deploying' });
    expect(deploy.at).toBe(6);
    expect(deploy.stages[6].state).toBe('current');

    const verify = run({ status: 'deploying', hasPR: true, merged: true, deployState: 'verifying' });
    expect(verify.at).toBe(7);
    expect(verify.stages[7].state).toBe('current');
    expect(verify.stages[6].state).toBe('passed');
    expect(verify.where).toBe('Health check');
  });

  it('passes every stage for a done task, with no current stage', () => {
    const j = run({ status: 'done', hasPR: true, merged: true, deployed: true });
    expect(states(j.stages).every((s) => s === 'passed')).toBe(true);
    expect(j.at).toBe(8);
    expect(j.where).toBe('Done');
  });

  it('skips the PR-side stages for a done task with no PR and no merge', () => {
    const j = run({ status: 'done', hasPR: false, merged: false });
    expect(states(j.stages)).toEqual(['passed', 'passed', ...Array(6).fill('skipped'), 'passed']);
  });

  it('keeps the PR-side stages for a done task that merged without a PR', () => {
    const j = run({ status: 'done', hasPR: false, merged: true, deployed: true });
    expect(states(j.stages).includes('skipped')).toBe(false);
  });

  it('skips deploy and health for a done task that was not deployed, but keeps the PR stages', () => {
    const j = run({ status: 'done', hasPR: true, merged: true, deployed: false });
    expect(states(j.stages)).toEqual([...Array(6).fill('passed'), 'skipped', 'skipped', 'passed']);
  });

  it.each<[TaskStatus, 'moving' | 'waiting' | 'stopped' | 'idle' | 'done']>([
    ['queued', 'idle'],
    ['running', 'moving'],
    ['review', 'moving'],
    ['awaiting_approval', 'waiting'],
    ['merged', 'moving'],
    ['deploying', 'moving'],
    ['blocked', 'stopped'],
    ['failed', 'stopped'],
    ['cancelled', 'idle'],
    ['done', 'done'],
  ])('gives %s the motion %s', (status, motion) => {
    expect(run({ status, hasPR: true, merged: true }).motion).toBe(motion);
  });

  it('takes the tone from the task status', () => {
    expect(run({ status: 'running' }).tone).toBe('info');
    expect(run({ status: 'awaiting_approval' }).tone).toBe('accent');
    expect(run({ status: 'failed' }).tone).toBe('danger');
    expect(run({ status: 'done' }).tone).toBe('ok');
  });

  it.each<[string, Partial<JourneyInput>, number, StageState]>([
    ['blocked with no PR stops at run', { status: 'blocked' }, 1, 'stopped'],
    ['failed with a PR stops at CI and review', { status: 'failed', hasPR: true }, 3, 'stopped'],
    ['cancelled with a PR stops at CI and review', { status: 'cancelled', hasPR: true }, 3, 'stopped'],
    ['blocked and merged stops at deploy', { status: 'blocked', hasPR: true, merged: true }, 6, 'stopped'],
    ['blocked and rolled back stops at health check', { status: 'blocked', hasPR: true, merged: true, deployState: 'rolled_back' }, 7, 'stopped'],
  ])('%s', (_name, input, at, state) => {
    const j = run(input as JourneyInput & { status: TaskStatus });
    expect(j.at).toBe(at);
    expect(j.stages[at].state).toBe(state);
    expect(j.stages.filter((s) => s.state === 'current')).toHaveLength(0);
  });

  it('keeps a stopped task out of the current state and passes what came before the stop', () => {
    const j = run({ status: 'blocked', hasPR: true });
    expect(states(j.stages)).toEqual(['passed', 'passed', 'passed', 'stopped', 'stopped', ...Array(4).fill('ahead')]);
  });

  it('reads the stage descriptions from the spec table', () => {
    expect(run({ status: 'queued' }).stages[0].what).toBe('Waiting for a free agent');
    expect(run({ status: 'done' }).stages[8].what).toBe('Finished');
  });
});

describe('journeyOf', () => {
  it('reads the PR and merge from the task and the deploy state from the deploy row', () => {
    const j = journeyOf({ status: 'deploying', pr_number: 12, merge_sha: 'abc' }, { state: 'verifying' });
    expect(j.at).toBe(7);
    expect(j.stages[6].state).toBe('passed');
  });

  it('treats a task with no PR number and no merge sha as having neither', () => {
    const j = journeyOf({ status: 'failed', pr_number: undefined, merge_sha: undefined });
    expect(j.at).toBe(1);
  });

  it('treats a null deploy as not deployed, and an absent one as unknown', () => {
    const notDeployed = journeyOf({ status: 'done', pr_number: 3, merge_sha: 'x' }, null);
    expect(notDeployed.stages[6].state).toBe('skipped');
    const unknown = journeyOf({ status: 'done', pr_number: 3, merge_sha: 'x' });
    expect(unknown.stages[6].state).toBe('passed');
  });
});

describe('journeyLabel', () => {
  it('says the stage, the place and the motion in one line', () => {
    expect(journeyLabel(run({ status: 'review', hasPR: true }))).toBe('Stage 4 of 9: CI and review, moving');
    expect(journeyLabel(run({ status: 'awaiting_approval', hasPR: true }))).toBe('Stage 6 of 9: Merge, waiting for you');
    expect(journeyLabel(run({ status: 'queued' }))).toBe('Stage 1 of 9: Queued, not moving');
    expect(journeyLabel(run({ status: 'failed' }))).toBe('Stage 2 of 9: Agent run, stopped');
  });

  it('says all stages are done for a done task', () => {
    expect(journeyLabel(run({ status: 'done', hasPR: true, merged: true }))).toBe('All 9 stages done');
  });
});
