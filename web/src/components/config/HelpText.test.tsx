// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { HelpText, helpPieces } from './HelpText';

afterEach(cleanup);

it('splits flags and backticked spans out of plain text', () => {
  expect(helpPieces('Pass --permission-mode bypassPermissions or `--ignore-user-config`.')).toEqual([
    'Pass ',
    '--permission-mode',
    ' bypassPermissions or ',
    '--ignore-user-config',
    '.',
  ]);
});

it('renders flags as code and leaves ordinary dashes alone', () => {
  const { container } = render(<HelpText text="Use --model, not a-b or x -- y." />);
  expect([...container.querySelectorAll('code')].map((c) => c.textContent)).toEqual(['--model']);
  expect(container.textContent).toBe('Use --model, not a-b or x -- y.');
});
