# Round 2, direction 2: Pulse

**Open `index.html` in a browser.** It plays a 44-second scripted day and loops. The "Prototype
controls" box (bottom right) restarts it, changes speed and cuts the live connection.

## Concept

Onett tells you how things are, in a sentence, before it shows you anything else. The first
screen opens with one very large line: "All clear.", "One thing needs you.", "The line is
paused." The whole room agrees with the sentence: a slow field of light behind the page (drawn on
a canvas) is blue-green and calm when work moves by itself, amber when something waits for you,
red and faster when something failed, and grey and still when the line is paused.

- **What is onett doing?** "In motion": one card per task, each with its own nine-dot journey
  (Queued to Live) that fills as the task advances, and "Just happened": the last four events as
  labelled chips, newest next to a beating "now" dot.
- **What needs me?** The headline, and a stacked deck of cards on the right. Only the top card is
  active; the ones behind show as coloured edges, so you see how many are left.
- **What do I click?** The one filled button on the top card. Handle it and the card flies off,
  the next one comes forward, and the headline counts down to "All clear."

It is the same layout on a phone: sentence, numbers, deck, then the tasks.

## State to effect

Every state has a colour, a shape and words. Colours mean the same as in Line: blue = moving by
itself, green = passed, amber = waiting for you, red = stopped or failed, grey = not started or
paused.

| State or event | What you see | Motion | With reduced motion |
|---|---|---|---|
| Task queued | a row in "Up next" with a grey ring | row rises in | appears |
| Agent running | card label "Agent run" with a spinner; second dot of its journey enlarged; last output line on the card | spinner turns; the journey fills up to the current dot | static mark; line jumps |
| Agent streaming (Chat) | text arrives with a block cursor; composer says "Orchestrator is working" | words fade in | no fade |
| Tool call running (Chat) | a row with tool name, command, spinner and timer; output opens under it | spinner, then a tick | static mark, then tick |
| PR open, CI, Review, Merge, Deploy | card label names the stage; the journey's current dot is large and named; a chip in "Just happened" ("Checks started", "Review passed") | the journey line grows to the next dot (520 ms); the chip slides in from the right; cards slide to their new order | all jump |
| Waiting on the owner | headline "One thing needs you."; amber room; amber-edged card on the deck with the reason and "Approve merge" | the top card has a slow breathing ring | still ring |
| Approved | chip "Approved by you"; the deck count drops | the card flies off, the next comes forward; the room cools back to blue | card disappears |
| Health check passed, shipped | card label "Live" with a tick, whole journey green, green border; "Shipped today" goes up | a burst of marks on the card; the number bumps; the card leaves after 3 s | number changes |
| Blocked by a denial | red-edged card on the deck with the denied command and "Retry task"; red chip "Agent denied"; red room | the "now" dot beats red | still |
| Health check failed | red chip; the card's journey turns red at Health check; red room moving faster | light speeds up | colour only |
| Rollback | chips "Rolling back", "Rolled back"; the journey empties back to Deploy; a deck card says the previous release is live and an incident task is queued | the journey line shrinks back | jumps |
| Line paused | headline "The line is paused."; amber "Line paused" in the header; grey room | the light stops moving; spinners freeze | same |
| Live connection lost | page turns grey; a bar says what onett knew and how long ago | the age counts up; held events play on reconnect | same |
| Hover and press | controls and cards lift on hover, sink on press (90 ms) | | colour change only |
| Theme switch | Light / Dark / System in the account menu, remembered in the browser | colours cross-fade | instant |

## Tokens

Fonts: Barlow for text and Barlow Condensed for the headline and numbers (both already in
`web/src/assets/fonts`), system monospace for output.

| | Light | Dark |
|---|---|---|
| `--bg` page | `#f4f5fa` | `#0b0c12` |
| `--surface` / `--surface-2` | `#ffffff` / `#f1f2f8` | `#161822` / `#1e212e` |
| `--line` hairline, `--field` control border | `#dfe2ee`, `#6f768f` | `#2b2f40`, `#777f9b` |
| `--strong` / `--text` / `--muted` | `#0c0e18` / `#20243a` / `#434963` | `#ffffff` / `#e6e8f2` / `#b3b9cc` |
| `--go` moving | `#2050d8` | `#7fb0ff` |
| `--good` passed | `#0c6b3a` | `#63e0a0` |
| `--warn` waiting for you | `#7e5000` | `#ffc65c` |
| `--bad` stopped | `#ad1f1f` | `#ff8c84` |
| `--idle` queued, paused | `#434963` | `#b3b9cc` |

- Type: 13, 14, 16, 20, 28 px and an 88 px headline (smaller on a phone). Spacing: 4, 8, 12, 16,
  24, 32, 48. Radius: 10, 16, 28 and pill.
- Motion durations: `--d-press` 90 ms, `--d-enter` 420 ms (a card or word arrives), `--d-move`
  520 ms (a card slides, a journey fills), `--d-leave` 380 ms (a handled card flies off),
  `--d-mood` 1,600 ms (the room changes colour).
- Easings: the same three as Line (`--e-out`, `--e-spring`, `--e-travel`).

## What it costs to build

No new package and no new font. It uses CSS animations, the Web Animations API, View Transitions
and one `<canvas>`.

- **New code:** the backdrop (about 40 lines of canvas drawing; it holds still under reduced
  motion and when the line is paused, and the browser stops it when the tab is hidden), the deck,
  and the journey rail.
- **Data:** all of it exists in the API. Like Line, it needs the tested function that maps a task
  to a stage, plus one that turns the factory's state into the headline sentence.
- **Risk:** the backdrop sits behind text, so contrast must be measured against it, not against a
  flat colour. Measured here at the backdrop's strongest point: every text colour is at least
  4.6:1 in light and 6.0:1 in dark. A canvas that repaints all the time costs battery; it is
  drawn at low resolution and blurred to keep that small, but it was only measured on a desktop.
- **Weaker than Line at:** showing many tasks at once and comparing where they are. Each card has
  its own journey, so you read cards one by one.
- **Not in the prototype:** Work, Operations and Settings (they show "Not in this prototype").
