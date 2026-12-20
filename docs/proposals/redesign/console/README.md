# Direction C: Console

An operator's console: an icon rail, a list on the left, the selected item on the right, and a
status bar along the bottom that always shows the line. Text is the system font, data is
monospace, and rows are as tight as the guidelines allow. It is drawn for dark first; light is a
full peer and the page still follows the system setting.

Pages: [overview](overview.html), [tasks](tasks.html), [chat](chat.html), [config](config.html).
Screenshots: `../shots/console-*.png`.

## Tokens

All in `mock.css` under `:root`; dark values in the `prefers-color-scheme: dark` block.

| Role | Token | Light | Dark |
|---|---|---|---|
| Chrome: rail, tab row, status bar | `--chrome` | `#e6e9ee` | `#0a0c0f` |
| List pane | `--pane` | `#f1f3f6` | `#101318` |
| Detail pane (page) | `--bg` | `#fbfcfd` | `#15181e` |
| Well: code and tool output | `--well` | `#eef0f4` | `#0c0e12` |
| Hover | `--hover` | `#e2e6ec` | `#1f242c` |
| Hairline (decoration only) | `--border` | `#d0d5dd` | `#2b313b` |
| Control outline (3:1) | `--field` | `#747d8b` | `#6f7987` |
| Text: strong, body, muted | `--strong`, `--text`, `--muted` | `#0f1216`, `#262b33`, `#545d6a` | `#f1f4f8`, `#d3d8e0`, `#98a2b0` |
| Accent: selection, focus, primary button | `--accent`, `--accent-soft` | `#0a6577`, `#d8ecf0` | `#5cc8dc`, `#12333b` |
| Status: danger, warning, success | `--danger`, `--warning`, `--success` | `#b0231f`, `#7d5300`, `#17703a` | `#ff8078`, `#e6b445`, `#5cd27a` |

There is no "info" colour: in review, deploying and queued are neutral, so only blocked, needs
you and running are coloured.

| Thing | Values |
|---|---|
| Type | the system's own sans and monospace; no font files. Sizes 12, 13, 14, 16px. Body 13px at 1.45; chat prose 14px; labels, numbers, times and status in monospace |
| Spacing | 4, 8, 12, 16, 24, 32px |
| Radius | 2px small parts, 4px controls; panes and tables are square |
| Rows and controls | 28px; 44px controls on a phone |
| Elevation | none: panes are told apart by three surface tones and hairlines |
| Motion | hover 70ms linear; menus 120ms; nothing slides; off under `prefers-reduced-motion` |

## Density

The densest. Overview shows the three items that need the owner, three running tasks and four
projects in the list, with the first item's full detail beside it. Tasks shows all 13 tasks in
nine columns and a preview of the selected one. Only the panes scroll; the window does not.

## Status without colour

An upper-case monospace tag with a shape in front: square `BLOCKED`, triangle `NEEDS APPROVAL`,
filled circle `RUNNING`, ring with a dot `IN REVIEW`, empty ring `QUEUED`. The selected row has a
teal bar on its left edge as well as a tint. Risk is a word with one to three bars.

## Navigation

A 72px rail with five sections, each an icon with its label under it. A section's pages are tabs
in a row above the panes. Every page is a list and a detail: the queue and the selected item, the
task table and a preview, the conversations and the thread, the config sections and the form. On a
phone the rail becomes a bottom bar, the status bar moves to the top, and one pane shows at a
time.

## Trade-offs

- The largest change: every page becomes list and detail, which is new behaviour (what is
  selected, where the selection lives in the URL, what a phone shows first), not only a new look.
- Ten of the 15 pages are two clicks away.
- Upper-case monospace tags and 13px text are harder to read for long; this suits an operator,
  less so a visitor.
- No font files and no shadows: the lightest to load and draw, but text looks different on each
  operating system.
- Acting on an item without leaving the list is the fastest of the three for clearing a queue.
