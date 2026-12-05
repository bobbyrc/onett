import { describe, expect, it } from 'vitest';
import { ApiError, ConfigApiError } from '../../api';
import { classifySaveFailure } from './saveFailure';

describe('classifySaveFailure', () => {
  it('does not claim a config was saved when reload rollback may have restored the old file', () => {
    const err = new ConfigApiError(500, 'the config was saved, but the daemon could not reload it: listen tcp: address in use', []);
    expect(classifySaveFailure(err)).toEqual({ kind: 'rolled-back', restored: true, message: 'listen tcp: address in use' });
  });

  it('classifies the API rollback response separately from a persisted save', () => {
    const message = 'the config was saved, but the daemon could not reload it: listen failed';
    expect(classifySaveFailure(new ApiError(500, message))).toEqual({ kind: 'rolled-back', restored: true, message: 'listen failed' });
  });

  it('does not claim rollback when restoration also failed', () => {
    const message = 'the config was saved, but the daemon could not reload it: listen failed (also failed to restore config: disk full)';
    expect(classifySaveFailure(new ApiError(500, message))).toEqual({ kind: 'rolled-back', restored: false, message: 'listen failed (also failed to restore config: disk full)' });
  });

  it('keeps a generic server error as a refused write', () => {
    const err = new ApiError(500, 'write config: disk full');
    expect(classifySaveFailure(err)).toEqual({ kind: 'error', error: err });
  });

  it('recognizes a config applied before a reload hook failed', () => {
    const message = 'the config was applied, but a reload hook failed: hook failed';
    expect(classifySaveFailure(new ApiError(500, message))).toEqual({ kind: 'written-not-reloaded', message });
  });

  it('maps 409 to a conflict', () => {
    expect(classifySaveFailure(new ConfigApiError(409, 'changed', []))).toEqual({ kind: 'conflict' });
  });

  it('keeps the problems list for 422', () => {
    const problems = [{ path: 'server.addr', message: 'bad address' }];
    expect(classifySaveFailure(new ConfigApiError(422, 'invalid', problems))).toEqual({
      kind: 'problems',
      problems,
    });
  });

  it('leaves other failures as plain errors', () => {
    const err = new ConfigApiError(403, 'owner only', []);
    expect(classifySaveFailure(err)).toEqual({ kind: 'error', error: err });
  });
});
