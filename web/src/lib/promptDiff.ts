// Compares two prompts line by line, so the Agents page can mark what a customised prompt adds
// to the built-in one and what it leaves out.

export interface DiffLine {
  text: string;
  /** True when the other side has no matching line. */
  changed: boolean;
}

/**
 * Marks the lines only one side has. Lines are matched by the longest run both sides share in
 * the same order (a longest common subsequence), so a moved or edited line shows on both sides.
 */
export function diffLines(mine: string, base: string): { mine: DiffLine[]; base: DiffLine[]; changed: number } {
  const a = mine.split('\n');
  const b = base.split('\n');
  // table[i][j] is the length of the common subsequence of a[i:] and b[j:]; built from the end so
  // the walk below can read it forwards.
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const inMine = new Set<number>();
  const inBase = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      inMine.add(i);
      inBase.add(j);
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  const mark = (lines: string[], common: Set<number>): DiffLine[] => lines.map((text, index) => ({ text, changed: !common.has(index) }));
  const left = mark(a, inMine);
  const right = mark(b, inBase);
  const changed = left.filter((l) => l.changed).length + right.filter((l) => l.changed).length;
  return { mine: left, base: right, changed };
}
