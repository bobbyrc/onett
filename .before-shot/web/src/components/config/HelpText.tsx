// Config help text with CLI flags and `backticked` spans set in the mono font. In the body font
// a double hyphen (`--flag`) reads as one long dash, so a flag copied from the page looked wrong.
import { Fragment } from 'react';

// A backticked span, or a bare flag such as --permission-mode.
const SPAN = /(`[^`]+`|(?<![\w-])--[a-z][a-z0-9-]*)/g;

/** Splits help text into plain and code pieces; odd indexes are code. */
export function helpPieces(text: string): string[] {
  return text.split(SPAN).map((p, i) => (i % 2 === 1 && p.startsWith('`') ? p.slice(1, -1) : p));
}

export function HelpText({ text }: { text: string }) {
  return (
    <>
      {helpPieces(text).map((p, i) =>
        i % 2 === 1 ? <code key={i}>{p}</code> : <Fragment key={i}>{p}</Fragment>,
      )}
    </>
  );
}
