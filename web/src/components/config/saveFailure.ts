// Sorts a refused config save into what the editor must show. Kept apart from the components so
// the rule can be tested on its own.
import { ApiError, ConfigApiError } from '../../api';
import type { ConfigProblem } from '../../types';

export type SaveFailure =
  /** 409: the file changed on disk since the editor opened it. Nothing was written. */
  | { kind: 'conflict' }
  /** 422: the edited file is invalid. Nothing was written; `problems` says where. */
  | { kind: 'problems'; problems: ConfigProblem[] }
  /** 500 after the API confirms it wrote the file but cannot reload it. */
  | { kind: 'written-not-reloaded'; message: string }
  /** The API restored the previous config after its reload failed. */
  | { kind: 'rolled-back'; message: string }
  /** Restoring the previous config also failed, so the attempted text may remain on disk. */
  | { kind: 'restore-failed'; message: string }
  | { kind: 'error'; error: unknown };

export function classifySaveFailure(err: unknown): SaveFailure {
  if (err instanceof ConfigApiError && err.status === 409) return { kind: 'conflict' };
  if (err instanceof ConfigApiError && err.status === 422) return { kind: 'problems', problems: err.problems };
  if (err instanceof ApiError && err.status === 500 && /^the config was saved, but the daemon could not reload it:/i.test(err.message)) {
    const message = err.message.replace(/^the config was saved, but the daemon could not reload it:\s*/i, '');
    const restoreFailed = /also failed to (?:restore|complete rollback|reload restored)/i.test(message);
    return restoreFailed ? { kind: 'restore-failed', message } : { kind: 'rolled-back', message };
  }
  if (err instanceof ApiError && err.status === 500 && /^the config was applied, but/i.test(err.message)) {
    return { kind: 'written-not-reloaded', message: err.message };
  }
  return { kind: 'error', error: err };
}
