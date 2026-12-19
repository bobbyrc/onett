# Web UI redesign: proposals

A design proposal for the whole web UI. Design only: no product code is changed.

**Status: round 1 was rejected; round 2 is waiting for the owner's choice.** The owner found the
three round 1 directions (Ledger, Workbench, Console) too far from what they want: "truly stunning
and spectacular", "incredibly intuitive", with effects that "help the user understand what's going
on and how to use the app". Round 2 answers that with two live prototypes. Round 1 is kept below
for the record.

## Round 2: two live prototypes

| Open this file in a browser | Direction | The idea |
|---|---|---|
| [`round2/line/index.html`](round2/line/index.html) | **Line** ([notes](round2/line/README.md)) | The task flow is a lit track with nine stations; every task is a token you watch travel along it |
| [`round2/pulse/index.html`](round2/pulse/index.html) | **Pulse** ([notes](round2/pulse/README.md)) | Onett says how things are in one huge sentence, the light of the whole page agrees, and what needs you is a deck of cards |

Each prototype is one HTML file, one stylesheet and two script files (`round2/proto.js` is the
shared fake factory; `<direction>/app.js` draws it). No inline script, no network request, no
package. Open the file from a checkout of the repository, because the fonts load from
`web/src/assets/fonts`.

**What plays.** A scripted 44-second day that loops: a run starts and streams output, a task moves
through PR, CI and review, an agent is denied and blocked, a high-risk merge waits and is approved
(by the script at 17 s, or by you before that), a release ships, another fails its health check
and is rolled back, which queues an incident task. Things to try:

- click **Approve merge** or **Retry task** before the script does;
- click a task to open it, and Back to return;
- **Chat** in the top bar: a turn streams with two tool calls; send a message for a second turn;
- **Pause the line**, and in "Prototype controls" (bottom right) **Drop the connection**,
  **Restart the loop** and **Speed up**;
- the account menu (top right): **Light / Dark / System**, remembered in the browser. This switch
  was decided by the owner and is part of the redesign whichever direction is chosen;
- a narrow window (390 px) for the phone layout.

Work, Operations and Settings are not built; they show "Not in this prototype".

`round2/shots/` holds 22 screenshots of key moments, named
`<direction>-<moment>-<desktop|phone>-<light|dark>.png`. They are stills; the prototypes are the
proposal.

### How the two differ

| | Line | Pulse |
|---|---|---|
| Centre of the first screen | the nine-station track with every task on it | a sentence, four numbers and the top card of the deck |
| How you see a task's progress | where its token is on the shared track | a nine-dot journey on that task's own card |
| What needs you | cards under the track; the task also stops visibly at its station | a stacked deck; handle the top card and the next comes forward |
| Mood of the page | the headline mark and a soft glow on the track | the light of the whole page and its speed |
| Best at | seeing the whole factory and its bottleneck at once | telling you in one second whether you are needed |
| Weakest at | many tasks at one station (needs a "+N more" rule, not prototyped) | comparing many tasks; the backdrop repaints continuously |
| Fonts (both already in the repository) | Geist | Barlow, Barlow Condensed |

Both use the same five meanings for colour, each with its own shape and words: blue dot or
spinner = moving by itself, green tick = passed, amber triangle = waiting for you, red square =
stopped or failed, grey ring = queued or paused. Each direction's README has the full table of
states and effects, the tokens with motion durations and easings, and the cost to build.

### Checks run on round 2

In headless Chromium, both directions, 1440 px and 390 px, light and dark, at 11 scripted moments
(44 renders per direction):

- **Passed:** text contrast at least 4.5:1 (3:1 for large text, control borders and status
  marks); no horizontal overflow; no clipped label; every target at least 24 px; no text under
  12 px; no script error; no network request.
- **Smoothness:** over 18 s of live play at 2.5x speed, every frame arrived within 16.8 ms
  (60 per second, none dropped) in both directions at both widths.
- **Keyboard:** Tab reaches every control with a visible focus ring; Enter on Approve or Retry
  works; the account menu opens with Enter and closes with Escape.
- **Reduced motion** (`prefers-reduced-motion`): no moving animation runs; states still change
  with their colour, shape and words.
- **Pulse's backdrop:** text contrast measured against the strongest point of the light, not a
  flat colour: at least 4.6:1 in light, 6.0:1 in dark.
- **Not zero: layout shift.** The browser's layout-shift score over the run is 0.01 for Line on
  desktop, but 1.08 for Line on a phone and 0.5 to 0.7 for Pulse. That score counts every element
  whose box moves, and here cards and stations do move when a task arrives, leaves or changes
  place. Each such move is animated (the element slides from its old place), so nothing jumps
  under the pointer, but the score does not see that. The real UI should still reserve space
  where it can.
- **Not checked:** Safari and Firefox, a real phone, a screen reader, and battery cost of Pulse's
  backdrop.

### Recommendation for round 2: Line

The brief asks for the task flow as the central live visual and for effects that explain what is
happening. Line is that literally: position on the track is the state, so the motion carries
meaning by itself, and a stop (a closed gate, a red station) is visible where it happens. Pulse is
the stronger first glance and the better phone screen, but its light says only "calm, waiting or
bad"; the detail is still read card by card. A fair mix is possible: Line's track with Pulse's
sentence-style headline.

---

# Round 1 (rejected): three directions

Kept for the record. Each direction is a single set of tokens (named values for colour, type,
spacing, radius and motion) that serves both the app and Chat, so the second visual system goes
away. The recommendation made at the time was Direction A, "Ledger"; see
[Recommendation](#recommendation).

## What is here

| Path | What it is |
|---|---|
| `ledger/`, `workbench/`, `console/` | one direction each: `README.md`, `mock.css`, and four pages |
| `<direction>/overview.html` | Overview on a busy day: three items wait on the owner |
| `<direction>/tasks.html` | the Tasks list, 13 active tasks in four groups |
| `<direction>/chat.html` | a Chat thread with a tool run, one tool call open |
| `<direction>/config.html` | the Config editor with two unsaved changes, one invalid |
| `shots/<direction>-<page>-<desktop\|phone>-<light\|dark>.png` | the whole page at 1440 px and 390 px wide |

The pages are static HTML with one stylesheet and no script. Light is the default and dark follows
the system setting (`prefers-color-scheme`), so switch the system theme to see the other one. The
fonts load from `web/src/assets/fonts`, so open a page from a checkout of the repository. All data
is made up, and it is the same in every direction: the same three items needing the owner, the
same 13 tasks, the same conversation, the same form.

Screenshots: light at both widths for every page; dark at both widths for Overview and Chat. Each
shot is the whole page, so a bar that is fixed to the bottom of a phone screen appears at the
bottom of the picture.

## What is wrong today

From `npm run shots` and `npm run shots:chat` at commit `4e29c26`, read against the
`ui-ux-design` audit list.

1. **Two visual systems.** The app is Barlow, square corners and a charcoal "andon board"; Chat is
   Geist with a 10px radius. The Chat page shows both at once: a Barlow Condensed "Chat" title and
   charcoal rail around a Geist thread. `chat-tokens.css` is 152 lines that re-derive the app's
   colours for a second set of sizes and radii.
2. **One 3,159-line stylesheet.** `styles.css` holds the tokens, the shell and most pages, so
   every UI change touches the same file.
3. **Several things stand out at once.** On Overview the black board, the red bar, a yellow
   "START HERE" tag, condensed upper-case headings and three black project panels all compete.
4. **Green means three things.** `--ok`, `--run`, `--info`, `--review` and `--link` are the same
   green, so a link, a running task and a task in review look alike. Status colour is used for
   things that are not status.
5. **Mixed controls.** Tasks puts raw native `<select>` boxes beside eleven square status chips in
   one row. Config's "Rename", "Remove" and "Edit" are three identical text links, one of them
   destructive.
6. **Fifteen flat navigation items** with no grouping, and Config adds a second side list beside
   the first.
7. **The Tasks table repeats its header** above every group, and every title is an underlined
   green link, so the page reads as a wall of links.
8. **Dark mode's focus ring is the "needs you" yellow**, so keyboard focus looks like status.

## The three directions

| | A. Ledger | B. Workbench | C. Console |
|---|---|---|---|
| Idea | a quiet, dense tool | paper and ink, roomy cards | an operator's console |
| Navigation | grouped left sidebar, all 15 pages visible | top bar with five sections, pages in a second row; bottom bar on a phone | icon rail with five sections, then a list pane and a detail pane; bottom bar on a phone |
| Hierarchy | one "Needs you" list, then tables | a headline and a stack of cards | a queue on the left, the selected item on the right |
| Type | Geist 14px, 13px in tables | Barlow 16px | system font 13px, monospace for data |
| Rows and controls | 32px | 40px controls, two-line rows | 28px |
| Accent | one indigo | none: ink only, colour is status | one teal |
| Status | shape and word; colour on the shape only | tinted pill with shape and word | upper-case monospace tag with shape |
| 13 tasks at 1440 x 900 | all visible | 5 visible, page is 1,664px tall | all visible, with a preview pane |
| Font files loaded | 3 (Geist) | 3 (Barlow) | 0 |
| Distance from today's page structure | small: rail and main area stay | medium: shell changes, pages become card lists | large: every page becomes list and detail |

All three share one status vocabulary, so status never rests on colour: a square for blocked or
failed, a triangle for "needs you", a filled circle for running, a ring with a dot for in review
or deploying, an empty ring for queued or idle, a tick for done; each always beside its word.
Risk is a word with one to three bars.

## Checks

Every page was rendered in Chromium at 1440 x 900 and 390 x 844, in light and dark (48 renders),
and measured by a script:

- every text node against the background behind it: at least 4.5:1, or 3:1 for text of 24px or
  more; no text under 12px;
- every input, select, button outline, switch track, status shape and icon against its
  surroundings: at least 3:1;
- no element wider than the window outside a scroll area made for it (code blocks, the tab rows),
  no clipped button label, no control under 24px in either dimension.

All 48 renders pass. Not checked: a keyboard walk and a screen reader, because the pages have no
behaviour to exercise; each page does have a skip link, a visible focus ring and labelled
controls. Motion is specified in each README but the mockups only use it for hover.

## Recommendation

**Direction A, "Ledger".**

1. **It fits how the product is used.** Onett is looked at many times a day to answer "does
   anything need me, and is the rest moving?". That is scanning and comparing, which a dense list
   and tables serve best. Ledger shows all 13 active tasks on one screen; Workbench shows five.
2. **Chat already speaks it.** Chat is Geist at 14 / 12px on a 4px grid today. Ledger adopts that
   for the whole app, so the Chat stream restyles the least and the two token files become one
   without a visible jump in the most-used page.
3. **Navigation stays visible.** All 15 pages are one click away and always on screen, now in four
   labelled groups. Workbench and Console put ten of them behind a section, which costs a click
   and hides them until then.
4. **It is the safest foundation for five parallel streams.** The page structure stays "rail and
   main area", so the page streams restyle their pages in place. Console asks every stream to
   rebuild its pages as list and detail, which is new behaviour (selection, a preview pane, what
   the phone shows), not a new look.

What Ledger gives up: it is the least distinctive of the three, and 13px table text is small for
some eyes (a comfortable-density setting could be added later). If the owner wants onett to look
like nothing else, Console is the one with character, at the highest cost. If the owner mostly
uses onett from a phone, Workbench is the best there.

## Questions for the owner

1. Which direction: A, B or C?
2. Mixes that work: any direction can take another's accent or status style. Navigation shape and
   density are the real choice, since they decide the page structure the five streams build on.
3. Keep following the system for light and dark, or add a manual switch? The mockups follow the
   system, as the product does today.
