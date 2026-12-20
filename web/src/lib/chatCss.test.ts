// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Chat surfaces read the app's settled tokens (docs/design/redesign.md, "Tokens") or their --chat-*
// aliases, never a raw colour and never a name from before the redesign, so contrast is measured in
// one place (chatContrast.test.ts) and Chat cannot drift into a second visual system.
// The Terminal view is cut out by markers.
const files = [
  '../pages/Chat.css',
  '../components/Transcript.css',
  '../components/CopyButton.css',
  '../components/ToolRun.css',
  '../components/ActivityLine.css',
  '../components/ChatState.css',
  '../components/CodeBlock.css',
  '../components/Composer.css',
  '../components/MessageRail.css',
];

// docs/design/redesign.md, "Names from before the redesign": new CSS does not use these.
const LEGACY = [
  'panel', 'panel-2', 'input', 'border', 'rule', 'board', 'board-2', 'board-3', 'board-text', 'board-muted', 'board-rule',
  'lamp-run', 'lamp-call', 'lamp-stop', 'lamp-done', 'lamp-off', 'lamp-off-light', 'ok', 'run', 'call', 'danger', 'info',
  'review', 'accent', 'accent-ink', 'link', 'font-cond', 'radius-card', 'radius-control', 'radius-pill', 'switch', 'topbar-h',
];
// The settled tokens, plus the two custom properties chat sets itself (--tone comes from the .tone-* classes).
const SETTLED =
  /^(chat-[\w-]+|composer-inset|sheet-bg|tone|bg|surface|surface-2|line|field|strong|text|muted|go|good|warn|bad|idle|on-go|focus|scrim|font|mono|text-(xs|sm|md|lg|xl)|s[1-7]|r-(sm|md|lg|pill)|shadow|shadow-overlay|z-(sticky|top|menu|modal)|d-(press|exit|enter|move|say|mood)|e-(out|spring|travel))$/;
// Files this stream restyled: they also hold no raw text size and no raw duration.
const RESTYLED = new Set(['Chat.css', 'Transcript.css', 'ToolRun.css', 'ActivityLine.css', 'ChatState.css', 'Composer.css', 'MessageRail.css']);

const strip = (src: string): string =>
  src
    .replace(/\/\* terminal-view:start \*\/[\s\S]*?\/\* terminal-view:end \*\//g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');

describe('chat CSS token guard', () => {
  it('keeps the terminal markers paired in Transcript.css', () => {
    const css = readFileSync(new URL('../components/Transcript.css', import.meta.url), 'utf8');
    expect(css.match(/terminal-view:start/g)?.length).toBe(1);
    expect(css.match(/terminal-view:end/g)?.length).toBe(1);
    expect(css.indexOf('terminal-view:start')).toBeLessThan(css.indexOf('terminal-view:end'));
  });
  for (const f of files) {
    const name = f.split('/').pop() as string;
    it(`${name} has no raw colour and reads only settled tokens`, () => {
      const css = strip(readFileSync(new URL(f, import.meta.url), 'utf8'));
      expect(css.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g) ?? []).toEqual([]);
      const used = [...css.matchAll(/var\(--([\w-]+)/g)].map((m) => m[1]);
      expect(used.filter((v) => LEGACY.includes(v))).toEqual([]);
      expect(used.filter((v) => !SETTLED.test(v))).toEqual([]);
    });
    if (RESTYLED.has(name)) {
      it(`${name} takes text sizes and durations from tokens`, () => {
        const css = strip(readFileSync(new URL(f, import.meta.url), 'utf8'));
        expect(css.match(/font-size:\s*[\d.]+(px|rem|em)/g) ?? []).toEqual([]);
        expect(css.match(/(?<![\w.-])\d*\.?\d+m?s\b/g) ?? []).toEqual([]);
      });
    }
  }

  describe('chat-tokens.css contract', () => {
    const tokens = readFileSync(new URL('../chat-tokens.css', import.meta.url), 'utf8');
    const decl = (name: string): string[] =>
      [...tokens.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(new RegExp(`${name}:\\s*([^;]+);`, 'g'))].map((m) =>
        m[1].trim().replace(/\s+/g, ' '),
      );

    // Since the redesign the whole app is set in Geist, so chat reads the app's fonts and
    // styles.css loads the files.
    const app = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
    it('sets chat in the app fonts, which are Geist and a mono stack', () => {
      expect(decl('--chat-font')).toEqual(['var(--font)']);
      expect(decl('--chat-font-mono')).toEqual(['var(--mono)']);
      expect(app).toMatch(/--font: 'Geist', /);
      expect(app).not.toMatch(/Barlow/);
    });
    it('self-hosts Geist at 400, 500 and 600 with font-display: swap', () => {
      for (const w of [400, 500, 600]) {
        expect(app).toContain(`./assets/fonts/Geist-${w}.woff2`);
        expect(existsSync(new URL(`../assets/fonts/Geist-${w}.woff2`, import.meta.url))).toBe(true);
      }
      expect(app.match(/font-display: swap/g)?.length).toBe(3);
      expect(existsSync(new URL('../assets/fonts/OFL-Geist.txt', import.meta.url))).toBe(true);
    });
    it('uses Orca radius scale', () => {
      expect(decl('--chat-radius')).toEqual(['0.625rem']);
      expect(decl('--chat-radius-sm')).toEqual(['calc(var(--chat-radius) * 0.6)']);
      expect(decl('--chat-radius-md')).toEqual(['calc(var(--chat-radius) * 0.8)']);
      expect(decl('--chat-radius-lg')).toEqual(['var(--chat-radius)']);
      expect(decl('--chat-radius-xl')).toEqual(['calc(var(--chat-radius) * 1.4)']);
    });
    it('keeps the reading column and drops the composer shadow', () => {
      expect(decl('--chat-max-width')).toEqual(['46rem']);
      expect(decl('--chat-shadow-composer')).toEqual(['none']);
    });
    it('defines the derived surfaces as mixes of onett tokens, with Orca percentages', () => {
      const light: Record<string, string> = {
        '--chat-user-bg': 'color-mix(in srgb, var(--text) 4%, var(--bg))',
        '--chat-user-border': 'color-mix(in srgb, var(--text) 7%, transparent)',
        '--chat-code-bg': 'color-mix(in srgb, var(--text) 2%, var(--bg))',
        '--chat-inline-code-bg': 'color-mix(in srgb, var(--text) 4%, var(--bg))',
        '--chat-inline-code-border': 'color-mix(in srgb, var(--text) 9%, transparent)',
        '--chat-composer-border': 'color-mix(in srgb, var(--text) 11%, transparent)',
      };
      for (const [k, v] of Object.entries(light)) expect(decl(k)[0], k).toBe(v);
      // dark block: Orca's dark percentages, over the same onett tokens
      for (const k of Object.keys(light)) {
        expect(decl(k).length, `${k} has a dark override`).toBe(2);
        expect(decl(k)[1], k).toMatch(/^color-mix\(in srgb, var\(--text\) [\d.]+%, (var\(--bg\)|transparent)\)$/);
      }
    });
    it('holds no colour of its own: every one is an app token or a mix of app tokens', () => {
      expect(tokens.replace(/\/\*[\s\S]*?\*\//g, '').match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/g) ?? []).toEqual([]);
    });
    it('references onett app tokens for the palette instead of repeating hex', () => {
      const ref: Record<string, string> = {
        '--chat-bg': 'var(--bg)',
        '--chat-surface': 'var(--surface)',
        '--chat-fg': 'var(--text)',
        '--chat-fg-strong': 'var(--strong)',
        '--chat-fg-faint': 'var(--muted)',
        '--chat-user-fg': 'var(--strong)',
        '--chat-border': 'var(--line)',
        '--chat-field-border': 'var(--field)',
        '--chat-focus-ring': 'var(--go)',
        '--chat-composer-border-focus': 'var(--muted)',
        '--chat-accent': 'var(--go)',
        '--chat-warning': 'var(--warn)',
        '--chat-danger': 'var(--bad)',
      };
      for (const [k, v] of Object.entries(ref)) expect(decl(k), k).toEqual([v]);
    });
  });
});
