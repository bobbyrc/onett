import { describe, expect, it } from 'vitest';
import { ApiError, ConfigApiError } from '../../api';
import { classifySaveFailure } from './saveFailure';

describe('classifySaveFailure', () => {
  it('treats a reload failure as written but not reloaded', () => {
    const message = 'the config was saved, but the daemon could not reload it: listen tcp: address in use';
    const err = new ConfigApiError(500, message, []);
    expect(classifySaveFailure(err)).toEqual({ kind: 'written-not-reloaded', message });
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
