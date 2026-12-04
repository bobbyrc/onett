import { errorMessage } from '../lib/format';
import { isUnreachable } from '../lib/verdict';

/** `unreachable` replaces the raw "Failed to fetch" when onett could not be reached; other errors show the server's text. */
export function ErrorLine({ error, unreachable }: { error: unknown; unreachable?: string }) {
  if (!error) return null;
  return (
    <p className="error-line" role="alert">
      {unreachable && isUnreachable(error) ? unreachable : errorMessage(error)}
    </p>
  );
}
