# Direction B: Workbench

Paper and ink: warm off-white surfaces, black primary buttons, and no brand colour at all, so
every colour on the screen is a status. Five sections run across the top, and each page is a few
roomy cards you read top to bottom.

Pages: [overview](overview.html), [tasks](tasks.html), [chat](chat.html), [config](config.html).
Screenshots: `../shots/workbench-*.png`.

## Tokens

All in `mock.css` under `:root`; dark values in the `prefers-color-scheme: dark` block.

| Role | Token | Light | Dark |
|---|---|---|---|
| Page (the desk) | `--bg` | `#f3f0e9` | `#171512` |
| Card | `--card` | `#fffdf9` | `#221f1a` |
| Sunken: code, bubbles, wells | `--sunken` | `#ebe7dc` | `#100f0c` |
| Hover | `--hover` | `#e6e1d4` | `#2e2a23` |
| Hairline (decoration only) | `--border` | `#d9d3c5` | `#3b362c` |
| Control outline (3:1) | `--field` | `#827a69` | `#857d6d` |
| Text: strong, body, muted | `--strong`, `--text`, `--muted` | `#1c1a15`, `#2e2b24`, `#5e594d` | `#f4efe4`, `#dcd6c9`, `#ada594` |
| Accent: primary button, current tab (ink) | `--accent` | `#1c1a15` | `#f4efe4` |
| Status text: danger, warning, success, info | `--danger`, `--warning`, `--success`, `--info` | `#a8231a`, `#7d5200`, `#1c6b40`, `#23529e` | `#ff9086`, `#f2bd4b`, `#71d49b`, `#9fbdf5` |
| Status tint behind a pill | `--danger-soft` and so on | `#f8e1dd`, `#f6e7c3`, `#dcecdf`, `#dfe7f4` | `#40201c`, `#3a2e10`, `#1a3324`, `#1e2b44` |

| Thing | Values |
|---|---|
| Type | Barlow 400 / 500 / 600, sentence case; no condensed face and no upper-case labels. Sizes 13, 14, 16, 19, 24, 32px. Body 16px at 1.5 |
| Spacing | 4, 8, 12, 16, 24, 32, 48, 64px |
| Radius | 6px small parts, 8px controls, 12px cards, full for pills |
| Rows and controls | 40px controls, 44px on a phone; list rows are two lines, about 78px |
| Elevation | cards lift off the desk with a soft shadow in light, a hairline in dark |
| Motion | hover 120ms ease-out; menus 200ms; dialogs and drawers 280ms; off under `prefers-reduced-motion` |

## Density

Comfortable. The three items that need the owner fill the first screen of Overview, each with
room for its reason and large buttons; projects and activity are below the fold. Tasks shows five of 13 per screen. Content is capped
at 1120px and centred.

## Status without colour

A pill holding a shape and a word, tinted in the status colour: square "Blocked", triangle "Needs
approval", filled circle "Running", ring with a dot "In review", empty ring "Queued". A card that
needs the owner also has a coloured left edge. Risk is a word with one to three bars; "High" is
red and bold. Links are underlined, because there is no link colour.

## Navigation

A top bar with five sections: Overview, Work, Chat, Operations, Settings. A section with several
pages shows them as tabs in a second row (Work: Tasks, Approvals, Goals, Projects). The line's
state and Pause are at the top right on every page. On a phone the five sections move to a bottom
bar with an icon and a label each.

## Trade-offs

- The fewest items per screen: about 40% of what Ledger shows. Good for three items, tiring for
  forty.
- Ten of the 15 pages are two clicks away, and hidden until their section is open.
- No accent colour means the primary button is black; some will find it stark.
- The best of the three on a phone: thumb-reach navigation and large targets.
- Keeps Barlow, so the app's type is familiar, but Chat changes font and grows from 14px to 16px.
