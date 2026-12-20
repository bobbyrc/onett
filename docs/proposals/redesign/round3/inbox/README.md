# Round 3, direction 3: Inbox

**Open `index.html` in a browser.** It plays the same scripted day as round 2 and loops. "Prototype
controls" (bottom right) switches to a busy day or a first run, restarts, changes speed and cuts
the live connection.

## Concept

The home screen is a queue of the things that wait for the owner, and each one can be decided
where it is shown. Everything else onett does runs around that queue.

Top to bottom:

1. **One sentence and one input.** "Two things need you", with the counts and today's cost under
   it. Beside it, always there: "What should onett do?" with Task / Goal / Ask and the project.
   Type, press Enter, and the new task flies into the Queued stage.
2. **The flow strip.** The nine stages with the number of tasks at each. A stage that holds a
   stop says so in words ("1 stopped", "2 for you"). Selecting a stage lists its tasks. Because it
   shows counts, 30 tasks fit as well as 3.
3. **The queue and the open decision, side by side.** Left: what needs you, stops first, then
   approvals, oldest first; under it, what is moving by itself, by project. Right: the selected
   item in full. For a merge: why onett asks (the rules that raised the risk), what changed (a
   summary and each file with its size), the checks, the reviewer agent's verdict, the commit the
   approval covers, then **Approve merge** and **Reject**. For a stopped agent: what it tried,
   why it was stopped, and what each choice does. For a rollback: what happened with times, that
   the old release is live, and what to do next.

Deciding stamps the card ("Approved"), the row leaves the queue, and the next decision opens by
itself. With nothing left the pane says "Nothing needs you."

- **Keys:** `J` / `K` next and previous, `A` approve or acknowledge, `X` reject or cancel, `R`
  retry, `N` new work. Each button shows its key.
- **Phone:** the queue is the screen; tapping a row opens that decision alone, with its buttons
  fixed above the tab bar while you read. A notification can link straight to one decision
  (`#/need/<id>`). After deciding, the next one is already open.
- **First run:** the pane becomes three steps with the next one lit (add a project, give a first
  task, decide when asked), and every stage of the strip says what it does.

## State to effect

Colours as in round 2, each with a shape and words: blue dot or spinner = moving by itself, green
tick = passed, amber triangle = waiting for you, red square = stopped, grey ring = queued or
paused.

| State or event | What you see | Motion | With reduced motion |
|---|---|---|---|
| Task queued | Queued count goes up; a row under "Moving by itself" | new work flies from the input to the Queued stage; the count bumps | count changes |
| Agent running | spinner on the task's row; "Agent run" lit blue | spinner turns | static mark |
| A task moves on (PR, CI, review, merge, deploy, health) | counts change; the row's stage word changes | a spark travels along the strip from one stage to the next and the target flashes | counts change |
| Waiting on the owner | headline counts it; amber row in the queue; "1 for you" under its stage; the decision is open with its evidence | the card rises in; file bars grow; checks tick in one by one | all shown at once |
| Decided | a stamp over the card: Approved, Rejected, Retrying, Cancelled, Acknowledged | stamp lands, row leaves, rows below slide up, the next card opens | card is replaced |
| Blocked by a denial, or setup failed | red row first in the queue; "1 stopped" under its stage; the card says what was tried, why, and what each choice does | headline mark turns to a red square | same |
| Health check failed, rollback | spark travels backwards from Health check to Deploy; then a red card with the timed steps and the next step | as a move, in red | counts and card change |
| Shipped | "Shipped today" goes up | spark arrives, the number bumps | number changes |
| Nothing needs you | a large tick and "Nothing needs you." | the tick draws itself | tick shown |
| Line paused | "Line paused" in the header; headline "The line is paused" | the strip's moving dashes stop | same |
| Live connection lost | the page below the headline turns grey; a bar says what onett knew and how long ago | the age counts up; held events play on reconnect | same |
| Agent streaming, tool call (Chat) | as in round 2: text with a cursor; tool rows with spinner, timer, then a tick | | static marks |
| Over 80% of the daily budget | the line under the headline adds "(87% of the daily budget)" | | |
| Theme switch | Light / Dark / System in the account menu, remembered | colours cross-fade | instant |

## Tokens

The look is round 2's Line look (font Geist, the same colours, type, spacing and radius; see
`../../round2/line/README.md`), kept in one shared file, `../kit.css`, so that round 3 compares how
the product is organised and nothing else. The look and the organisation are separate choices:
Pulse's look could be put on this layout.

Motion durations and easings are Line's too: `--d-press` 90 ms, `--d-enter` 320 ms, `--d-move`
720 ms (a spark or a flying task), `--d-mood` 800 ms; `--e-out` `cubic-bezier(.2,.8,.2,1)`,
`--e-spring` `cubic-bezier(.34,1.56,.64,1)`, `--e-travel` `cubic-bezier(.6,0,.2,1)`. New here: the
stamp (380 ms, spring), the file bars (520 ms) and the checks (140 ms apart).

## What it costs to build

No new package and no new font.

- **Uses what the API has today:** needs (problems and approvals), tasks, runs, risk reasons, the
  change summary, the reviewer's summary, the approved commit, the event stream, creating a task,
  deciding an approval, retry and cancel.
- **Needs new data from the API (a decision for the owner, since this stream may not change the
  API):** the list of changed files with their sizes, and the names and results of the CI checks.
  Without them the card still shows the risk reasons, the two summaries and the commit, which is
  already more than the home screen shows today.
- **New behaviour to decide:** "Acknowledge" on a rollback. Today a rollback creates an incident
  task, and nothing waits on the owner. The card could instead be dismissed in
  the browser only.
- **Not shown:** several tasks blocked by one cause as one row with "Retry all" (the current UI
  has this and it must be kept); failing loops and blocked goals as queue rows; Work, Operations
  and Settings.
