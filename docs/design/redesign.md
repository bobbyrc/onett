# Web UI redesign: the settled design

This is the design every page of the web UI follows. It was chosen by the owner after three
rounds of prototypes (`docs/proposals/redesign/README.md` is the record). The foundation is built:
tokens, theme switch, shell, navigation and shared components are in `web/src/styles.css` and
`web/src/components/`. Each page is then restyled by the stream that owns it. If you are restyling
a page, this file should answer your questions; where it does not, ask before inventing.

Reference prototypes (open `index.html` in a browser; they play a scripted day):

- `docs/proposals/redesign/round3/inbox/`: the home screen and how the product is organised.
- `docs/proposals/redesign/round2/line/`: the look, and the full track of stages that the home
  screen's stage strip opens into.
- `docs/proposals/redesign/round3/kit.css`: the look as one stylesheet. `web/src/styles.css` is its
  production form; where the two differ, `styles.css` wins.

## Direction

**Inbox, in Line's look.** onett runs by itself, so the first thing its owner needs is the short
list of things that wait for them, each one decidable where it is shown, with the evidence beside
the buttons. Everything else (what is moving by itself, where each task is, what shipped) sits
around that list and stays quiet while it is normal. The look is calm and light: one typeface
(Geist), a pale ground with white rounded surfaces, hairlines instead of boxes, one blue for
"moving by itself", and colour kept for state. Motion is used only to show that something
changed and where it went.

Three rules decide most questions:

1. **Tell the truth about state.** Unknown is not empty and not green. Stale data says how old
   it is. A missing value reads "not available".
2. **One thing stands out per screen**, and it is the thing the owner must act on.
3. **Colour never works alone.** Every state has a colour, a shape and words.

## Tokens

All tokens are CSS custom properties on `:root` in `web/src/styles.css`. Use them for every
colour, size, space, radius, shadow and duration; do not write a raw value in page CSS. Chat's
`--chat-*` names (`web/src/chat-tokens.css`) are aliases of these, kept so Chat's CSS and its
tests did not have to be renamed.

### Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#f1f3f9` | `#090b11` | the page ground |
| `--surface` | `#ffffff` | `#11141d` | cards, tables, fields, menus, dialogs |
| `--surface-2` | `#f6f7fb` | `#181c28` | hover, code, an inset area on a surface |
| `--line` | `#dadfeb` | `#272c3c` | hairlines; decoration, never the only sign of a boundary |
| `--field` | `#717990` | `#737c96` | the outline of a control you type in or press (3:1 on ground and surface) |
| `--strong` | `#0b0e17` | `#ffffff` | headings, the value in a label/value pair |
| `--text` | `#1f2333` | `#e3e7f1` | body text |
| `--muted` | `#545c74` | `#a3abc0` | secondary text, labels |
| `--go` | `#1d5cd1` | `#72b7ff` | moving by itself: running, in review, deploying; links; the primary button |
| `--good` | `#0f6f3c` | `#5fe09a` | passed, merged, shipped, healthy |
| `--warn` | `#855600` | `#ffc355` | waiting for you |
| `--bad` | `#b0241c` | `#ff877e` | blocked, failed, rolled back |
| `--idle` | `#545c74` | `#a3abc0` | queued, paused, cancelled, off |
| `--on-go` | `#ffffff` | `#06121f` | text on a filled tone (primary button, high-risk badge) |
| `--focus` | `--go` | `--go` | the focus ring |
| `--scrim` | black 50% | black 60% | behind a dialog |

Every tone is readable as text (4.5:1) on `--bg`, `--surface` and `--surface-2` in both themes
(`web/src/lib/chatContrast.test.ts` measures the Chat aliases). A tinted background is the tone
mixed into the surface: `color-mix(in srgb, var(--bad) 12%, var(--surface))`. Code colours are
`--syntax-keyword`, `-string`, `-comment`, `-number`, `-function`, `-type`, `-meta`.

A tone-coloured element sets `--tone` (the `.tone-*` classes do) and draws with `var(--tone)`, so
one rule serves every state.

### Type

Geist (weights 400, 500, 600; self-hosted in `web/src/assets/fonts/`, SIL OFL) for everything;
the system monospace (`--mono`) for logs, IDs, SHAs, commands and config only.

| Token | Size | Use |
|---|---|---|
| `--text-xs` | 12px | labels, table headers, counts. The floor: nothing smaller |
| `--text-sm` | 13px | secondary text, controls, table cells |
| `--text-md` | 15px | body |
| `--text-lg` | 18px | section headings (`h2`), dialog titles |
| `--text-xl` | 24px | the page title (`h1`) |
| `--text-hero` | 36px | the home screen's one sentence, and nothing else |

Two weights carry the hierarchy: 400 for text, 600 for headings and the thing that matters; 500
for controls. Sentence case everywhere; no all-caps labels in new work. Numbers in columns and
counts use `font-variant-numeric: tabular-nums`. On a phone, inputs are 16px so iOS does not zoom.

### Space, radius, elevation

| Token | Value | | Token | Value | Use |
|---|---|---|---|---|---|
| `--s1` | 4px | | `--r-sm` | 8px | fields, small controls, code |
| `--s2` | 8px | | `--r-md` | 12px | cards, tables, callouts |
| `--s3` | 12px | | `--r-lg` | 20px | dialogs, large panels |
| `--s4` | 16px | | `--r-pill` | 999px | buttons, pills, chips, badges |
| `--s5` | 24px | | | | |
| `--s6` | 32px | | | | |
| `--s7` | 48px | | | | |

Less space inside a group than between groups. A child's radius is never larger than its
parent's.

The page is flat. A surface is told from the ground by its colour and a `--line` hairline. Two
shadows exist: `--shadow` for something raised off the page (use rarely), and `--shadow-overlay`
for menus and dialogs. Layers: `--z-sticky` 5 (a sticky bar inside a page), `--z-top` 10 (top bar,
tab bar), `--z-menu` 20, `--z-modal` 30, `--z-skip` 40.

### Motion

| Token | Value | Use |
|---|---|---|
| `--d-press` | 90ms | hover and press |
| `--d-exit` | 160ms | something leaves |
| `--d-enter` | 320ms | something appears |
| `--d-card` | 420ms | a card or a queue row arrives (`card-in`), or slides to its new place |
| `--d-move` | 720ms | something travels to its next place |
| `--d-say` | 2400ms | a caption says what happened, then leaves |
| `--d-mood` | 800ms | a large area changes colour (connection lost, paused) |
| `--e-out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | the default: fast start, soft landing |
| `--e-spring` | `cubic-bezier(0.34, 1.56, 0.64, 1)` | a small overshoot: a stamp, a count bump |
| `--e-travel` | `cubic-bezier(0.6, 0, 0.2, 1)` | travel between two places |

Animate `transform` and `opacity` only, never `transition: all`. The more often something
happens, the less it moves.

Four utilities in `styles.css` cover most needs; use them before writing a keyframe:

| Class | What it does | With reduced motion |
|---|---|---|
| `.fx-enter` | rises 8px and fades in over `--d-enter` | fades in, no travel |
| `.fx-leave` | lifts 6px and fades out over `--d-exit` | fades out, no travel |
| `.fx-attention` | a ring in the element's `--tone` ripples out twice | a still 2px ring for `--d-say` |
| `.fx-live` (and `.pulse`) | breathes: running work | still |

Anything you add must have a reduced-motion form inside
`@media (prefers-reduced-motion: reduce)`, and the state must still be readable from colour,
shape and words alone when nothing moves.

### Shell sizes

Pages that fill the window or stick under the top bar read these; do not hard-code the bar's
height.

| Token | Meaning |
|---|---|
| `--safe-top`, `--safe-bottom` | the phone's notch and home indicator (`env(safe-area-inset-*)`) |
| `--top-h` | the top bar: 60px, 56px on a phone, plus `--safe-top` |
| `--strip-h` | the strip that says the line is paused: 37px (52px on a phone) while it shows, else 0 |
| `--subnav-h` | the row of the section's pages: 45px, or 0 when the section has one page |
| `--tabbar-h` | the phone's bottom tab bar: 56px plus `--safe-bottom`; 0 on a wide screen |
| `--main-pad-top`, `--main-pad-bottom` | the page's own padding (32/48px; 16/24px on a phone) |
| `--shell-top` | where a sticky element sticks: `top: calc(var(--shell-top) + 16px)` |
| `--shell-bottom` | what a bar fixed to the bottom must clear |
| `--shell-offset` | everything the shell takes from the height: a one-screen page is `calc(100dvh - var(--shell-offset))` |

### Names from before the redesign

`styles.css` still defines the old names so pages that are not restyled yet keep working:
`--panel`, `--panel-2`, `--input`, `--border`, `--rule`, `--board`, `--board-2`, `--board-3`,
`--board-text`, `--board-muted`, `--board-rule`, `--lamp-run`, `--lamp-call`, `--lamp-stop`,
`--lamp-done`, `--lamp-off`, `--lamp-off-light`, `--ok`, `--run`, `--call`, `--danger`, `--info`,
`--review`, `--accent`, `--accent-ink`, `--link`, `--font-cond`, `--radius-card`,
`--radius-control`, `--radius-pill`, `--switch`, `--topbar-h`. The `--board*` colours stay dark in
both themes, because what was drawn on the old board assumed a dark ground.

New CSS does not use these. When you restyle a page, replace each one in that page's CSS with a
token from the tables above (`--panel` → `--surface`, `--border` → `--line`, `--lamp-stop` →
`--bad`, a dark `--board` block → a `--surface` card, `--font-cond` → nothing). When no file
reads a name any more, delete it from `styles.css`.

## State to effect

One vocabulary for the whole app. The tone names are the ones `web/src/lib/status.ts` returns
(`toneFor`, `riskTone`); the stylesheet turns a tone into a colour and a shape, so a page never
picks a status colour itself.

| Meaning | Tone (`status.ts`) | Colour | Shape | Statuses |
|---|---|---|---|---|
| Moving by itself | `info`, `review` | `--go` | round dot; breathes while an agent is running | task running, review, merged, deploying; run starting, running; deploy pending, deploying, verifying; goal active |
| Passed | `ok` | `--good` | tick | task done; run succeeded; deploy healthy; goal done; approval approved; low risk |
| Waiting for you | `accent`, `warn` | `--warn` | triangle | task awaiting_approval; approval pending; run interrupted, rate_limited; medium risk |
| Stopped | `danger` | `--bad` | square | task blocked, failed; run failed, stalled, timed_out, denied; deploy failed, rolled_back; goal blocked; approval rejected; high risk |
| Not started, or off | `muted` | `--idle` | ring | task queued, cancelled; run cancelled; goal paused; unrated risk |

Events, and what each looks like. "Moves" are for the home screen and the task page, which show
the stages; a list page shows only the resulting state.

| State or event | What you see | Motion | With reduced motion |
|---|---|---|---|
| Task queued | ring, "queued"; the Queued count goes up | the new row `.fx-enter`s | appears |
| Agent running | blue dot, "running"; the stage lit blue | the dot breathes (`.fx-live`) | still dot |
| A task moves on (PR, CI, review, merge, deploy, health check) | the stage word and the counts change | a mark travels from one stage to the next over `--d-move` with `--e-travel`; the target stage `.fx-attention`s once | counts and words change |
| Waiting for you | amber triangle; counted in the headline; first in the queue; its decision open with the evidence | the card `.fx-enter`s | shown at once |
| Decided (approved, rejected, retried, cancelled) | the card says what was decided; the row leaves the queue; the next decision opens | the row `.fx-leave`s, rows below close up | the card is replaced |
| Blocked by a denial, stalled, or setup failed | red square; first in the queue; the card says what was tried, why it stopped, and what each choice does | the row `.fx-attention`s once | still ring for `--d-say` |
| Health check failed, rollback | red square at Health check, then the task back at Deploy; a card with the reason, that the old release is live, and the next step | as a move, in `--bad`, right to left | counts and card change |
| Shipped | green tick; "Shipped today" goes up | the number bumps (`--e-spring`) | number changes |
| Nothing needs you | a tick and "Nothing needs you." | none | same |
| Line paused | "Paused" in the top bar with the Resume button; a strip under the bar says who paused it, since when, and "No new runs start." | everything that was moving stops | same |
| Connection lost | the top bar's light becomes an amber ring and "reconnecting…"; a page that shows live work says what onett knew and how long ago | none; the age counts up | same |
| Agent streaming, tool call (Chat) | text arrives; a tool row has a spinner and a timer, then a tick | the spinner turns | static "running" mark |
| Loading | a skeleton in the shape of the content, or "Loading…" after a second | none | same |
| Failed to load | what failed, in words, and "Try again"; the last good data stays, marked with its age | none | same |
| Hover, press | a control tints on hover and sinks 1px on press (`--d-press`) | | colour only |
| Theme switch | Light / Dark / System in the account menu | instant | instant |

## Navigation

Five sections in the top bar; a section with more than one page shows its pages in a row under
the bar. `web/src/lib/nav.ts` is the one list (`SECTIONS`), and a test checks that every route in
`App.tsx` is in it.

| Section | Pages (URL) | Count |
|---|---|---|
| Inbox | Inbox (`/`), Approvals (`/approvals`) | approvals waiting (amber) |
| Work | Tasks (`/tasks`), Goals (`/goals`), Runs (`/runs`), Projects (`/projects`) | blocked tasks (red) |
| Chat | Chat (`/chat`) | |
| Operations | Deploys (`/deploys`), Signals (`/signals`), Friction (`/friction`), Loops (`/loops`), Triggers (`/triggers`) | |
| Settings | Agents (`/agents`), Config (`/config`), Users (`/users`, owners only) | |

- Every URL from before the redesign still works. A detail page (`/tasks/<id>`, `/runs/<id>`,
  `/goals/<id>`, `/triggers/<id>`, `/chat/<id>`) lights its section and its list page.
- A section's link opens its first page.
- **Wide screen (760px and up):** a sticky top bar with the brand, the five sections, and on the
  right the connection light, the pause switch and the account button. Under 1040px the pause
  switch moves into the account menu to leave room for the sections.
- **Phone (under 760px):** the top bar keeps the brand, the connection light and the account
  button; the five sections are a tab bar fixed to the bottom edge, with the counts on the tabs'
  corners; the row of pages scrolls sideways if it must.
- The counts stay visible on every page, with screen-reader text ("1 blocked").
- The account menu holds the theme switch, the pause switch on narrow screens, Change password
  and Sign out.
- **The per-project lamp list is gone from the shell** (the owner's decision). The shell no
  longer shows one row per project. **The home screen must therefore show work grouped by
  project**: under "Moving by itself", and wherever a list mixes projects. This is a requirement
  on the `overview` stream, not an option.

## Shared components

All of these exist and are styled. Use them as they are; if a page needs a variant, add it to
`styles.css` in the foundation's style and say so in the PR, rather than a private copy.

- **Button** (`components/Button.tsx`, `.btn`): a pill, 36px high (44px on a phone). `primary`
  is filled `--go`: one per view, the action the screen exists for. `secondary` is outlined in
  `--field`. `danger` is outlined `--bad`; `danger-fill` is for the confirm step of a
  destructive action. `ghost` has no outline, for the least important action in a row. The
  label is a verb naming the outcome ("Approve merge", not "OK"). A busy button keeps its
  label. Do not disable a submit button without saying why next to it.
- **Text link button** (`.link-button`): for an action that reads as part of a sentence or a
  quiet secondary action. It has an invisible pad so the tap area is at least 24px high.
- **Field** (`components/Field.tsx`, `.field`): the label above the control, an optional hint
  under it linked with `aria-describedby`. Never a placeholder as the label. Controls are 36px
  high with a `--field` outline and `--r-sm` corners; focus is a 2px `--focus` ring.
  Validate when the field is left; the message goes beside the field and says how to fix it.
- **Select**: the native control, restyled (`appearance: none` and a drawn chevron) so it matches
  the fields in both themes.
- **Segmented control** (`.segmented`, the chosen button has `.on` and `aria-pressed`): for a
  choice between two or three. A quiet inset track with the chosen one raised on it; no accent
  colour.
- **Chip** (`.chip`, `.chip-on`): a filter that can be on or off, in a wrapping row
  (`.chip-row`).
- **Modal** (`components/Modal.tsx`): only for a decision that must block the page. Focus moves
  in, Tab stays inside, Escape or the "×" or the backdrop closes it, focus returns to what
  opened it. `--r-lg` corners, `--shadow-overlay`, over `--scrim`. On a phone it fills the
  width and scrolls inside.
- **Table** (`.table` in `.table-wrap`): for anything people find, compare or sort. Header in
  `--text-xs` `--muted`; rows divided by hairlines; numbers right-aligned in tabular figures; an
  empty cell is "—". Under 760px each row becomes a card of `label: value` lines (give each
  `td` a `data-label`).
- **StatusPill** (`components/StatusPill.tsx`): the shape, then the status in words, in a pill.
  Always use it for a status; never a bare coloured dot.
- **RiskBadge** (`components/RiskBadge.tsx`): low is outlined, medium is tinted amber, high is
  filled red, unrated is dashed and says "unrated" (policy treats unrated as high).
- **Callout** (`components/Callout.tsx`, `.callout`): a message inside the page that needs
  reading: a tinted `--r-md` box. Errors and warnings go in a callout next to what they are
  about, not in a toast.
- **Empty** (`components/Empty.tsx`, `.empty`): a dashed box with one muted line saying what
  would be here and what to do to get it. Every empty state offers a next step.
- **ErrorLine** (`components/ErrorLine.tsx`): a failed request, in `--bad`, with "Try again".
- **PageHeader** (`components/PageHeader.tsx`): the page's `h1` (it also names the browser tab)
  with the page's actions on the right; the primary action is the rightmost.
- **Menu** (`.menu`): a small raised panel under the control that opened it (`--shadow-overlay`,
  `--r-md`). Escape and a click outside close it; focus goes back to the control.
- **CopyButton**, **IdChip**: copy on click, say "Copied" for 1.5s. An ID shows its last 8
  characters in monospace.
- **Markdown** (`components/Markdown.tsx`): all agent text goes through it (it sanitises).
  Prose is at most about 70 characters wide. Code blocks have a header with the language, Copy
  and Wrap.
- **RelTime**: "3m ago" with the full time in `title`; absolute times in logs.
- **Cards** (`.card`): a `--surface` box with a hairline and `--r-md`. Do not nest cards, and do
  not put a list of things people compare into cards: that is a table.

## The home screen's evidence card

The card for a merge approval shows, above the buttons: why onett asks (the rules that raised the
risk), what changed (the summary and the files with their sizes), the checks, the reviewer agent's
verdict, and the commit the approval covers.

The files and the checks come from `GET /api/v1/tasks/{id}/change`, which a separate backend
change adds (PR 545). Its shape, as built:

```json
{
  "head_sha": "string",
  "files": [{ "path": "string", "additions": 0, "deletions": 0 }],
  "files_truncated": false,
  "checks": [{ "name": "string", "status": "passed | failed | running | skipped", "duration_ms": 0 }]
}
```

`files_truncated` is always there. `head_sha`, `files`, `checks` and a check's `duration_ms` are
optional. The types `TaskChange`, `TaskChangeFile` and `TaskCheck` are in `web/src/types.ts` on
that PR; do not add them yourself.

The card must work with and without this data, since the route may not be deployed where the UI
runs. What each case means, and what the card says:

| What comes back | Meaning | The card shows |
|---|---|---|
| `files` or `checks` missing | unknown | "not available" for that part. Never blank, never a tick |
| the request fails, or the route is not there yet | unknown | "not available" for both parts |
| only `files_truncated: false` | the task is not in review or awaiting approval: the data exists only in those two states | "not available" |
| `files_truncated: true` | the list was cut at 200 files | the files it has, and that there are more |
| `checks: []` | the code host lists none. Right after a push this can also mean GitHub has not registered them yet | "No checks reported". Never worded or drawn as a pass |
| a check `running` or `skipped` | as it says | its own mark and word; neither counts as passed |

Checks also go missing (unknown) when the reading is older than three passes of the shepherd,
the loop that watches each PR: a paused project is one way that happens. So "not available" can
appear on a task that showed checks a minute ago, and the card must not keep showing the old ones
as current.

## Fidelity pass

A later pass set the built pages beside the prototypes scene by scene and closed the gaps. What
it settled, beyond values:

- **One line-state item** in the top bar ("Line running", "Line paused", "Offline") replaces the
  separate live dot and pause label; the button says "Pause the line" or "Resume the line".
- **`--mood`** (a registered colour property on `.app`, set from `data-mood`) colours the brand
  mark's lit segment and the line's dashes, and `--glow` sets how strong the open track's glow is.
- **The connection banner** is the shell's, on every page, not the Inbox's.
- **The home page's first screen is the prototype's**: headline and new-work bar, the nine-stage
  strip, the queue with "Moving by itself" as compact rows, the open decision. The app's own
  pieces (the track toggle, setup strip, Orchestrator, Activity) sit below it. A live run's card
  and its Cancel moved to the task's page.
- **The task page opens as the prototype does**: back, state pill, title, decision, journey,
  Story beside Agent output; the facts, runs and actions follow.
- **Page changes** use the browser's View Transitions API (no package): old page out in 160ms,
  new page in over 260ms, a task's title growing from the clicked row in 420ms; off under
  reduced motion, and the route never waits for the animation.
- **A rolled-back task stops at Deploy** in the journey, as it does on the track, and its page
  shows the same card as the Inbox.
- **Kept from the app** where it carries more than the prototype: the row of a section's pages
  and the counts on links; five phone tabs (with the prototype's icons); underlined links; 44px
  touch targets; the note field and the PR link on an approval; wording that describes what
  onett really does; the Chat page's list of conversations and its composer controls.

## Deliberately out

- **A rollback has no "Acknowledge" button.** A rollback shows its reason and the next step;
  nothing waits on the owner, and the redesign adds no new behaviour.
- **No per-project list in the shell** (see Navigation).
- **No colour cross-fade on theme switch**: it changes at once.
- **No new packages and no API changes** for the redesign, apart from the evidence route above.

## Frozen for the page streams

Page streams restyle their own page CSS and components. They do not change:

- the tokens and their values, the `.tone-*` and `.fx-*` classes, and the shell-size tokens;
- `web/src/styles.css` and `web/src/chat-tokens.css` beyond deleting an old name that nothing
  reads any more (anything else: ask the foundation's owner);
- the shell (`Shell.tsx`, `AccountPanel.tsx`, `lib/nav.ts`, `lib/theme.ts`, `public/theme.js`),
  the sections and where each page lives;
- every route and URL;
- the tone names and the status-to-tone map in `lib/status.ts`;
- the markup and behaviour of the shared components listed above;
- the theme mechanism: `data-theme="light|dark"` on `<html>`, and dark values only under
  `:root[data-theme='dark']`. Do not write `@media (prefers-color-scheme: dark)` in CSS: a
  person who chose Light on a dark system would get a mix of the two.

## Checks for a restyled page

- Look at it in a real browser in light and dark, at desktop and phone width (`npm run shots`,
  `docs/ui.md`), with long text, an error showing, and no data.
- No sideways scrolling at 320px. Tab through it; the focus ring is always visible. Once more
  with reduced motion.
- No raw colour, size or duration in the page's CSS; no name from "Names from before the
  redesign".
