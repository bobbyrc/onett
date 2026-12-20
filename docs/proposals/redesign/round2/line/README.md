# Round 2, direction 1: Line

**Open `index.html` in a browser.** It plays a 44-second scripted day and loops. The "Prototype
controls" box (bottom right) restarts it, changes speed and cuts the live connection.

## Concept

The first screen is the factory floor seen from above. Onett's task flow is drawn as one lit
track with nine stations, left to right: Queued, Agent run, PR open, CI, Review, Merge, Deploy,
Health check, Shipped today. Every task is a token that sits under its station and travels to the
next one when onett moves it. You do not read a status column; you see where each task is.

Three things answer the brief's three questions:

- **What is onett doing?** The tokens on the track, and "Right now" with the running agent's last
  line of output.
- **What needs me?** The headline ("2 things need you") and the "Needs you" cards. A task that
  waits for you also stops visibly on the track: the Merge station is a gate whose bars close.
- **What do I click?** Each card has one filled button (Approve merge, Retry task). Hovering a
  card lights its token on the track, and the other way round.

Clicking a token opens the task: the token grows into the page header (a shared-element page
transition) and the same nine stations become that task's own journey, with the agent's output
beside it.

Under 1,100 px the track runs top to bottom, and "Needs you" moves above it so a phone shows the
decisions first.

## State to effect

Every state has a colour, a shape and words, so none depends on colour alone. Colours: blue =
moving by itself, green = passed, amber = waiting for you, red = stopped or failed, grey = not
started or paused.

| State or event | What you see | Motion | With reduced motion |
|---|---|---|---|
| Task queued | grey ring token under Queued | new token rises in | appears |
| Agent running | blue spinner on the token; station ring lit | a light sweeps across the token; the last output line types in "Right now" | spinner replaced by a static dot, text still updates |
| Agent streaming (Chat) | text arrives with a block cursor; composer says "Orchestrator is working" | words fade in as they arrive | text appears without the fade |
| Tool call running (Chat) | a row with the tool name, its command, a spinner and a running timer; output opens under it | spinner turns; when done it becomes a tick and the timer stops | static "running" mark, then tick |
| PR open, CI, Review | token under that station; caption under the station ("PR opened", "CI passed") | token slides to the station (720 ms); a ring ripples out of the station; the caption shows for 2.4 s | token jumps; caption fades in and out |
| Waiting on the owner | amber triangle token with a double ring; Merge gate bars closed; caption "Needs your approval" stays; a card in "Needs you" | the ring breathes slowly | same picture, still |
| Approved | caption "Approved by you"; gate bars open; card leaves | gate flashes green, token moves on | no flash |
| Merge, Deploy | token at the station, captions "Merged", "Released" | as other moves | as other moves |
| Health check passed, shipped | token reaches the last station; its counter goes up by one | small burst of marks and the counter bumps; the token then fades into the counter | counter changes |
| Blocked by a denial | red square token; station ring red; caption "Agent denied" stays; card with the denied command and a Retry button | the station jolts once | no jolt |
| Health check failed | red square token under Health check; caption "Health check failed" | station jolts; headline mark turns red | no jolt |
| Rollback | caption "Rolling back", then "Rolled back"; token travels back to Deploy; an incident task appears under Queued | a red light sweeps right-to-left over the token (the reverse of running) | token jumps back, caption shown |
| Line paused | amber "Line paused" in the header, a veil over the track, headline "The line is paused" | every moving thing freezes in place | same |
| Live connection lost | page turns grey; a bar says "Connection lost. This is what onett knew 12s ago. Reconnecting." | the age counts up; on reconnect the held events play in order | same |
| Hover and press | controls lift on hover and sink on press (90 ms); linked card and token light together | | colour change only |
| Theme switch | Light / Dark / System in the account menu, remembered in the browser | colours cross-fade | instant |

## Tokens

Font: Geist (already in `web/src/assets/fonts`), system monospace for output.

| | Light | Dark |
|---|---|---|
| `--bg` page | `#f1f3f9` | `#090b11` |
| `--surface` / `--surface-2` | `#ffffff` / `#f6f7fb` | `#11141d` / `#181c28` |
| `--line` hairline, `--field` control border | `#dadfeb`, `#717990` | `#272c3c`, `#737c96` |
| `--strong` / `--text` / `--muted` | `#0b0e17` / `#1f2333` / `#545c74` | `#ffffff` / `#e3e7f1` / `#a3abc0` |
| `--go` moving | `#1d5cd1` | `#72b7ff` |
| `--good` passed | `#0f6f3c` | `#5fe09a` |
| `--warn` waiting for you | `#855600` | `#ffc355` |
| `--bad` stopped | `#b0241c` | `#ff877e` |
| `--idle` queued, paused | `#545c74` | `#a3abc0` |

- Type: 12, 13, 15, 18, 24 px and a 44 px headline. Spacing: 4, 8, 12, 16, 24, 32, 48. Radius: 8,
  12, 20 and pill.
- Motion durations: `--d-press` 90 ms (hover, press), `--d-enter` 320 ms (something appears),
  `--d-move` 720 ms (a token travels), `--d-say` 2,400 ms (a caption), `--d-mood` 800 ms (colour
  of the room).
- Easings: `--e-out` `cubic-bezier(.2,.8,.2,1)` (arrive), `--e-spring`
  `cubic-bezier(.34,1.56,.64,1)` (a small overshoot for bumps and the gate), `--e-travel`
  `cubic-bezier(.6,0,.2,1)` (moving between stations).

## What it costs to build

No new package and no new font. It uses CSS animations, the Web Animations API, View Transitions
(page changes; browsers without it just switch pages) and inline SVG icons.

- **New code:** the track (a `Line` component, about the size of the prototype's 250 lines of
  script plus its CSS), which positions tokens from measured station boxes.
- **Data:** everything shown already exists in the API (task status, run, PR, deployment,
  approvals, the SSE event stream). The UI needs one pure function, with tests, that maps a task
  to one of the nine stations.
- **Risk:** the track is built for about 1 to 4 tasks per station. A busy factory needs a rule for
  more ("+6 more" that opens the list); the prototype does not show that. The Work list stays the
  place for many tasks.
- **Not in the prototype:** Work, Operations and Settings (they show "Not in this prototype").
