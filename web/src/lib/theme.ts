// The light / dark / system switch. The choice is kept in this browser (localStorage), and the
// theme in force is the data-theme attribute on <html>, which styles.css reads. public/theme.js
// sets the same attribute before the first paint; this module keeps it right while the app runs.

export type ThemePref = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';

const KEY = 'onett-theme';
/** The page background in each theme (--bg in styles.css), for the browser's own bar. */
const THEME_COLOR: Record<Theme, string> = { light: '#f1f3f9', dark: '#090b11' };

// The choice made in this page while storage is blocked (private browsing, a locked-down
// browser): it holds until the page is reloaded.
let unsaved: ThemePref | undefined;

/** What the user chose; "system" when they chose nothing. */
export function themePref(): ThemePref {
  if (unsaved) return unsaved;
  try {
    const saved = window.localStorage.getItem(KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}

const systemDark = (): boolean => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;

export function resolveTheme(pref: ThemePref, dark: boolean): Theme {
  return pref === 'system' ? (dark ? 'dark' : 'light') : pref;
}

/** Puts the theme in force on the page. */
export function applyTheme(pref: ThemePref = themePref()): void {
  const theme = resolveTheme(pref, systemDark());
  document.documentElement.dataset.theme = theme;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = THEME_COLOR[theme];
}

/** Saves the choice in this browser and applies it. "system" clears the saved choice. */
export function setThemePref(pref: ThemePref): void {
  try {
    if (pref === 'system') window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, pref);
    unsaved = undefined;
  } catch {
    unsaved = pref;
  }
  applyTheme(pref);
}

/** Follows the system setting while the choice is "system". Returns a function that stops it. */
export function watchSystemTheme(): () => void {
  const query = window.matchMedia?.('(prefers-color-scheme: dark)');
  if (!query) return () => {};
  const onChange = () => applyTheme();
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}
