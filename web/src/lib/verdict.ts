// Two small helpers the Inbox and its neighbours share: where a need's row is on the page, and
// whether a failed request means onett could not be reached.

/** The id of a need's row on the page: the old `#need-<key>` links and the row's `id` agree through this. */
export function needAnchor(key: string): string {
  return `need-${key}`;
}

/** Whether a failed request means onett could not be reached (no answer, or a server error), not a refusal. */
export function isUnreachable(error: unknown): boolean {
  if (!error) return false;
  const status = (error as { status?: unknown }).status;
  return typeof status !== 'number' || status >= 500;
}
