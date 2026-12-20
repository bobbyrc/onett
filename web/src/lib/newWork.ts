// Splits the text of a new piece of work into the title shown in a list and the body sent to onett.
// A one-line entry is its own title; a longer one keeps its whole text as the body.
export type WorkKind = 'task' | 'goal' | 'ask';

const LIMIT = 120;

/** The title (the first line, cut to a short length) and the body (the whole trimmed text). Pure. */
export function splitWork(text: string): { title: string; body: string } {
  const trimmed = text.trim();
  if (!/[\r\n]/.test(trimmed) && trimmed.length <= LIMIT) return { title: trimmed, body: '' };
  const firstLine = trimmed.split(/\r?\n/, 1)[0].trim();
  const title = firstLine.length > LIMIT ? `${firstLine.slice(0, LIMIT - 1)}…` : firstLine;
  return { title, body: trimmed };
}
