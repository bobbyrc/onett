import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { isUnreachable, needAnchor } from './verdict';

describe('isUnreachable', () => {
  it('tells a network failure or a 5xx from a refusal', () => {
    expect(isUnreachable(new TypeError('Failed to fetch'))).toBe(true);
    expect(isUnreachable(new ApiError(502, 'Bad Gateway'))).toBe(true);
    expect(isUnreachable(new ApiError(403, 'forbidden'))).toBe(false);
    expect(isUnreachable(null)).toBe(false);
  });
});

describe('needAnchor', () => {
  it('prefixes the key, so a row id and an old #need- link agree', () => {
    expect(needAnchor('approval:a1')).toBe('need-approval:a1');
  });
});
