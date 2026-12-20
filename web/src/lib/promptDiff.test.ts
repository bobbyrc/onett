import { describe, expect, it } from 'vitest';
import { diffLines } from './promptDiff';

const changedText = (lines: { text: string; changed: boolean }[]) => lines.filter((l) => l.changed).map((l) => l.text);

describe('diffLines', () => {
  it('reports no change for equal texts', () => {
    const result = diffLines('a\nb\nc', 'a\nb\nc');
    expect(result.changed).toBe(0);
    expect(result.mine.some((l) => l.changed)).toBe(false);
    expect(result.base.some((l) => l.changed)).toBe(false);
  });

  it('marks a line added in mine on mine only', () => {
    const result = diffLines('a\nnew\nb', 'a\nb');
    expect(changedText(result.mine)).toEqual(['new']);
    expect(changedText(result.base)).toEqual([]);
    expect(result.changed).toBe(1);
  });

  it('marks an edited line on both sides', () => {
    const result = diffLines('a\nmine\nc', 'a\ntheirs\nc');
    expect(changedText(result.mine)).toEqual(['mine']);
    expect(changedText(result.base)).toEqual(['theirs']);
    expect(result.changed).toBe(2);
  });

  it('marks a line removed from mine on base only', () => {
    const result = diffLines('a\nc', 'a\nb\nc');
    expect(changedText(result.mine)).toEqual([]);
    expect(changedText(result.base)).toEqual(['b']);
    expect(result.changed).toBe(1);
  });

  it('keeps the text of every line, in order', () => {
    const mine = 'x\ny\nz\n';
    const base = 'y\nw';
    const result = diffLines(mine, base);
    expect(result.mine.map((l) => l.text).join('\n')).toBe(mine);
    expect(result.base.map((l) => l.text).join('\n')).toBe(base);
  });
});
