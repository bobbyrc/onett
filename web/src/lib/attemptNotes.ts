/** Splits a task body into the owner's spec and the notes onett appended to it. */

export type AttemptNote = {
  /** The heading as the page shows it: "Attempt 2 · reviewer requested changes". */
  title: string;
  /** Markdown under the heading, trimmed. */
  text: string;
};

// The two headings onett writes: one per failed attempt, one per owner or orchestrator note.
const HEADING = /^(?:## Attempt (\d+): (.+)|## Note from the (owner|orchestrator))$/;

/**
 * `body` is the text before the first note heading; `notes` are the notes in the order they were
 * written (oldest first). A heading must start a line, so "see ## Attempt 2: x" stays in the body.
 */
export function splitAttemptNotes(raw: string): { body: string; notes: AttemptNote[] } {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const body: string[] = [];
  const notes: { title: string; lines: string[] }[] = [];
  for (const line of lines) {
    const m = HEADING.exec(line);
    if (m) {
      notes.push({ title: m[1] ? `Attempt ${m[1]} · ${m[2].trim()}` : `Note from the ${m[3]}`, lines: [] });
    } else if (notes.length > 0) {
      notes[notes.length - 1].lines.push(line);
    } else {
      body.push(line);
    }
  }
  return {
    body: body.join('\n').trim(),
    notes: notes.map((n) => ({ title: n.title, text: n.lines.join('\n').trim() })),
  };
}
