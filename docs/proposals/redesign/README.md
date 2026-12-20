# Web UI redesign: proposals

A design proposal for the whole web UI. Design only: no product code is changed.

**Status: four candidates are waiting for the owner's choice.** Round 1 (three quiet directions)
was rejected. Round 2 produced two live prototypes, **Line** and **Pulse**, which the owner kept
and asked to see more beside: "Really think hard about the UX and what is helpful for a user, and
the best way to display that." Round 3 therefore starts from what an owner does with onett, judges
Line and Pulse against it, and adds two prototypes, **Inbox** and **Thread**, aimed at where they
fall short.

| Open this file in a browser | Direction | The home screen is |
|---|---|---|
| [`round2/line/index.html`](round2/line/index.html) | Line ([notes](round2/line/README.md)) | a lit track of nine stages; every task is a token travelling along it |
| [`round2/pulse/index.html`](round2/pulse/index.html) | Pulse ([notes](round2/pulse/README.md)) | one huge sentence, a page whose light matches it, and a deck of cards |
| [`round3/inbox/index.html`](round3/inbox/index.html) | Inbox ([notes](round3/inbox/README.md)) | a queue of decisions, each complete enough to decide in place |
| [`round3/thread/index.html`](round3/thread/index.html) | Thread ([notes](round3/thread/README.md)) | the conversation with the orchestrator; work and decisions appear in it |

**Recommendation: Inbox.** The table under [The four against the jobs](#the-four-against-the-jobs)
is the reason.

## The owner's jobs

Taken from `README.md`, `docs/design.md`, `docs/ui.md` and the current pages. Onett is built to run
without its owner, so the owner mostly arrives because onett called (a notification) or to hand
over work. The order is by how often a job happens and what it costs when it is slow. The order is
a judgement from how the product works; nothing here was measured on real use.

| # | Job | How often; what slowness costs | What the owner needs to see | Fewest steps possible |
|---|---|---|---|---|
| 1 | **See that the factory is healthy**, or that it is stuck, paused, cut off or near its budget | many times a day; must take a second | one sentence, what waits, whether work moves, today's cost against the daily budget | 0: it is on the home screen |
| 2 | **Decide what onett waits on**: approve or reject a merge, approve a command an agent asks to run | whenever a change is risky; the task stands still until decided, and a command request expires after 5 minutes | why onett asks (the rules that raised the risk), what changed, what the checks and the reviewer agent said, which commit the approval covers | 1: the evidence is already open, press the button |
| 3 | **Find out why something stopped and what to do** (an agent denied, setup failed, a release rolled back, a loop failing) | less often, but it blocks work, sometimes many tasks at once | what was attempted, the reason in plain words, what each choice does, the next step | 1 |
| 4 | **Hand onett new work**: a task, a goal (a bigger outcome the orchestrator splits into tasks), or a message to the orchestrator | daily; friction here means the factory sits idle | where to type, which project, what kind | 1: type, Enter |
| 5 | **Follow one task's story** from start to shipped, with retries and rollbacks | when curious or after a failure | the stages, what happened when, the agent's output | 1 from wherever the task is shown |
| 6 | **Do 2 or 3 on a phone, after a notification**: land on the one thing, decide, leave | a large share of 2 and 3 | that one decision with its evidence, buttons in reach of a thumb | 1 after the link opens |
| 7 | **Stop everything now** (pause the line) | rare, urgent | a control that is always reachable | 1 or 2 |
| 8 | **First run and setup**: add a project, agents, how to be reached, policy, secrets; later config and triggers | rare, high stakes, and a new user's first impression | what to do next, and what the product will then do by itself | guided, one step at a time |

Two corrections to the list this round started from:

- The current UI already shows part of the evidence for an approval (risk reasons, the commit, a
  summary of the change and the reviewer's summary), but on the task page, one click from the
  Overview, and it has no list of changed files or check results. The API does not provide those
  two today.
- A command approval is the most time-critical decision: it expires five minutes after it is
  asked (`docs/design.md`, "One-time command approvals"). That makes job 6 matter more than it
  looks.

### How Line and Pulse do against the jobs

Both are strong at job 1, which is what round 2 was asked for, and weak at most of the rest:

- **Job 2.** The button is on the home screen, so approving is one click, but the only evidence
  is one sentence ("Touches infra/secrets/**"). Nothing in either prototype shows what changed or
  what the checks and the reviewer said. One click to approve blind is worse than two clicks to
  approve informed. There is also no Reject.
- **Job 3.** A denial shows its reason and a Retry button, which is good. Neither says what Retry
  will do or what the other choice is, and a rollback card offers only "Open task": no next step,
  and no way to clear it.
- **Job 4.** Neither home screen has a way to start work. The path is Chat, then type: two steps,
  and only as a message.
- **Job 5.** One click, but the task page shows the stages and the output, with no times and no
  record of retries.
- **Job 6.** Line puts "Needs you" first on a phone. In Pulse only the top card of the deck can
  be acted on, so the decision you were notified about may be behind another one.
- **Job 7.** On a phone both hide the Pause button and offer no other.
- **Job 8.** Neither has a first-run state. Pulse would say "All clear." to a new user with
  nothing set up.
- **A busy day.** Line stacks tokens under a stage and runs out of room at about four. Pulse
  becomes a long scroll of cards.

So round 3 aims at jobs 2, 3, 4, 6 and 8, and keeps job 1 as good as it was.

### Why these two directions

- **Inbox** takes the costliest jobs (2, 3 and 6) and makes them the home screen: a queue, and
  the selected item shown in full, decided in place, by key or thumb. Job 4 gets one input that is
  always there. Job 1 is a sentence and a strip of counts, which also fits a busy day.
- **Thread** takes job 4 and makes it the home screen: you say what you want and ask what you
  wonder about. Decisions come to you as cards in the same conversation. It builds on the Chat
  page that already exists.

Considered and not built: a map of projects against stages. It answers Line's crowding problem,
but it is a better job 1, which is already the best-served job; its useful part (counts per stage,
tasks listed by project) is inside Inbox's strip and lists. A per-task story view is in both new
prototypes as the task page, since it serves job 5 only.

## The four against the jobs

Steps are clicks, taps or key presses after the home screen is open; typing the words is not
counted. "Blind" means the evidence is not on screen when the button is pressed.

| Job | Today's UI | Line | Pulse | Inbox | Thread |
|---|---|---|---|---|---|
| 1. Is it healthy? | 0 | 0; best view of where each task is | 0; fastest to read | 0; sentence, counts per stage, budget warning | 0 on desktop; on a phone the sentence is there, the stages are 1 tap away |
| 2. Approve a risky merge | 2 (Review, Approve); files and checks on GitHub | 1, blind | 1, blind | **1** (`A` or the button); evidence already open; the next decision opens by itself | 1 if the card is in view, else 2 (tray chip, button) |
| 2. Reject it | 2 | not possible | not possible | 1 (`X`) | 1 or 2 |
| 3. An agent was stopped | 1 (Retry on the Overview row, with the error) | 1; reason only | 1; reason only | **1** (`R`); what was tried, why, what each choice does | 1 or 2; or ask "why" in words and press Retry in the answer |
| 3. A release rolled back | read the incident task | no next step shown | no next step shown | 1 (Acknowledge); timed steps, what is live now, what to do next | same card, 1 or 2 |
| 4. Start a task | 3 or more (Tasks, New task, fill, create) | 2, as a chat message only | 2, as a chat message only | **1** (Enter; `N` puts the cursor there) | **1** (Enter) |
| 5. One task's story | 1; stages, runs, attempt notes | 1; stages and output | 1; stages and output | 1; stages, timed story with retries and rollback, output, and its decision | 1; the same page |
| 6. Phone, from a notification | 1, on the task page | 1, blind | 1, blind; may be behind another card | **1**; the link opens that decision alone, buttons fixed in reach | 2; lands in the conversation, chip then button |
| 7. Pause on a phone | in the navigation drawer's footer | not reachable | not reachable | 2 (account menu) | 2 (account menu) |
| 8. First run | a five-step checklist | not designed | not designed | 3 lit steps; 2 clicks to a first running task | the orchestrator greets and asks; 2 clicks |
| A busy day (30 tasks, 5 waiting) | lanes per project | runs out of room | long scroll; one card at a time | fits: counts, five rows, lists by project | fits, but five cards are spread through the thread |

**Verdict.** Inbox is first or equal first on every job except the glance, where Line shows more
and Pulse reads faster. Thread equals Inbox at starting work and is the only one where you can ask
"why", but it is a step slower at every decision, depends on an agent turn (seconds, and budget)
for answers, and needs the most new machinery.

**Recommendation: Inbox**, for three reasons. It makes the costliest job, deciding, one informed
step on desktop and phone. It is the only one that was designed for the busy day and the first
run and holds up in both. And it needs the least that does not exist yet.

The four are not exclusive, because round 3 separates two choices that rounds 1 and 2 mixed:

- **How the product is organised**: Inbox or Thread (or the dashboards of Line and Pulse).
- **How it looks and moves**: Inbox and Thread both wear Line's look here, on purpose, so that
  only the organisation differs. Pulse's look (big condensed type, light behind the page) fits
  either.
- Sensible mixes: Inbox with Line's full track as the opened-up view of its strip; Inbox with
  Thread's conversation as its Chat page, keeping the rule that typing never approves.

**What every option needs decided, because this stream may not change the API:**

1. The full evidence card needs two things the API does not give today: the changed files with
   their sizes, and the CI checks with their results. Without them the card shows the risk
   reasons, the change summary, the reviewer's summary and the commit.
2. "Acknowledge" on a rollback is new behaviour. Today nothing waits on the owner after a
   rollback; the card could be dismissed in the browser only.

## Round 3: Inbox and Thread

Same format as round 2: one HTML file per direction, shared scripts (`round3/proto.js` is the fake
factory, `round3/kit.js` the shared pieces, `<direction>/app.js` the direction), one shared
stylesheet (`round3/kit.css`) plus a layout file each. No inline script, no network request, no
package. Open the files from a checkout, because the fonts load from `web/src/assets/fonts`.

"Prototype controls" (bottom right; top right on Thread's phone layout) choose the fake data:

- **A normal day**: round 2's 44-second script, unchanged: a run starts and streams, a task goes
  through PR, CI and review, an agent is denied, a high-risk merge waits and is approved (by the
  script at 17 s, or by you first), a release ships, another fails its health check and is rolled
  back.
- **A busy day**: 30 tasks on 4 projects drifting forward, 11 shipped, 5 things waiting (two
  merges, a command, a denied agent, a failed setup), 87% of the daily budget spent.
- **First run**: no project and no task. Nothing happens until you add a project and give a task.

Things to try in both: decide each kind of card; start work from the home screen; open a task for
its story; Pause the line; Drop the connection; the theme switch in the account menu; a 390 px
wide window. In Inbox: the keys `J` `K` `A` `X` `R` `N`, a stage of the strip, and
`index.html#/need/c` as the link a notification would carry. In Thread: ask "Why is ... blocked?",
ask it to "approve the merge", scroll up while it writes.

`round3/shots/` holds 31 stills named `<direction>-<moment>-<desktop|phone>-<light|dark>.png`.

### Checks run on round 3

Headless Chromium, both directions, 1440 px and 390 px, light and dark, 116 renders over 29
moments (normal day, busy day, first run, paused, offline, each kind of decision, new work, the
task page):

- **Passed:** text contrast at least 4.5:1 (3:1 for large text, control borders and status
  marks); no horizontal overflow; no clipped label; targets at least 24 px; no text under 12 px;
  no script error; no network request; page height stable once things settle.
- **The jobs, walked by script:** in Inbox, `R` then `A` cleared both decisions and showed
  "Nothing needs you"; `N`, typing and Enter queued a task; first run took two clicks to a queued
  task. In Thread, the card's button approved and left a receipt; typing queued a task; typing
  "approve the merge" approved nothing. Same results with reduced motion.
- **Keyboard:** every control is reachable with Tab and shows a focus ring; opening a queue row
  moves focus to its decision.
- **Reduced motion:** no moving animation runs; states keep their colour, shape and words.
- **Smoothness:** 18 s of live play at 2.5x speed, normal and busy day, both widths: every frame
  within 16.8 ms, none dropped.
- **Layout shift** (the browser's score for boxes that move): at most 0.05 on desktop for both;
  on a phone 0 to 0.01 for Thread and 0.5 to 0.7 for Inbox, where rows joining and leaving the
  queue push the lists under them (the rows slide, they do not jump).
- **Not checked:** Safari and Firefox, a real phone, a screen reader, real notification links.

## Round 2: Line and Pulse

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

### Recommendation within round 2: Line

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
