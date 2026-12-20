// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, resolveTheme, setThemePref, themePref } from './theme';

// Vitest runs from web/, and under jsdom import.meta.url is not a file URL.
const bootScript = readFileSync('public/theme.js', 'utf8');
const systemIs = (dark: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: dark && query.includes('dark'), addEventListener() {}, removeEventListener() {} }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // Each case starts with nothing saved, so "no choice" really is an absent key.
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe('theme', () => {
  it('follows the system until the user chooses', () => {
    expect(themePref()).toBe('system');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('remembers the choice in the browser, and "system" forgets it', () => {
    systemIs(false);
    setThemePref('dark');
    expect(themePref()).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    setThemePref('system');
    expect(window.localStorage.getItem('onett-theme')).toBeNull();
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('keeps a choice for the page when storage is blocked, through a system change', () => {
    systemIs(true);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    setThemePref('light');
    expect(themePref()).toBe('light');
    applyTheme(); // what the system-change listener does
    expect(document.documentElement.dataset.theme).toBe('light');
    vi.restoreAllMocks();
    setThemePref('system');
    expect(themePref()).toBe('system');
  });

  it('ignores a saved value it does not know', () => {
    window.localStorage.setItem('onett-theme', 'sepia');
    expect(themePref()).toBe('system');
  });

  // public/theme.js runs before the app, so it cannot import this module. It must reach the same
  // answer for every choice and system setting, or the page would change theme as the app starts.
  for (const saved of [null, 'light', 'dark', 'sepia']) {
    for (const dark of [false, true]) {
      it(`the first-paint script agrees with the app (saved: ${saved}, system dark: ${dark})`, () => {
        systemIs(dark);
        if (saved) window.localStorage.setItem('onett-theme', saved);
        const meta = document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'theme-color' }));
        new Function(bootScript)();
        const booted = [document.documentElement.dataset.theme, meta.content];
        delete document.documentElement.dataset.theme;
        applyTheme();
        expect([document.documentElement.dataset.theme, meta.content]).toEqual(booted);
        expect(booted[0]).toBe(saved === 'light' || saved === 'dark' ? saved : dark ? 'dark' : 'light');
        meta.remove();
      });
    }
  }
});
