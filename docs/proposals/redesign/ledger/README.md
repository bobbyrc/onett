# Direction A: Ledger

A quiet, dense tool: a pale grouped sidebar, one list of what needs you, and tables for everything
you scan. Chrome is nearly colourless, so the only colour on a normal screen is one indigo accent
and the status shapes.

Pages: [overview](overview.html), [tasks](tasks.html), [chat](chat.html), [config](config.html).
Screenshots: `../shots/ledger-*.png`.

## Tokens

All in `mock.css` under `:root`; dark values in the `prefers-color-scheme: dark` block.

| Role | Token | Light | Dark |
|---|---|---|---|
| Page | `--bg` | `#ffffff` | `#131417` |
| Sunken: sidebar, table group rows, code | `--sunken` | `#f5f6f8` | `#0e0f12` |
| Raised: menus, save bar | `--raised` | `#ffffff` | `#1c1e23` |
| Hover and current row | `--hover` | `#eceef2` | `#24272e` |
| Hairline (decoration only) | `--border` | `#dcdfe5` | `#2d3139` |
| Control outline (3:1) | `--field` | `#7b8391` | `#727a88` |
| Text: strong, body, muted | `--strong`, `--text`, `--muted` | `#101216`, `#24272e`, `#5a616e` | `#f2f3f6`, `#d9dce3`, `#a0a7b4` |
| Accent: primary button, links, current item, focus | `--accent` | `#3a4bd1` | `#95a1ff` |
| Status: danger, warning, success, info | `--danger`, `--warning`, `--success`, `--info` | `#b3251b`, `#8a5a00`, `#17703f`, `#2455b8` | `#ff8a80`, `#f0b849`, `#5fd08b`, `#8fb4ff` |

| Thing | Values |
|---|---|
| Type | Geist 400 / 500 / 600; monospace is the system's. Sizes 12, 13, 14, 16, 20px. Body 14px at 1.45; tables and navigation 13px; chat prose 14px at 1.6 |
| Spacing | 4, 8, 12, 16, 24, 32, 48px |
| Radius | 4px small parts, 6px controls, 10px containers and the chat bubble |
| Rows and controls | 32px; 28px navigation rows; 44px controls on a phone |
| Elevation | none, except one shadow on the save bar |
| Motion | hover 100ms ease-out; menus 160ms; dialogs and drawers 240ms; off under `prefers-reduced-motion` |

## Density

Compact. A 1440 x 900 window shows all three items that need the owner with their reasons and
buttons, or all 13 active tasks with eight columns. Content is capped at 1280px.

## Status without colour

A shape and a word, always together: square "Blocked", triangle "Needs approval", filled circle
"Running", ring with a dot "In review", empty ring "Queued", tick for a finished tool call. Colour
sits on the shape only; the word stays in the text colour, heavier when it is abnormal. Risk is a
word with one to three bars. A changed config field says "Changed from 20.00"; an invalid one has
a red outline, a square and a sentence saying how to fix it.

## Navigation

A 224px sidebar lists all 15 pages in four groups: Overview and Chat on top, then Work,
Operations and Settings. The line's state and the Pause button sit at its foot. Under 760px it
becomes a top bar with a count of what needs you and a labelled Menu button.

## Trade-offs

- The least distinctive of the three: it resembles other dense tools.
- 13px table text is small; there is no comfortable mode in this proposal.
- A phone hides the navigation behind Menu, as today.
- The fewest structural changes: the shell keeps today's rail and main area, and Chat keeps its
  font and scale.
