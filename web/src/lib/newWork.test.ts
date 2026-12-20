import { describe, expect, it } from 'vitest';
import { splitWork } from './newWork';

describe('splitWork', () => {
  it('keeps a short one-line text as the title with no body', () => {
    expect(splitWork('  Fix the login button  ')).toEqual({ title: 'Fix the login button', body: '' });
  });

  it('keeps a one-line text of exactly 120 characters as the title', () => {
    const text = 'a'.repeat(120);
    expect(splitWork(text)).toEqual({ title: text, body: '' });
  });

  it('cuts a one-line text of 121 characters to 119 and an ellipsis, and keeps the text as the body', () => {
    const text = 'b'.repeat(121);
    expect(splitWork(text)).toEqual({ title: `${'b'.repeat(119)}…`, body: text });
  });

  it('takes the first line as the title and the whole trimmed text as the body', () => {
    expect(splitWork('\n Ship the page\n\nDetails here\n')).toEqual({ title: 'Ship the page', body: 'Ship the page\n\nDetails here' });
  });

  it('cuts a long first line of a multi-line text', () => {
    const first = 'c'.repeat(130);
    const result = splitWork(`${first}\nmore`);
    expect(result.title).toBe(`${'c'.repeat(119)}…`);
    expect(result.body).toBe(`${first}\nmore`);
  });

  it('trims trailing spaces from the first line used as the title', () => {
    expect(splitWork('Ship the page   \nmore')).toEqual({ title: 'Ship the page', body: 'Ship the page   \nmore' });
  });
});
