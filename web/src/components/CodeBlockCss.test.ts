// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Colours live in tokens so contrast is measured in one place; sizes and radii are the app's.
describe('CodeBlock.css', () => {
  it('has no hard-coded colours; it reads --chat-* aliases and the app\'s size and radius tokens', () => {
    const css = readFileSync(new URL('./CodeBlock.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g) ?? []).toEqual([]);
    expect(css.match(/var\(--(?!chat-|text-(xs|sm|md)\b|r-(sm|md)\b)[\w-]+/g) ?? []).toEqual([]);
  });
});
