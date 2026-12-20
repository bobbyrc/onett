# Web UI design (v0)

The web UI is a control room: see what the factory is doing, answer what it needs from you,
and talk to the orchestrator. It is a client of `docs/api.md` and nothing else; native and
mobile apps should follow the same information architecture.

## Stack

Vite + React + TypeScript, react-router, @tanstack/react-query, marked + dompurify for
Markdown. No component library; `src/styles.css` holds the design tokens and shared components, and a page with rules of its own imports a small CSS file next to it (`src/pages/TaskDetail.css`). `npm run build` writes to
`../internal/api/webdist`, which the Go binary embeds. `npm run dev` proxies `/api` to
`http://127.0.0.1:7777`.

## Tokens

The settled design is in [`docs/design/redesign.md`](design/redesign.md): the direction, every
token with its light and dark value, what each state looks like and how it moves, the rules for
each shared component, and what the page streams must not change. This section is the summary.

One token system serves the whole app, Chat included: CSS custom properties on `:root` in
`src/styles.css`. `src/chat-tokens.css` keeps Chat's `--chat-*` names as aliases of them.

- **Look:** a pale ground (`--bg`) with white rounded surfaces (`--surface`), hairlines
  (`--line`), one typeface (Geist, self-hosted from `src/assets/fonts/` under the SIL Open Font
  License, because the CSP allows same-origin fonts only) and the system monospace for logs, IDs,
  SHAs and config.
- **Colour is kept for state.** Five tones, each readable as text on every surface in both
  themes: `--go` (blue: moving by itself; also links and the primary button), `--good` (green:
  passed), `--warn` (amber: waiting for you), `--bad` (red: stopped), `--idle` (grey: not started
  or off). Text is `--strong`, `--text`, `--muted`; a control's outline is `--field`.
- **Type:** `--text-xs` 12px, `--text-sm` 13px, `--text-md` 15px (body), `--text-lg` 18px,
  `--text-xl` 24px (page title), `--text-hero` 36px. Weights 400, 500 and 600. Numbers in tables
  and counts use tabular figures.
- **Space:** `--s1` to `--s7` = 4, 8, 12, 16, 24, 32, 48px. **Radius:** `--r-sm` 8px (fields),
  `--r-md` 12px (cards, tables), `--r-lg` 20px (dialogs), `--r-pill` (buttons, pills, chips).
- **Elevation:** the page is flat; `--shadow` for something raised, `--shadow-overlay` for menus
  and dialogs; layers `--z-sticky`, `--z-top`, `--z-menu`, `--z-modal`, `--z-skip`.
- **Motion:** `--d-press` 90ms, `--d-exit` 160ms, `--d-enter` 320ms, `--d-move` 720ms, `--d-say`
  2400ms, `--d-mood` 800ms; easings `--e-out`, `--e-spring`, `--e-travel`. Four shared classes:
  `.fx-enter`, `.fx-leave`, `.fx-attention` and `.fx-live`; each has a form without movement
  under `prefers-reduced-motion`.
- **Shell sizes:** `--top-h`, `--subnav-h`, `--tabbar-h`, `--shell-top`, `--shell-bottom` and
  `--shell-offset` tell a page how much of the window the shell takes, so a page that fills the
  window or sticks under the top bar never hard-codes a height.

**Theme.** Light, dark, or the system's setting. `<html>` always carries `data-theme="light"` or
`data-theme="dark"`; dark values live under `:root[data-theme='dark']`, and no CSS uses
`@media (prefers-color-scheme: dark)`. The choice is in `localStorage` under `onett-theme`
(`light` or `dark`; absent means follow the system). `public/theme.js`, a small file loaded with
a plain `<script src>` in `<head>`, sets the attribute and the `theme-color` meta tag before the
first paint (the server's CSP forbids inline scripts, so it cannot be inline). `src/lib/theme.ts`
does the same when the choice changes and when the system's setting changes;
`src/lib/theme.test.ts` checks that the two agree.

**Names from before the redesign** (`--panel`, `--border`, `--board`, `--lamp-*`, `--accent`,
`--font-cond` and others) are still defined in `styles.css` as aliases, so a page that has not
been restyled yet renders. New CSS does not use them; the list and what replaces each is in
`design/redesign.md`.

**Where rules live.** `styles.css` holds the tokens, the base, the shell and the shared
components, and loads first. Each page's own rules are in a CSS file next to the page
(`src/pages/Tasks.css`) or the component (`src/components/ApprovalCard.css`), imported by it; a
page file therefore wins a tie against a shared rule.

## Shared components

- **StatusPill**: a shape, then the status in words, in a pill. The shape and the colour come
  from the status's tone, so colour is never the only sign: a round dot for work that is moving
  by itself (`info`, `review`: running, review, merged, deploying; it breathes while an agent is
  running), a tick for passed (`ok`: done, succeeded, healthy), a triangle for waiting on you
  (`accent`, `warn`: awaiting_approval, interrupted, rate limited), a square for stopped
  (`danger`: blocked, failed, stalled, timed out, denied, rolled back), a ring for not started or
  off (`muted`: queued, cancelled, paused). The tone names in `src/lib/status.ts` are unchanged;
  the stylesheet maps each to a colour and draws the shape, so the markup did not change.
- **RiskBadge**: one fixed ramp, the same everywhere: low outlined, medium tinted amber, high
  filled red, unrated dashed.
- **RelTime**: "3m ago", full timestamp in `title`, with the month as a word ("Aug 7, 2026,
  3:04:05 PM"). A time over 30 days old shows as a date
  with the month as a word ("Aug 7, 2026" or "7 Aug 2026", by the browser's locale), so day and
  month cannot be confused.
- **Agent names**: wherever the UI shows an agent or role as text it uses `agentLabel` (`web/src/lib/agentLabel.ts`):
  the agent's title, else its key in Title Case ("implementer-claude" → "Implementer Claude", "sre" → "SRE").
  URLs, form values, config, the API and the CLI keep the raw key; each Agents page card shows it as a small mono line.
- **IdChip**: last 8 chars of an ID in monospace (IDs are UUIDv7, whose leading chars are a
  timestamp shared by IDs created close together), copies the full ID on click. The chip is 17px
  high; like the text links (`.link-button`), it has an invisible pad above and below, so the
  area that takes a tap is at least 24px high.
- **Modal**: a dialog over the page. Opening it moves keyboard focus to the first control in its
  body (a field with `autoFocus` keeps it), Tab and Shift+Tab stay inside it and wrap at the ends,
  and closing it (Esc, the "×", or a click on the backdrop) puts focus back on the control that
  opened it.
- **Field**: a label wrapped around its control, with an optional hint under it. The hint is
  outside the label and linked with `aria-describedby`, so a screen reader reads "Name" as the
  field's name and the hint as its description.
- **Empty**: a muted centred line in a dashed box saying what would appear here and why it is
  empty.
- **Callout**: a tinted box for a message that needs reading, next to what it is about.
- **Segmented control** (`.segmented`): a choice between two or three, as a quiet inset track
  with the chosen one raised on it (the theme switch is one). **Chip** (`.chip`): a filter that
  is on or off.
- **Select**: the native control with its own chevron, so it matches the fields in both themes.
- **Motion classes**: `.fx-enter`, `.fx-leave`, `.fx-attention`, `.fx-live` (see Tokens).
- **Markdown**: marked + dompurify. A fenced code block gets a header bar with its language (or "text"), a Copy button (copies the raw code; "Copied" shows for 1.5 s) and a Wrap toggle (`aria-pressed`; long lines scroll sideways by default). Colours come from highlight.js, loaded on first use as a separate chunk (`src/lib/hljsCore.ts`: go, js/ts, json, bash, yaml, diff, python, sql, css, html/xml, markdown); other languages stay plain. The highlighter runs on the block's text and its output is sanitised again, allowing only `<span class="hljs-*">`. Token colours are `--tok-*` variables in `CodeBlock.css`, for light and dark.
- **ApprovalCard**: a decision card, shared by the Inbox's open decision and the Approvals page.
  Under the title: status, kind, project, task, PR and when requested. Then the evidence: why onett
  asks (risk badge, matched rules, and the reason unless it is a merge approval whose task and
  risk are loaded: that reason only repeats the risk and adds a bare PR link), what changed (summary and files from
  `GET /tasks/{id}/change`, "not available" when unknown), the checks ("No checks reported" when
  empty), the reviewer's summary and the one commit the approval covers ("a new push withdraws
  it"), then an optional note and Approve merge (or Approve) and Reject. A decided card has no
  buttons and keeps its evidence behind "What it covered". See Inbox for the full wording.
- Buttons: pills, 36px high (44px on a phone). Primary (filled blue, one per view), secondary
  (outlined), danger (red outline), danger-fill, ghost. Every destructive action asks for confirmation inline (button turns into "Confirm?"
  for 3s).

## Shell

- Tab title: every page names its browser tab "<page> · onett" (`src/lib/pageTitle.ts`). The route
  names it first ("Tasks", or "Task 9W4Y6ABC" for a detail page that is still loading); a page
  heading (`PageHeader`) then names it after its own text, so a task or goal page carries the
  task's or goal's title. A run page keeps "Run <short ID>".
- Skip link: the first Tab stop on every page is "Skip to content", hidden until it has focus. It
  moves focus to the main area, past the navigation.
- **Top bar** (sticky, 60px): the wordmark "onett" after the brand mark (a loop with one lit
  segment), then the five **sections**, then on the right the live indicator, the pause switch
  and the account button. The sections and their pages are one list, `src/lib/nav.ts`:
  - Inbox: Inbox (`/`), Approvals (`/approvals`)
  - Work: Tasks, Goals, Runs, Projects
  - Chat
  - Operations: Deploys, Signals, Friction, Loops, Triggers
  - Settings: Agents, Config, Users (owners only)

  A section's link opens its first page. Inbox carries an amber count when approvals wait and
  Work a red one when tasks are blocked (each count has screen-reader text). The section you are
  in is lit, on a detail page too (`/tasks/<id>` lights Work). Every URL from before the redesign
  still works.
- **Row of pages**: a section with more than one page shows its pages in a row under the top
  bar; the current page is underlined. The same counts appear on Approvals and Tasks.
- **Line state**: one item in the top bar says the state of the line, on every page: a green dot
  that beats and "Line running"; a yellow pause mark and "Line paused"; a grey ring and "Offline"
  when the page cannot ask onett, or "Offline, reconnecting…" while the event stream is down. It
  is a status region, so a screen reader hears each change.
- **Pause switch**: the action beside the line state: an outlined "Pause the line", or a filled
  "Resume the line" (viewers see only the state). While the line is paused, a strip
  under the top bar says why, in words: "Paused for self-update to 69f1660 since 22:36, waiting
  for 1 run (task 01a1a9c6…). No new runs start.", or "Paused by <user> since 22:36. No new runs
  start." Under 1040px wide the switch is in the account menu, to leave the bar to the sections.
- **Connection banner**: when the event stream has been down for 5 seconds, a red line under the
  top bar on every page says "Connection lost. This is what onett knew 40s ago. Reconnecting."
  (the age counts up, and is not read out each second); when it returns, a green "Reconnected.
  Catching up on what you missed." shows for 2.4 seconds.
- **Mood**: the lit segment of the brand mark and the line's moving dashes take one colour for
  the state of the factory: blue when work moves by itself, yellow when only approvals wait, red
  when anything in "Needs you" is a problem, grey while paused or offline. It reads the same list
  as the Inbox's headline (`src/lib/useNeeds.ts`), so the two cannot disagree. The colour changes
  over 800ms.
- **Page changes**: following a link to another page plays a short slide (the old page leaves in
  160ms, the new one arrives in 260ms), and a task's title grows out of the row that was clicked
  (420ms). It uses the browser's View Transitions API where it exists (`src/lib/pageTransition.ts`)
  and is off with the system's "reduce motion" setting. The route changes in the transition's
  first frame; nothing waits for the animation. Back and Forward, and a change of filters on the
  same page, do not animate.
- **Account button and menu**: the button shows the signed-in username. Its menu shows the
  username and role ("Signed in as bcraig (owner)"; a screen reader hears "role: owner"), the **theme switch**
  (Light, Dark, System; see Tokens), the pause switch on narrow screens, "Change password" and
  "Sign out". Escape or a click outside closes the menu and Escape puts focus back on the
  button. Change password opens a dialog (current password, new password of at least 12
  characters, confirm); on success it says "Password changed." for three seconds.
- Main area: content up to 1440px wide, 32px top and side padding (16px top, 12px sides on a phone).
- **Under 760px wide** the five sections become a tab bar fixed to the bottom edge (56px plus the
  home indicator's inset), each tab an icon above its label, with the counts on the tabs'
  corners; the top bar (56px plus the notch's inset) keeps the brand, the line state and the
  account button; the row of pages
  scrolls sideways if it must; tables become stacked cards (title row, then `label: value`
  lines).
- **No project list in the shell.** The left rail and its per-project lamp rows (`RailLamps`)
  were removed in the redesign; the home screen shows work grouped by project instead
  (`design/redesign.md`, "Navigation").
- `e2e/shell.spec.ts` walks the top bar with the keyboard, switches the theme and reloads, and
  checks that the bar fits windows from 320px to 1024px wide.


## Auth

Until someone signs in, the page shows the brand mark (the loop logo) and the word "onett", the
line "A software factory that runs by itself.", and one card under them.

If onett has no accounts yet, the card is **Create the owner account**. A three-step track at its
top shows where setup stands: create the owner account, add a project, give it a first task. The
first step is marked as the current one. The card asks for a username, a password typed twice (at
least 12 characters) and "Create account", and says that this account can change settings and add
other people, so it should be created before onett is reachable from other machines. That first
account is the owner. The form shows only when the page was opened from the link `onett open`
gives, which carries a setup code after `#`: a code that shows the link came from the machine
running onett. Opened any other way, the card shows two numbered steps instead of the form: “On
the machine running onett, run `onett open`.” and “If it prints a link, open that link in this
browser.” Below them: “Already have the link? Paste it into this tab’s address bar; this page
picks it up.” A rejected link says: “This setup link didn’t work. Run `onett open` on the machine
running onett, then open the link it gives you.” Pasting a replacement link into the open tab
clears that error and says: “Setup link received. Select Create account to continue.” The setup
code is removed from the address after it is read. The setup code and typed password stay only in
the open form; neither is saved in browser storage.

The password is checked when you leave its field. If it is shorter than 12 characters, the message
under the field says how many it has; until then the field says “At least 12 characters.” The
confirmation is checked when you leave its field too, and “The passwords do not match.” appears
under it. Submitting with either problem shows one of those two messages above the button: “The
passwords do not match.” or “The password must be at least 12 characters.” Typed values are kept
when a request fails or a new link is pasted. They are cleared only when onett finds that an owner
already exists and changes the card to sign-in.

Once accounts exist, the card is **Sign in**: a username, a password and "Sign in". A wrong
username or password says so, and too many wrong attempts are refused for a few minutes.

While the browser checks its session, the page says it is connecting. After five seconds or a
connection failure, it explains how to check the daemon and offers a keyboard- and touch-accessible
retry. Account creation and sign-in show a waiting message after five seconds. If the connection
drops during account creation, the form stays locked until the browser checks whether setup or a
signed-in session now exists; if it finds an existing account without a session, it switches to
sign-in. A dropped sign-in response asks the person to check the connection and try again.

Signing in sets a session cookie that the server marks HttpOnly, so page scripts cannot read it.
The browser sends it with every request and with the live event stream. Nothing is kept in
localStorage; the UI only remembers who is signed in (`src/auth.ts`). When a request returns 401
during a session, the session has ended: the card comes back with "Your session ended. Sign in
again." A wrong password at sign-in never shows that line. Sign-out, and an ended session, clear
everything cached from the account so the next person does not see it.

Roles decide what the page draws. The server checks every request as well.

- **viewer** reads everything. No button that changes anything is drawn. In a chat, the
  composer is replaced by "Viewers can read conversations but not send messages."
- **operator** also approves and rejects, retries and cancels tasks and runs, pauses and
  resumes the factory or a project, creates tasks and chat conversations, sends chat messages
  and runs loops now.
- **owner** also manages accounts on the Users page.

A control a role may not use is left out, not shown greyed out.

## Install on a phone

The UI is an installable web app (it has a web app manifest, `/manifest.webmanifest`, and an
icon of the brand mark on charcoal, `/icon.svg`), so it can sit on a phone home screen
and open without browser chrome. Open onett's URL on the phone first. From another network
that needs remote access, such as Tailscale, and the name you use must be in
`server.allowed_hosts`, or the server answers 421. Then:

- iOS (Safari): Share → Add to Home Screen.
- Android (Chrome): menu → Install app (or Add to Home screen).

## Live data

Each tab keeps one WebSocket open, to `/api/v1/ws?after=<last id>` (`wss:` on an https page). A
WebSocket is a connection that stays open in both directions, so the server can push events and
the page can ask for subscriptions over it. The browser sends the session cookie with the
connection, and it starts only once someone is signed in. It reconnects with backoff (1s → 5s),
and at once when the tab is shown again or the network returns. The `onett` CLI uses SSE
(`/api/v1/events`) instead.

Events invalidate react-query keys: `task.*` → tasks, task detail, stats; `run.updated` → runs, run
detail; `approval.*` → approvals, stats; `deploy.updated` → deployments; `signal.new` → signals;
`friction.reported`/`issue.filed` → friction; `chat.message` → that conversation, every task agent's
conversation and the agents list; `conversation.updated` (a close or reopen) → that task agent's
conversation and the agents list. `trigger.updated` and `trigger.deleted` → the triggers list and
that trigger's page; `trigger.fired` → those and both firing lists (the log on the Triggers page and
the trigger's own history). `run.updated` also refreshes the conversations, the agents list and that
run's cached log.

`run.log` goes only to tabs subscribed to that run, and `chat.delta` only to tabs subscribed to
that conversation; every other event goes to every tab. A page subscribes with `watch()` in
`web/src/events.ts`. The log viewer watches its run and, once the server confirms, fetches the
lines it missed. The chat thread watches the run that is live in it the same way. After a reconnect the live indicator
shows "live" only once the server has confirmed every subscription the page holds. A watch added
on a connection that is already open does not change the indicator. Lists also refetch every 30s
as a fallback.

## Pages

**Inbox** (`/`; the first page of the Inbox section, with Approvals) — what needs you, and the
line that carries work from the queue to shipped. It is one screen on a desktop and one thing at a
time on a phone. The tab title is "Inbox · onett".
- **The headline** (`InboxHero`, words from `src/lib/headline.ts`): one sentence with a mark in
  front of it (a shape and a colour, so the meaning never rests on colour alone), and under it the
  day's facts on one line. The sentence says how many things need you ("Five things need
  you"; the mark is red when any of them is a problem, yellow when all are approvals), "All clear"
  when nothing does, "Nothing needed you at last contact" instead when the connection is lost or
  onett has stopped answering (the sentence is grey and says "Onett is not answering right now, so
  this may be out of date."; a count of things that need you keeps its words, grey, with the same
  note), "Onett is ready" with no project ("No project yet. Add one and give it a
  first task."), "Cannot tell what needs you" when a list did not load, and "Cannot reach onett"
  when onett does not answer at all (the page then shows only this sentence). Under the sentence
  a note says why the line is not taking new work, when that is so ("The line is paused: no new
  runs start." or "The daily budget is spent: no new runs start today."). The line's own state is in the top bar (see Shell), not here. The facts follow: "17 in flight",
  "9 queued", "3 shipped today" (with "+" when the list of finished tasks was cut at its limit),
  and the cost today, with "(86% of the daily budget)" from 80%. A lost connection (the stream down for 5 seconds, counted from page load when it never connected) or a failed refresh greys the mark.
- **The new-work bar** (`NewWork`; shown only to someone who may operate): a field "What should
  onett do?", a switch between **Task**, **Goal** and **Ask**, a project picker (not for Ask) and
  a **Start** button. Task creates one task on the chosen project: one change on one project,
  and an agent starts when one is free. Goal creates a goal: a bigger outcome the
  orchestrator splits into tasks. Ask opens a new chat with the text as its first message:
  a question or an instruction for the orchestrator. The first line of the text is the title, the
  rest the body. A new task flies from the bar to the Queued stage of the line (skipped with
  reduced motion), and a note says "Queued on onett." with a link to the task; a goal says so with
  a link to the goal. An empty field says "Type what you want first."; with no project, Task and
  Goal say "Add a project first" and the bar shakes.
- **Notices**, under the headline, one at a time: "Not updated since 14:02. onett is not
  answering; this is what it last said." (data is on screen and the latest refresh failed; the
  time is the oldest update of projects, problems and approvals). While it shows, or while the
  shell's connection banner does, the queue, the open decision and the line are grey and dimmed. Then the error of a list that failed, the
  **owner-unreachable banner** (a red callout "Nobody will be told" while `/stats` says
  `owner_unreachable`, only the log notifier and no channel; an owner gets a link to Config's Setup
  tab, anyone else is told an owner can fix it; with no project it is not shown) and the
  **rate-limit holds** (an info note per harness held for a rate limit: "claude is rate limited.
  New runs wait until 15:04.").
- **The line** (`LineStrip`, counts and stages from `src/lib/line.ts`): nine stages in a row, the
  way a change travels: Queued, Agent run, PR open, CI, Review, Merge, Deploy, Health check and Shipped
  today. Each task still on its way is one token at one stage: a task in review without a PR is at
  PR, one with a PR and no reviewer yet is at CI, one with a reviewer running is at Review, an
  approval waiting is at Merge, merged and deploying are at Deploy, and a deploy being watched is
  at Health check. A stage shows an icon, its name and the count (and, before the first project,
  a line that says what the stage is). A count never uses colour alone: a stage with stopped tasks says "2 stopped" in
  red (a blocked task sits at the stage where it stopped, found from its reason: "merge failed" at
  Merge, "review …" at Review, "no ci checks" at CI, a failed release at Deploy), and a stage with
  merges waiting says "1 for you" in yellow. When a task moves, a spark travels from the stage it left to the one it reached, which flashes,
  and both counts bump. With the track open, a stage that holds something also says why under its
  count ("Blocked", "Needs your approval", "Rolled back", "Health check failed"), and a caption
  says what happened, for a moment: "Agent
  started", "PR opened", "Checks started", "Review started", "Merged", "Released", "Shipped",
  "Needs your approval", "Approved", "Blocked", "Retrying". The **Shipped today** stage counts
  tasks that reached done on today's local date. The whole strip is grey while the line is paused
  or the page is stale.
  - **A stage's list.** Choosing a stage (`?stage=ci`) opens a list under the line of the tasks
    at that stage, grouped by project when there are several: "CI: 3 tasks", each a link to the
    task with its words ("Waiting for checks") and its project. "CI: nothing here right now." when
    it is empty. Choosing the stage again, or **Close**, closes the list. The list's bar also has
    **Show the track**.
  - **The track.** **Show the track** (`?track=1`; in a stage's list, and in the quiet "The line"
    row under the queue; on screens 1100px wide and up) turns the strip into a lit map: a dotted
    ground, a glow in the mood's colour, and under each stage a token for each task there, with
    its title, project and state. A token slides to the next stage when the task moves (by
    transform only, so no element is measured), lifting and glowing on the way; one that waits
    for you has a breathing ring, one an agent is working on a light along its edge, one that
    stopped shakes once. A stage shows three tokens, and when it holds more, two tokens and a
    **+N more** button that opens that stage's list. The merge stage is a gate: its bars close
    while a merge waits for you. A stage with a stopped task turns red. A task rolled back after
    a failed release moves back to the Deploy stage and stays there in red. A task that ships
    bursts at Shipped today and stays on the track until the page is reloaded. From 760px up
    the closed strip is always the row with its belt. Below 1100px the open track is replaced by
    a list of tasks under each stage's own button; below 760px the closed strip is three stages
    to a row. On the open map
    the tokens stand for a stage's count, so the numbers are hidden from the eye (a screen reader
    still hears them) and the last node shows today's shipped count.
  - **Reduced motion.** With the system's "reduce motion" setting, tokens do not slide, the gate,
    the burst and the flash are not drawn, and a caption fades in and out in place.
- **Needs you** (`src/lib/needs.ts`, `NeedRow`): problems from `GET /problems` and pending
  approvals from `GET /approvals` in one order: problems first (blocked tasks, the group with the
  most tasks first, then failing loops, then blocked goals, each oldest first), then approvals,
  oldest first. A row is a link and shows a mark, what kind of thing it is ("Approve this merge",
  "A task is blocked", "A release was rolled back", "3 tasks blocked", "2 loops are failing", "A
  goal is blocked"), its title (a merge approval's without its leading "Merge: ", which the kind already says; the card's heading keeps the full title), and small facts: the project, the PR number and "medium risk" for an approval; the
  project and "attempt 1 of 3" for a problem. When it was asked or went wrong ("asked 5m ago",
  "told you 10:36") is the row's tooltip. A row that arrives after the first load fades in (a problem also draws the eye); a row
  that is decided keeps its place for a moment (see Deciding). Below the list a hint names the
  keys. With nothing waiting: "Nothing right now."
- **The open decision** (`DecisionPane`): the card of the open need, beside the queue (under it
  on a phone), with "← Inbox" and "Decision 2 of 5" above it. Which one is open is in the URL
  (`need`); with no `need` the first is open. Choosing a row moves focus to the card's title.
  - **An approval** (`ApprovalCard`, shared with the Approvals page): what it asks, then the
    evidence, then the buttons. Under the title: the project, the PR (a link) and the risk. **Why onett asks you**: each rule that matched, with the risk level as an outlined pill, and
    the approval's reason (hidden for a merge approval once the task and its risk are loaded: it only repeats them and adds a bare PR link). **What changed**: the task's summary and the list of changed files with
    their added and removed lines and a bar, from `GET /tasks/{id}/change` (ten files, then
    "Show all N files"; a path is cut in the middle with the whole path on hover; "The list was cut
    at N files. There are more." when the daemon cut it). When onett does not know the files the
    card says "Files: not available", which is not the same as an empty list ("No files
    changed"). **Checks**: each check with its result and time, with "3 of 4 passed" in the
    heading; a check that is failed, running or skipped says so in words, and one that is not
    passed never counts as passed; "Checks: not available" when unknown, "No checks reported" when
    the list is empty. **Review**: the reviewer's summary (three lines, then "show more"), or "No
    reviewer notes for the approved commit 9f3c1a7." Then "Your approval covers commit 9f3c1a7 on PR #297. A new push withdraws it.",
    an optional note, and **Approve merge** (**Approve** for other kinds) and **Reject** (asks to
    confirm). "Open the task's whole story" links to the task page. A viewer sees the evidence and no buttons.
    A change that is not a merge has no files or checks. The change is read only while the card is
    pending and open.
  - **A problem** (`ProblemCard`), by kind: one blocked task shows "What happened" (the reason and
    the error in monospace) and "What you can do" (**Retry task**, **Cancel task**, which
    asks to confirm, and under them the link "Open the task's whole story"); several tasks blocked for one cause list them and offer **Check again** (retries
    the one blocked most recently) and **Retry all N**; failing loops list each loop and its run
    of failures and link to Loops; a blocked goal gives its reason and **Open goal**. A **release
    that failed** is told apart by its reason ("release failed: …"): the card says what happened,
    "Now" (for a rollback: "Onett rolled production back to a1b2c3d. The earlier release is live."),
    and what to do next (the incident task onett opened, if any: **Open the incident task**, then
    **Open task** and **Retry**). A rolled-back release has no acknowledge button: the task
    completes by itself when a later release ships.
- **Deciding.** When an approval is approved or rejected, or a problem retried or cancelled, a
  stamp ("Approved", "Rejected", "Retrying", "Cancelled") covers the card for 0.56 s and then the
  next decision opens (the one after it in the queue, or the one before it when it was last).
  With reduced motion the stamp is not animated but still shows.
- **Keys** (off while focus is in a field, with Ctrl, Cmd or Alt held, or while a dialog is
  open): **J** and **K** open the next and previous decision (they wrap round), **N** focuses the
  new-work bar, **A** approves (or does the card's main action), **X** rejects or cancels, **R**
  retries and **O** opens the task, goal or Loops. The keys press the card's own button, so a
  button's confirmation still applies, and each card's buttons show the letter.
- **URL parameters:** `need` (the open decision's key, for example `approval:<id>`), `stage` (the
  open stage list) and `track` (`1` when the track is open). They are in the browser history, so
  Back undoes a choice. An old link `/#need-<key>` opens that decision once.
- **Moving by itself** (`MovingList`, order from `src/lib/lanes.ts`), in the queue's panel under
  the decisions: one compact row per task that needs nobody, under its project's name and count
  ("onett · 3"): a mark (a spinner while an agent or a check is working), the title and the
  task's state ("Agent running", "Review", "Queued"), moving tasks before queued ones. A row
  opens the task; its live run, with Cancel, is on the task's page. A chat turn (a run with no
  task) is a row "Chat with Chief of Staff · Answering" that opens the chat. With nothing:
  "Nothing is running or queued." With no project: "Project activity appears here
  after you add a project." and an **Add a project** button.
- **Below the queue**, quiet and outside the prototype's page: "The line" with **Show the
  track**, the setup strip while setup is incomplete, the Orchestrator card and Activity.
- **First run: Finish setting up onett** (owners only, `SetupChecklist`), while setup is
  incomplete. With a successfully loaded empty project list the headline says "Onett is ready" and
  the open-decision area holds the steps; if the checklist is dismissed, **Add a project** stays
  in "Moving by itself". A viewer is told to ask an owner. A failed project read uses the
  disconnected state and does not claim there are no projects. The checklist steps, each linking
  to where it is done: Add a project (`/projects?add=1`, which opens the Add project dialog), Agent
  commands found (an enabled agent has a confirmed command lookup or needs no external command;
  `/config?section=agents`), Choose a policy (a project with no policy uses the default, which
  counts; `/config?section=policies`), Reach me (not `owner_unreachable` in `/stats`;
  `/config?mode=setup`), Secrets set (every secret the config refers to is set, from `/secrets`;
  `/config?mode=secrets`). With no project they are a row of five stations: "Step 1 · next" is
  outlined and holds the filled button, a done step says "done ✓", and Choose a policy "waits for a
  project". Once a project exists the card is one line under the queue ("4 of 5 done · left:
  Secrets set (Not set: SLACK_BOT_TOKEN)") with "Show steps" to open the list and a Dismiss
  button (remembered in the browser). It hides itself when all are done. Logic is in
  `src/lib/setupChecklist.ts`.
- Below, two columns (one on a phone):
  - Left: the **Orchestrator** card (`src/components/HeartbeatCard.tsx`): whether the heartbeat is
    on, disabled or in quiet hours and when it next checks; one sentence saying what it does; the
    last check; how often it told you and acted itself in 24h (added up over projects); the last
    error; and "Open Operations" once the Operations conversation exists. With no heartbeat entry
    in `/loops` it says "The heartbeat starts once a project exists."
  - Right: **Activity** (`src/lib/activity.ts`): the event feed, newest first, as a time, one
    sentence and the project. The time is the clock for today, the weekday and clock for the last
    six days, then the date. The sentence names its subject as a link ("Senior Engineer started on
    Fix flaky widget cache test", "Blocked: Publish agent screenshots", "Merge approval asked:
    …", "Issue Intake failed · 13 times since 10:24", "Told you: blocked task on widgets").
    Stopped things carry a red mark and approvals a yellow one, always with the words. Repeats
    within ten minutes fold into one row ("… · 3 times"), and many things of one kind become a
    count ("7 tasks blocked: workspace setup failed · 10:21 to 10:27", "21 Senior Engineer runs
    failed"). Plumbing is left out: chat messages, a run that is running or succeeded, chat turns
    that did not fail, and the notification a block sends (its "Blocked" row is already there). Ten
    rows show, with "Show all N" to expand in place. Live events prepend.
- **The phone layout** (under 760px): one thing at a time. With needs, the page opens on the
  headline, the open decision's card and the queue; choosing a row shows that decision alone (the
  headline, new-work bar, line, queue and feed are hidden, and the page scrolls to the top) and
  "← Inbox" brings the queue back. Back on the browser does the same. The new-work bar, the line
  (as a column of stages) and the feed follow below.
- **Blocked reason** (`BlockedReason`, on the task page): the reason is clamped to three lines
  with a Show more / Show less toggle (only when it overflows), keeps the agent's line breaks
  and wraps long flags and paths inside the box, so Retry and Cancel stay in view.
- Not built yet: a compact lamp row on pages other than the Inbox, and fuller window details on
  focus. The nav badges carry "needs you" and "blocked" everywhere meanwhile.

**Projects** (`/projects`) — one full-width row per project, with the same columns in every row, so
projects compare by eye. Under 1200px a row folds to two columns, and on a phone to one. From left
to right a row has the name; the repository as a muted link to `https://github.com/<repo>`; and a
state pill with the words that lit it: "1 blocked" (red), "2 need you" (yellow), "3 running" (blue),
"paused", "idle", or, when nothing more urgent holds, "N in review" or "N queued". Then five task
counts (queued, running, review, needs you (awaiting approval) and blocked), each a link to `/tasks`
filtered by that project and status. Blocked is red and needs you is yellow. Zero counts are muted
and are not links. The count labels are 12px at every width. Then three facts. **Last deploy** is
the state and age of the project's newest deploy, with a link to `/deploys` for that project; it
reads "No deployer" when the project has none, "None recorded" when there is no deploy, "not
available" when deploys cannot be loaded, or when the newest 200 deploys hold none for this project
(an older one may exist), and "…" while they load. **Loops** reads "Loops: 5 on, 2 off", where
"Loops" links to `/loops`, or "no loops"; when a loop's last run failed its name follows in red
("pr_shepherd failing") and its error shows as a tooltip. **Setup** lists the default branch,
"deploys with <type>" when there is a deployer, and the observers (or "no observers"). The last cell
holds the controls. **Pause** or **Resume** is a secondary button; a project paused in onett.yaml
shows a muted "Paused in onett.yaml" instead, because the file wins and the UI cannot unpause it. A
viewer who cannot operate sees "Paused" or "Running" in words instead. Owners also get **Edit
settings** (opens the Config page at that project's card) and **Remove**. Remove asks first, naming
the project; when the project has queued or running tasks the question says so and the removal is
forced. It only edits `onett.yaml`; no file on disk is deleted. Other roles see neither control.
Owners also get an **Add project** button in the page header; it opens the **Add project** dialog
(below) at `/projects?add=1`. The Work section lists
**Projects** after Runs.

**Add project dialog** (owners only; a dialog over the Projects page). Adding a project is one
flow, and onett checks the repository before it saves anything. It has four steps and a last
screen, and nothing is written to `onett.yaml` until the **Add** button is pressed.

- **Pick.** The one thing you give is the GitHub repository. With the GitHub CLI (`gh`) signed in
  on the machine onett runs on, the dialog lists your repositories, most recently pushed first, and
  a search box filters them. You can also type `owner/name` or paste a GitHub link. A repository
  already used by a project is shown as added and cannot be picked again. Signed out, the dialog
  says so in one sentence, names the machine, and shows `gh auth login` with a Copy button and
  **Check again**. A public repository can still be checked then, but **Add** stays off, because a
  GitHub project cannot open pull requests without `gh`.
- **Check.** onett copies the repository into its own data directory (`<data_dir>/repos/<name>`),
  reads the default branch, and checks that it can open pull requests. Three rows show each step as
  Waiting, Checking, Done, Stopped or Skipped, with what it found. The copy is onett's own, not your
  checkout: "onett keeps its own copy and gives each task a separate one. Keep working in your own
  checkout; onett never touches it." When the copy fails, the dialog shows GitHub's own words
  (redacted), a plain reading of them, and a "Did you mean" link when the owner has a close name.
  Nothing is saved.
- **Review.** Under **Before every task**, onett shows the setup and check commands it guessed from
  the repository's files (for example `npm ci` from `package-lock.json`, and `npm run lint` from
  `package.json`), each as an editable command, and says which file it came from. They run in each
  task's copy with the agent's limited environment, never with your credentials. When nothing is
  guessed, the dialog asks you to choose: **Run these commands**, with the commands you type, or
  **No setup or checks**. **Add** stays off until one of those is chosen. Under **Who merges** the
  new project's policy is written in one sentence: small, low-risk changes merge on their own once
  the reviewing agent approves and CI passes; bigger ones, and any change to dependencies, CI,
  migrations or auth, wait for you. **Advanced** (closed by default) holds the name, the branch
  (read from GitHub when `gh` is signed in, otherwise from the repository), the choice between
  **Small changes merge on their own** and **Everything merges on its own** (the `default`
  policy), and instructions for the agents. Cancel, or Change repository after a copy was made,
  deletes that copy unless a project uses it.
- **Add.** **Add `<name>`** saves the project to `onett.yaml` and reloads the daemon. It is off
  while a value is missing or wrong, and the reason shows beside it.
- **Ready.** The dialog says the project is added, summarises the branch, setup, checks and policy,
  and offers one first task, after the project is added: a question, **Explain how `<name>` is built
  and tested**. It asks the agent to read the code and change nothing. The task still makes a task
  copy and runs the setup and checks, so you see the whole path work before you hand over real work.
  Nothing is started without a click: **Start this task** creates it only when you click; **Write my own task** opens New task with the project chosen; **Done** closes the
  dialog.
**Chat** (`/chat`, `/chat/:id`, `/chat/task/:taskId`) — talk to the orchestrator or to any task
agent, and read what an agent did as it works. With no conversation open, a centred block 640px
wide sits 8vh from the top: the heading "Talk to the orchestrator", a muted line on what it can and
cannot do, the composer, and three example prompts as chips. The composer is the thread's: the
same attach button and permission and model pickers, but no context ring: there is no run yet to
measure, so the ring first appears in the conversation once it has one. Choices come from
`GET /new-conversation/settings` and are held in the page, as are attached files, until you send.
Sending creates a conversation, stores the chosen settings on it, opens it, uploads the files and
only then sends the message, so the first turn runs with what you picked. If storing the settings
fails the draft stays and a retry reuses the conversation just created.

**How a state looks.** Chat uses the app's state marks (`docs/design/redesign.md`, "State to
effect"), always with a word: a blue dot is work moving by itself (it breathes while a run is live),
an amber triangle waits for you, a red square has stopped, a grey ring has not started or is
finished, and a green tick is a tool call that passed. What moves: a new message or row rises in
(only ones that arrive after the thread opened, so opening a thread does not animate its history);
a running tool call's mark is a spinner and its row has a blue edge, and when it ends the tick or
square lands with a small overshoot; text that is still arriving ends in a blue caret; three dots
move at the end of the "Working" line while output arrives; a turn that stops, or a denied call,
ripples a ring twice in its colour. With `prefers-reduced-motion` nothing travels, spins or blinks:
the spinner is a still blue dot, the caret stays lit, the dots stand still, arrivals fade in, and
every state is still told by its shape, colour and word.

**The conversation list** is one white card, 288px wide. Under "+ New conversation" a summary line
counts what the list holds ("2 working", "5 need you": rows that are rate limited, stopped with an
error, have messages waiting to send, wait for approval, are blocked or failed); it is absent when
both counts are zero. Each orchestrator row has a title and a meta line: a mark, a word, then
how long ago. The first rule that matches wins: busy is a breathing blue dot and "working"
(no time, it is live); a last turn that hit a rate limit is an amber triangle and "rate limited"; a last turn
that failed, was denied, stalled or timed out is a red square and "stopped with an error"; queued owner
messages are an amber triangle and "{n} waiting to send". Otherwise there is no mark, only the time. The
open conversation is an inset row with a blue left edge. An empty Orchestrator section says "None yet." A
conversation the daemon started carries a muted word first: "goal", "trigger" or "heartbeat". The
meta line stays on one line and ends in an ellipsis. The data is `last_turn`, `queued`, `goal_id`
and `kind` from `GET /conversations`; the rules are `conversationRowState` in `lib/chatState.ts`.
In the Agents section a task awaiting approval is an amber triangle and "waiting for you" and a failed one
is a red square and "failed"; the other states are unchanged. A mark never appears without its word.

**Composer.** The field grows with what you type up to 40% of the screen height (`40dvh`, so the
phone keyboard is counted), then scrolls inside itself, and shrinks again after a send. Below it,
a blue pill reads **Send** (on a phone a round 44px button with the arrow only); while a turn is
running the card's edge turns blue and its first line says "{Orchestrator} is working. A message you
send now waits for its turn." (not while contact is lost), and while the field is also empty the
button is a red-outlined **Stop** with a square
instead (the same action as the status-bar button and Esc), and after a click it reads "Stopping…",
disabled and `aria-busy`, until the run ends. Typing turns it back into Send, which sends or queues
the message as before. The draft text is kept per conversation in the browser (`localStorage`, key
`onett.chat.draft.<conversation id>` or `onett.chat.draft.task:<task id>`, saved about 300ms after
typing stops), restored when you come back and cleared when a send succeeds; a failed send keeps it.
Attachments are not kept. If the browser refuses storage, the draft lives in memory only.
While you type, the composer card's edge steps up from its faint hairline to muted ink; there is
no focus ring around the card. Its buttons and menus show a 2px ink ring when the keyboard reaches
them (in dark mode too: chat does not use the app's call-yellow focus ring).

**Composer controls.** The footer follows Orca's layout: **+** (attach) and a permission picker on
the left; a model and effort picker ("Opus · High ⌄"), a small context ring and the round Send/Stop
button on the right. The pickers are compact popovers that open upward: arrow keys, Home and End
move between items, Esc closes and returns focus to the button. Each has a "Reset to role default"
item. Choices come from `GET /conversations/{id}/settings` (the harness's own list, plus models
named in the agents config); a pick is saved at once and applies from the next turn. Choosing a
permission mode that skips safety checks (Claude's `bypassPermissions`, Codex's
`dangerously-bypass-approvals-and-sandbox`) asks for confirmation first, once per conversation. The
ring is the last run's context size (the prompt of its final model request, not the input tokens summed over the run) over the model's context window (turns amber at 70% and red at
90%); it is hidden when the window is unknown. The window is the one the CLI reported for the run
(Claude's `modelUsage`, Codex's `model_context_window`); a run still in progress has not reported
it yet and borrows the window an earlier run of the same model reported, and only a conversation
with no such run falls back to a guess from the model's name. On a phone the permission picker shows only its icon.
In a task agent's thread the same pickers appear once the task has a conversation, next to the
agent's role; before that, and for people who cannot operate, the footer shows the role, model,
effort and permission mode read-only, from its last run. Only people who can operate see the pickers.

**Attachments.** The composer of an open orchestrator conversation takes files three ways: the
paperclip button ("Attach files", a file picker that allows several), pasting files from the
clipboard into the field (a pasted screenshot, for one; pasted text is left alone), and dragging
files over the composer, which shows a "Drop files to attach" overlay. A file starts uploading the
moment it is chosen (`POST /conversations/{id}/attachments`) and shows as a chip above the field: a
thumbnail for an image or a document icon otherwise, the name, a progress bar while it uploads and
then its size, and a × to remove it (which cancels a running upload). A file that fails shows its
error in red on the chip instead, for example "Too large" with the server's limit (413), and is not
sent. Only `chat.attachments.max_per_message` files (10 until the config says otherwise) count; the
extra ones are added as red chips reading "Only N files fit in one message". Send waits while any
upload is running, and a message may be only attachments with no text. Task-agent conversations and
the start page (no conversation yet) have no attach controls: the first message there is text only.
A sent message shows its files under the text: a PNG, JPEG, GIF or WebP as an inline thumbnail (up
to 320px wide on a desktop, the full width of the bubble on a phone, aspect ratio kept), anything
else as a chip with the name and size, each opening the file in a new tab. If the file is gone
(retention deleted it) or the browser cannot draw it, the thumbnail falls back to the plain chip.

Scrolling: a thread follows new messages and a streaming reply only while you are within 80px of the
end of the page. Scroll up and it stays put; a **Jump to latest** pill (with "N new" for the entries
that arrived meanwhile) floats above the composer, and clicking it scrolls to the end. Sending a
message, opening a conversation and switching conversations always go to the end. With
`prefers-reduced-motion` the jump is instant instead of smooth.

The sidebar has a "+ New conversation" button (always the orchestrator; operators only), an
**Orchestrator** section of conversations (title, RelTime), then a quieter **Agents** section from
`GET /agent-conversations`. Each task with an agent shows its title, and under it a row with a mark,
the role and a text label: a breathing blue dot and "working" while a run is live; a grey ring and
"closed" for a closed conversation; a red square and "blocked" for a blocked task; a grey ring and
the task's status otherwise. On desktop the sidebar is as tall as the window at most: a long list scrolls inside it and it stays
pinned beside the thread, so it never sets the page's height. Under 760px an open thread replaces the sidebar with one bar: a "Conversations" back link to
`/chat` (where the full list and New conversation show) and the open conversation's title, muted and
cut with an ellipsis on one line.

The header heads the thread's own column (46rem wide, centred): the conversation's title (or the
task's), and under it who you are talking to ("Orchestrator", or the role such as "Implementer")
with harness · model (from the latest run), or for a task agent its task as
a link, its branch and status. On the right sit Close (task agents, operators, while open) and the
**Conversation / Terminal** switch; the choice is remembered in the browser. Under 760px, with a
thread open, the page's "Chat" heading is hidden from sight (it stays the page's h1 for screen
readers) and the header folds into two 44px rows, so the transcript starts at most 180px from the
top of the screen. The first row is the back bar above, with Close at its right end in a task
thread. The second is one 13px line, "Orchestrator · harness · model" or, for a task agent,
"Implementer · awaiting approval · task ›" where "task ›" links to the task page, beside a compact
switch (36px segments that take a 44px tap). The conversation title and the branch are not
repeated there; when the line is too long the middle part is cut first and the task link never is.
While the thread loads or fails to, the list's own back bar stands in for the first row. The transcript is the
same one the stored run logs give: the owner's own messages as right-aligned blue bubbles (a
message the owner did not type, such as onett's prompt to a task agent or one the orchestrator sent,
is a white sheet with its sender's name, and a queued one is a dashed outline with a ring and
"Queued"), agent prose as Markdown
under the agent's name, each tool call as one row (name, main argument, `+n −m` for edits) that
opens to its input and result (two panes labelled "Input" and "Output", or "Error"), and a red-tinted
"Denied" box with a red square for a refused call. Tool
rows are white rows with a hairline: a mark (a spinner while live, then a green tick or a red
square; a ring when there is no result), the tool's name, its argument in monospace, a
chevron, and on the right the status and, when known, how long it took ("completed · 1m 44s"; the
log has no per-call token counts, so none are shown, and on a phone the duration drops first). Two
or more tool calls in a row fold into one **tool run** line: a sentence about what was done ("Ran 3
commands, read 2 files, edited 1 file"), with the total `+n −m` and file count when it edited files.
While the run is live the line names its latest call ("Running go test ./...") with the spinner, then
settles into the sentence. Opening a run lists the changed files, then each call as its own row; the
detail sits in one rounded surface with a hairline. Once a turn is done, the work between the owner's
message and the answer folds under a faint **"Worked for 1m 40s ›"** line with a hairline after it;
click it to open the work. A live turn is always open. Denials and errors stay visible when folded. Terminal view shows one
line per entry with a time gutter, `›` for owner and prompt, `●` for prose and tool calls and `⎿` for
results clipped to three lines with "show more". A task agent's view shows each run in order, with a
divider ("New session") where a retry started a new session; a run with no recorded prompt starts with the task body
labelled "Task (prompt not recorded)". A run that did not succeed ends with a "turn stopped" note
(below), because a stalled or denied run has no last words of its own. Lines of the live run arrive as `run.log` events, so tool
rows appear as they happen. When an orchestrator turn created tasks, a chip under that turn shows
each task's mark, title and status, with "open agent" (`/chat/task/:id`) and "task" links. A turn
that created a goal gets a goal chip beside them: the mark, "Goal: {title}", the status word, and
"open goal" (`/goals/:id`) and "conversation" (`/chat/:conversation_id`) links. It matches the goal's
`created_by_run` to the turn's run. Active is a still blue dot, paused a grey ring,
blocked a red square and done a grey ring. A goal's own thread adds "goal {title}" to its
header sub line, linked to the goal (on a phone, the second row ends in "goal ›"). The divider for a
turn the daemon started names its source: "Goal check-in", "Heartbeat check" (the operations
conversation), "Trigger fired", or "Automatic follow-up: tasks finished" for an ordinary chat.

A chat on a Codex harness with `codex.app_server: true` looks the same, and was checked against codex-cli 0.172.0
on a throwaway daemon. Its tool rows come in pairs (a command's start and its result share an id, so the row says
"completed · 2s · 123.6k tokens"). The context ring moves during a turn, not only at its end, because the app-server
reports each model request's prompt size. A message sent while a turn runs a long command reaches that turn
at once (Codex's `turn/steer`), and the reply follows the new instruction. A model and effort picked in the
composer apply to the next turn on the same process. A command the sandbox refuses ends the run as "Denied", exactly
as for Claude: the row of the refused command closes as "declined (not run)", the process is stopped, and the next
message resumes the same thread in a new process. An image attached to the message reaches Codex as an image, not just as a path
in the prompt. Codex's own diagnostics (stderr) show in the transcript without colour codes.

While a run is live a line shows "Working · 3m 41s · output 2s ago" with a link to the run and a
**Stop** button (Esc in the field does the same); both cancel the live run. When the event stream has
not been live for 5 seconds, the cached "working" state may be stale, so the line becomes a still
amber ring (the top bar's reconnecting mark) and "Lost contact with onett. Reconnecting…", with no timer and no run link; when the stream
returns, everything refetches and the line shows the real state. A send, Stop or conversation load that
cannot reach onett says so ("Cannot reach onett. Your message is still in the box; send it again when
onett is back.", "Cannot reach onett, so the turn was not stopped.", a "Cannot reach onett" state with
Retry) instead of the browser's "Failed to fetch"; a refusal with a server reason keeps that reason. The composer stays
enabled: a message sent mid-run reaches a Claude agent at once (the orchestrator, or a task agent
whose harness takes input), and is queued only for a harness that cannot take input. Queued messages show at the end in a dashed box, "Queued · sends when the agent
finishes this run", with edit and cancel (no longer possible once delivered). When messages are
queued and no run is live, for example after a failed run, **Send now** starts the follow-up.
A run that did not succeed ends with one **turn stopped note**; it replaces the old "Run ended: …" line and
the `turn_error` reply onett wrote for the same run (`kind` `turn_error`, never drawn as agent prose). The note
is a row: a box tinted in its colour with a 10px mark and its word, one plain sentence, a **Details** disclosure holding the raw error in
mono, and an action on the right (under the sentence on a phone, 44px tall).

| Cause | Lamp and word | Sentence |
|---|---|---|
| rate limited (error starts `rate limited:`, or `hold_until`) | amber triangle, "Rate limited" | "{harness} hit its rate limit. onett can start a new turn at 15:04 (in 37m)." Without a reset time: "… Try again later." Once the time has passed: "… onett can start a new turn now." |
| failed | red square, "Failed" | "The {agent} stopped with an error." |
| stalled | red square, "Stalled" | "The {agent} stopped answering, so onett ended the turn." |
| timed out | red square, "Timed out" | "The turn ran past its time limit, so onett ended it." |
| denied | red square, "Denied" | "A tool call was denied, so the turn stopped." |
| cancelled, not a rate limit | none | no note: the activity line, "Stopped after 40s", says it |

`{agent}` is "orchestrator", or the task agent's role in lower case. A rate-limited run's activity line reads
"Rate limited after 40s" with an amber triangle.

In an orchestrator thread, when the note explains the newest turn and no run is live, a signed-in operator
sees **Try again**, which calls `POST /conversations/{id}/retry`. While a hold in `stats.holds` covers the
last run's harness it reads "Try again at 15:04" and is disabled, enabling itself when the clock passes the
time; while the request runs it reads "Starting…"; if the server refuses, its reason shows in the note. The
same hold puts a muted line above the composer, "claude is rate limited until 15:04, so the orchestrator can't
reply before then."; Send stays enabled. A task thread's note has an **Open task** link (`/tasks/:id`)
instead: retrying a task stays on the task. The task thread's last line gives the next step too: "Waiting for
your approval · **Review**" and "Blocked: {first line of the reason} · **Open task**" (one line, the full reason in
its tooltip), both linking to `/tasks/:id`.

A task agent's view adds a muted 13px line above the box, with no fill or border, "You're talking
directly to this task's agent. For anything beyond this task, ask the orchestrator." (the last words
link to `/chat`); on a phone it wraps to two lines. Close asks
for a reason. A closed conversation replaces the composer with "Closed by <who>: <reason>", shown as
plain text, and a **Reopen** button for operators and owners. When the server refuses a message (a
409) the composer shows its reason. Retrying a cancelled task does not reopen its conversation: the
owner reopens it. Send now, and editing or cancelling a queued message are for signed-in people
only; an API token gets 403. The agent token (the orchestrator) can send a message, which the thread
labels "Orchestrator". Viewers read the thread and see a muted line, "Viewers can read conversations
but not send messages.", in place of the composer. A trigger's conversation (titled "Trigger:
<name>") shows no model or permission pickers, even to an operator: the composer shows the model
read-only, and a muted line under it says "A trigger's turns always run with the orchestrator's
default model and permissions, so they cannot be changed here." The server would store settings
there but never apply them.

**Goals** (`/goals`) — table: status, goal, Progress, project, turns, updated and, for operators,
the controls. A goal's title links to its detail. Under the title sits one line that says why it
needs a look: the first line of the reason when it is blocked ("Blocked. No reason was recorded."
when there is none), or "No progress for N turns." when the orchestrator (the agent that plans the
goal's work) has taken turns without progress. Progress is one bar split by what the goal's tasks
are doing (green done, blue moving, yellow waiting for you, red stopped, grey queued), with the same
in words, such as "3 of 7 tasks done · 1 stopped · 2 moving". Cancelled tasks are not counted. Each
row reads its goal's tasks to draw this, so the bar shows "…" until they arrive and "not available"
if they cannot be loaded. Filters: project and status. Controls follow the API's rules: Pause on an
active goal, Resume on a paused or blocked one, Block on an active or paused one, Mark done on any
goal not done. Done and Block open a text box first, because the API requires a summary or a reason.
The controls need the operate action, and the column is left out when no row in view has one. With
no goals the page says how to start one: ask the orchestrator in Chat, or run `onett goal create
--project P --title T`. With a filter set it says "No goals match these filters." and offers Clear
filters. While the list loads, grey bars stand in for the rows. When onett cannot be reached, the
last list stays on screen with its age ("Showing the list from 3m ago"), and a "Try again" button
retries.

**Goal detail** (`/goals/:id`): title and status, the controls, the project, the turn count, and a
link to the goal's conversation in Chat. Under the header is a card with how far the goal has come:
a large progress bar with its sentence, a line when the orchestrator has taken turns without
progress, and "What is holding it up": the blocked tasks first, then those waiting for approval,
each with its reason and a link. Below the card comes the summary when the goal has one: a red
callout titled "Blocked" when the goal is blocked, otherwise a blue one titled "Summary". The goal
text is rendered Markdown, 24px below what comes before it; there, as in task bodies, a heading has
20px above it and 6px below, and paragraphs and lists 8px below. Then the tasks queued for the goal,
under a Tasks heading with their count, in a table with Status, Task, Stage (the nine small bars and
the stage in words), Kind and Updated. "No tasks have been queued for this goal yet." shows when
there are none. An ID the server does not know shows "Goal not found", one line saying why, and a
Back to goals button. `goal.updated` events refresh both this page and the list.

**Tasks** (`/tasks`) — filter bar: project select, status chips (multi-select; default "active" =
queued, running, review, awaiting_approval, merged, deploying, blocked), kind select, an Order
select (Pickup order, the default, or Newest created), text search (client-side over title). In
pickup order the table is split into sections: Needs you (N), first, with blocked tasks and then
tasks awaiting approval, each in the server's order; Running now (oldest start first); In review, CI
or deploy (review, merged and deploying); Queued, in the order they will start, each with its place
beside the status ("#1 next", "#2", plus "#N in project" when the project's own count differs);
Waiting on other tasks (says what for); and Finished, collapsed. Above the sections is a row of
buttons, one per group with its count ("2 need you", "2 running", …), that jumps to that group; it
appears when more than one group is shown. On a phone the status chips and the jump row each stay on
one line and scroll sideways. Newest created shows one flat table with no sections and no jump row.
Filters stay in the URL. A blocked or awaiting-approval row, in any order, has a line under the kind
and source saying why: the blocked cause, else the first line of the blocked reason ("No reason was
recorded." when there is neither), or "Waiting for your merge approval." A queued task that waits on
others says "Waits for {title} to merge." (title linked, cut to 60 characters; "and N more" for
several; "task {id chip}" when that task is not in the loaded rows). A review task's source reads
"review of parent task" (linked) and "at {7-character sha}". It is one line with an ellipsis on a
desktop and two at most on a phone. When onett does not answer (no reply or a 5xx), the page says so
instead of the browser's "Failed to fetch": with nothing loaded yet, "Cannot reach onett. Tasks will
appear when it answers." (and no "Loading tasks…"); with the list already loaded, the sections stay
and a muted line above them reads "Cannot reach onett. Showing the list from {time}." The Task page
does the same ("Cannot reach onett. This task will load when it answers." / "Cannot reach onett.
Showing this task as of {time}." under the header), and Retry and Cancel say "Cannot reach onett, so
nothing changed." A refusal (4xx) still shows the server's text and a 404 still shows Not found; the
notice goes away when the next request succeeds. Scenes `tasks_down` and `task_down` in `npm run
shots` show the first-load lines. While the list loads, grey bars stand in for the rows. A filtered
list with no rows says "No tasks match these filters." and offers Clear filters. "New task" opens a
modal: project, kind, title, body (textarea, Markdown), role (optional; lists agents), priority
(number). Columns: Status, Task, Stage, Project, Risk, PR (#123 link) and Updated. The Task cell
holds the title, then a line with the kind tag, the source and the agent's role, then, for a blocked
or waiting task, why it waits. Stage is nine small bars, one per stage, with only the task's own
stage coloured; a light runs along that bar while the task moves by itself. The stage's name follows
in words and, from the second attempt on, "attempt 2 of 3". The role and the attempts count are
shown in the Task and Stage cells. Each column but the title has a set width, so the columns line up
from one section to the next; the title takes the rest.

**Task detail** (`/tasks/:id`) — from the top: an **Inbox** back button; the task's state as a
pill (a mark and a sentence, "Waiting for you."; a stopped task says only "Blocked", "Rolled back" or
"Release failed", since the card below gives the reason); the title; one muted line: project · PR (a link)
· risk · role, and, once the task has run, an "Open conversation" link to `/chat/task/:id`. Then
the decision when something waits (see Needs you below), the journey, and two panels side by
side: **Story** and **Agent output** (the newest run's log, with a link to the run). Under those:
Cancel task and Retry for a task that is not blocked, the summary, attempt notes, body, **Runs**
(a run that is going now is a card with its elapsed time, a bar that shows whether output still
flows, and **Cancel**; then the table of every run), subtasks, and the facts beside them. Below that
is the journey: the nine stages (Queued, Agent run, PR open, CI, Review, Merge, Deploy, Health
check, Done; the last reads "Live" for a task that has a release), each with a mark: a tick when passed, a dot while moving, a triangle when it waits for
you, a square when it stopped, and a ring when not yet reached. Passed stages are joined by a green
line. CI is the automated checks on the pull request, and Review is a second agent reading the diff.
onett cannot tell which of the two is running while a task is in review, so both stages are lit and
the words say "CI and review". A task stopped by a failed release has passed Merge and stops at
Deploy, as on the track; after a rollback the words "Rolled back" stand under that stage. On a phone the labels give way to the marks and a caption, "Stage 4
of 9 · CI and review". The spark is drawn for a move seen while the page is open, not when the page
first learns the stage. Under the journey is one sentence: what happens next. When the task moves to another stage while the page is open, a spark travels from the old
stage to the new one. Needs you (only when something waits): a blocked task shows a callout titled
"Blocked 8h ago" with the reason and, under it, the underlying error in monospace clamped to three
lines with Show full error / Hide error. A task stopped by a failed release shows the Inbox's
card instead ("A release was rolled back" or "A release failed": What happened, as the story's
red lines with their times; Now; What to do next; **Open the incident task** when there is one;
no acknowledge button). Then each choice, with what it does before it is pressed.
Retry puts the task back in the queue with its attempts reset, cancels the reviews of the old
attempt that have not finished, and sends a note you add to the next agent. Cancel task stops its
live runs, rejects its pending approvals and cancels its subtasks; it can be retried later. A viewer
sees "Waiting on an operator" and "Only an operator can retry or cancel this task.", with no
buttons. A queued task in a paused project says so, and pending approvals appear with their decide
controls. A cancelled task shows a muted "Cancelled" callout with the cancel reason; a failed task
shows a "Failed" callout with the newest run's error; "No reason was recorded." shows when there is
neither. Then Summary. Story is a timed list, oldest first, each line with its time: queued from its
source; each run and how it ended (succeeded, failed, stalled, timed out, denied, cancelled,
interrupted or rate limited), with the run's summary or the first line of its error and an "Open
run" link; the push ("onett pushed the branch · PR #12"); each approval asked, and each decision
with its note; each deploy's start and its outcome (healthy; rolled back, with an "Open incident
task" link; or failed). The last line is the state the task is in now when that is blocked, done,
cancelled or failed, or "Queued again" for a task back in the queue after earlier runs; for other
states the list ends with its newest entry. Each approval decision is a line in the Story. Then
Attempt notes (N) (when onett appended any: lines that read exactly `## Attempt N: why` or `## Note
from the owner` / `orchestrator` are split out of the body, one disclosure each, newest first with
the newest open, such as "Attempt 2 · reviewer requested changes", and the content renders as
Markdown); Body (the text before the first note, when present); Runs (# is the attempt number in
start order, then status, harness · model, started, duration, cost and link; a task that is not
queued and has no runs says "No agent ran this task.", and a queued one says "No runs yet. A run
starts when the task is picked up."); and Subtasks (when there are any). The spec sheet sits beside
the main column from 960px, in a 300px column that stays in view; under 960px it follows Needs you.
It lists risk with its reasons, the pull request and branch, the merge commit once merged, attempts
(a task still in flight on its final try reads "3 of 3 · last attempt"), project, kind, role,
source, parent, created, updated and ID. An ID the server does not know (deleted, or a wrong link)
shows "Task not found", one line saying why, and a Back to tasks button instead.

**Run detail** (`/runs/:id`) — header: "role · project" with the StatusPill, and Cancel run on the
right while the run is active (operators only). Under it, muted: harness · model, then the task
title as a link and "Open conversation" (`/chat/task/:taskId`). Then, once the run has ended, the
ending note (below), and the time strip: the run's bar on its own axis. While the run is live it is
blue up to the last output, with a breathing head at its front, and amber after 5 minutes without
output; the axis ticks sit above it, and at the right of the ticks the elapsed time with "output 4s
ago" or "quiet for 7m". A finished run is one solid bar in its ending's colour: green when it
succeeded, red when it stopped itself (failed, stalled, timed out, denied), amber when it was rate
limited or interrupted, and grey when cancelled. The ending note sits directly under the header and
says why the run ended in one plain sentence: a 10px state mark, the word in bold, then the
sentence. A stop is tinted red and a wait (rate limited, interrupted) amber; a cancelled or
succeeded run has no tint. A succeeded run shows its summary, clamped to 3 lines; a succeeded run
with no summary has no note. A rate-limited run (the server stores it as `cancelled` with a `rate
limited:` error; the pill and bar say "rate limited") names the harness and, while onett holds it,
when a new run can start. Under the sentence the raw error shows in mono, clamped to 3 lines with
"Show full error" / "Show less" (not for an interrupted or succeeded run). The wording comes from
`src/lib/runEnding.ts`, which the Runs list shares for its pill. Actions sit on the right, and under
the text on a phone, in this order: **Show in log** (when the log has an `error` or `denial` line)
scrolls the log to the last one, turns Follow off, marks the line with a 2px stop-red left rule that
stays until you jump to the latest line, and moves focus to it; **Retry**, the Task detail control
with its optional note, when the run has a task whose status is blocked, failed or cancelled and you
can operate; **Newest run**, in place of Retry, when the task already holds a run that started after
this one; **Open task**; and **Open conversation** for a chat run. Under the time strip, a row of
facts (label above value): branch, cost, tokens, cache hit when there is one, started, duration, and
exit code once the run has ended. "More" expands workdir, session ID and run ID. The log is one
panel below the facts. On a desktop it fills the rest of the window, at least 22rem (352px at the
default text size), and scrolls inside, so new lines never move the page. On a phone it is a box
between 60% and 80% of the screen height inside a page that scrolls. Its toolbar says "Log", the
line count, a state word ("Live" while it follows the run, "Paused here" once you have scrolled
away, "Ended" when the run is over) and a "Follow" toggle (default on). Follow comes from where you
scroll: within 24px of the end it is on, and scrolling up from the end turns it off (the box
unticks), so a new line never pulls you away from what you are reading. Opening "show more" on a row
also turns it off, and scrolling back to the end (or pressing End in the log box, which takes
keyboard focus) turns it on again. While you are away from the end, a "Jump to latest" pill floats
12px above the bottom of the log box, with "N new" when lines have arrived since Follow turned off
(heartbeats not counted); it jumps to the end at once and turns Follow on. Ticking Follow does the
same. The pill is at least 44px tall on a phone. Lines that arrive while you watch fade in, and
while the run is live the end of the log says "waiting for the next line". Log lines: `text` plain;
`tool_use` with a green drawn chevron before it; `tool_result` muted, collapsed to 3 lines with
"show more"; `denial` on a red-tinted line with a "Denied" tag before the text; `prompt` (what onett
gave the agent to start the run) a muted block labelled "Prompt"; `owner` (a message from the owner)
a line labelled "You"; `stderr` muted italic; `error` red; `system` muted. The time gutter shows
absolute times, 4.5rem wide (3.5rem on a phone). Logs load from `/runs/:id/logs` and then append
`run.log` events for this run, deduplicated by `seq`. An ID the server does not know shows "Run not
found", one line saying why, and a Back to runs button instead.

**Approvals** (`/approvals`, the second page of the Inbox section) — the same decision card as the
Inbox, one under another. The scope is in the URL: pending by default, `?scope=all` for the
**All** side of the Pending / All switch in the header. Pending with nothing waiting shows one
muted line: "Nothing waits on you. Approvals appear here when a change needs your sign-off." "All"
splits the list into **Waiting** and **Decided** (newest decision first), each with its count; a
decided card shows its status pill and the note, and has no buttons, and its **What it covered**
opens the evidence as it was asked: the risk rules, what changed, the checks, the review and the
commit it covered. A pending merge card shows the change's files and checks live, with the same
"not available" and "No checks reported" words as the Inbox. The list is at most 920px wide so the
agent-written prose stays readable; full width under 760px.

**Runs** (`/runs`) — two tables, "Running now" (live runs, first) and "Ended" (the rest, in the
server's order, newest first). Both have the same columns. Status. Run: the task's title, which
links to the run's page, or "Chat with {agent}" for a chat turn; a line under it names the project
and the task's short ID (a link to the task), and for a run that did not succeed the first line of
why it ended. Activity: for a live run, a bar on a time axis shared by all live runs and sized to
the longest of them, blue up to the last output and amber for a quiet spell of more than five
minutes, with the elapsed time and "output 12s ago" or "quiet for 6m"; for an ended run, its
duration. Agent: the role, then harness · model. Started. Cost. Filters: project, status. On a phone
the status is the card's title row and the run comes second, because the stacked table always takes
the first column as the title. A section appears only when it has rows. With no runs at all the page
says "No runs yet" and what a run is; "No runs match these filters" appears only when a filter is
set, with Clear filters. While the list loads, grey bars stand in for the rows. When onett cannot be
reached, the last list stays on screen with its age, and a "Try again" button retries.

**Deploys** (`/deploys`) — releases still on their way (pending, deploying or verifying) sit above
the table, each with a three-stage track (Deploy, Health check, Live) that shows where it is, what
it is doing in words, and its notes and destinations. Every other release is a row of the table:
release (project, short ref, URL), Outcome (status pill, recorded reason, and the release log and
task links together), started, and how long it took. A failed or rolled-back row shows a small
track of where it stopped. One sentence above both says whether anything is in flight or stopped; a project whose last
release failed or was rolled back comes first, even while another release is in flight.
Chips filter by state (All, In flight, Failed or rolled back) and show counts; the project picker
filters the list, and both filters live in the URL. Release logs open in a wide dialog named
`Release {short ref} log`. On phones, each row stacks its outcome and actions above the time details.
The page announces first-load progress, keeps last-loaded rows visible when a refresh fails, and
distinguishes network errors, other load errors and denied access. An empty list is shown only after
a successful response; its message says whether a project filter is active. Project-choice failures
have a separate retry beside the picker.

**Signals** (`/signals`) — production errors that onett observed. Filters: project picker and a
"Show" chip row (All, No task, Has a task), each chip with its count. A one-line verdict gives the
total and how many have a task. Table: Title (links to the error; culprit and release sit under
it), Level (error and fatal in red), Events, First seen, Last seen, Project (with its observer
source), and What onett did (the task it opened, or "No task opened"). Rows that just arrived are
marked for a moment. An empty project says so and offers to show all projects; a filter that hides
everything offers to show all signals. A failed load keeps the last rows under a retry note.

**Friction** (`/friction`) — friction reports that agents filed about what slowed them down.
Filters: project picker and an Issue segmented control (Open, All, Closed), each with its count;
Open is the default. A one-line verdict gives the open count, how many were not filed as an issue,
and how many are closed. Table: Report (title, with the body clamped to two lines and a show-more
toggle), Project, Times reported, Where it went (issue link with an open or closed pill, or "Not
filed"), From run (the run that reported it), First reported and Last reported. An empty project
says so and offers to show all projects; an empty filter offers to show all reports.

**Loops** (`/loops`) — a background job the daemon runs on an interval, once per project. One flat
table, one row per loop and project, with the rows that need a look first (failing, late, never
run, held, then OK, then off). A one-line verdict above it says how things stand: "1 loop is
failing", "2 loops are late", "The line is paused", "All 5 loops ran on time", or grey "No loop has run yet"
when none has, with the counts
after it ("1 late · 1 of 3 on time", "2 held by the pause", "1 off"). Filter chips (All, Failing,
Late, Off) each carry a count, and the choice lives in the URL (`?state=`). Columns: Loop (the
readable name, with the id in small mono under it), Project ("all projects" for a loop that runs
across them), State (a pill with a word: "Failed" in red, "Late" in amber, "Held", "Not run yet",
"OK" or "Off" in grey or green), Last run (how long ago, with " · 3 items" when reported, or
"never"; a failed loop's error follows, clamped to a few lines with **Show full error** and **Hide
error**), and Next run ("in 4m 00s", "due now", "was due 12m ago" in amber for a late loop, or
"when the pause ends" for a held one; a thin bar shows how far through its interval the loop is,
drawn only for intervals of two minutes or more, under which the refresh is too coarse; "every
30s" sits under it). A loop is late once it is past its next due time by a grace of its own
interval, at least two minutes and at most thirty. While the line or its project is paused, every
loop counts as held, not late, except the ones that keep running through a pause (deploy watch,
prod watch, triggers). Operators get a **Run now** button per row ("Running…" while it runs), and
the line above says "Ran Issue Intake for onett." when it returns. Viewers see no button and a line
saying only an operator or an owner can run a loop by hand. With no loops configured the page says
so and links to Config's Loops group (`/config?section=loops`). A filter with no match says "No
failing loops.", "No late loops." or "No loops are off." with **Show all loops**.

**Triggers** (`/triggers`) — rules the owner writes that start the orchestrator on their own: on a
schedule, or when a new issue is opened in a project's repository. One sentence tops the page: red
"1 trigger’s last firing failed" (or "2 triggers’ last firing failed") when one did, with "1 on · 1 off"
beside it; otherwise blue "Next: Morning issue sweep in 17h 00m" for the earliest scheduled firing
still to come; otherwise green "1 trigger is on" ("waiting for the next issue" when only issue triggers are on) or grey "Every
trigger is off". Two columns. On the left, **Rules**: one card per trigger, sorted by name with
switched-off triggers last, and beside the heading "5 on · 1 off · 1 failing" (failing in red when
any). A card's left edge is yellow or red when its last firing was skipped or failed. Under its name
is a state pill with the words: green "On" (with "next in 17h 00m", or "waits for the next issue"),
yellow "Skipped its last firing", red "Last firing failed", grey "On · not fired yet" or "Off". The
name opens the trigger's own page; the project is a tag beside it. Three rows
follow. **When**: the schedule in words and its time zone ("Every day at 05:00 · UTC", "daemon's
time zone" when none is set), or "A new issue in owner/repo · label bug" ("any label" without one).
**Ask**: the prompt, cut at two lines. **Last**: the last firing, as "6h ago · scheduled 05:00 ·
Started", with "Open conversation" when it started, the reason in yellow or red when it was skipped
or failed ("Skipped: the factory was paused"), and "All firings", which also opens the trigger's
page; "never" before the first firing. A card whose last firing changed since the page last loaded is
marked with a short attention ring. On the right, **Recent firings**: the newest 50 firings of
every trigger from `GET /trigger-firings`, grouped under Today, Yesterday and dates, each with its
clock time, a pill reading "Started", "Skipped" or "Failed", the trigger's name (taken from the list of
triggers), what caused it ("scheduled 09:30", "run now by bcraig", or "issue #412" as a link to the
issue), and under it "Open conversation" or the reason. A firing that has just appeared fades in.
While the triggers first load, both columns show a skeleton in the shape of the rows. If they cannot
load, the page says "Cannot reach onett." (or "Could not load triggers.") with **Try again**. If the
firings fail, a line says so above the log. Under 760px the two columns are shown one at
a time, chosen with two buttons, Triggers and Firings; the choice is in the URL (`?tab=firings`).
With no triggers the left column says "No triggers. A trigger starts the orchestrator on its own, on
a schedule or when a new issue is opened." and, for an owner, offers two examples ("Every day at
05:00" and "A new issue is opened"), each with **Use this**; the right column says "Nothing has
fired yet. Each firing is listed here with what started it and what came of it." Only an owner sees
**New trigger** in the header and, on each card, **Run now** (schedule triggers only: an issue
trigger cannot be fired by hand), **Edit** and **Turn off** or **Turn on**. Everyone else sees "Only
an owner can add or change triggers." with the reason beside it (a trigger starts the orchestrator by
itself, so only a signed-in owner may change one), and no controls. Run now reads "Running…" until the server
answers, then a line says "Fired <name>.", or "Skipped <name>: <reason>." when the firing was
skipped. Turn off and Turn on save at once. Clock times are the browser's; the time in "scheduled
05:00" is in the trigger's own zone. A trigger with no zone of its own runs in the daemon's zone,
which the browser does not know, so its times are shown in the browser's zone: right when the two
are the same.

**New trigger / Edit trigger** — one dialog for both. A new trigger has Name and Project, then
**Starts**: "On a schedule" or "On a new issue". Kind and project cannot be changed later, so
editing shows them as one sentence instead ("Schedule trigger for home-lab. The kind and the
project cannot be changed; make a new trigger for another one."). A schedule has **Repeats**:
Every day (with a time), On chosen days (a time and seven day buttons), Every few hours (1, 2, 3,
4, 6, 8 or 12), Every few minutes (5, 10, 15, 20 or 30), or Custom (a five-field cron
expression, checked by the server on save); and **Time zone**, a list that starts with "Daemon's
time zone" and, for a new trigger, has the browser's zone chosen. The time is typed as 24-hour
HH:MM. Under the fields a note says the schedule back in words and shows the cron it saves
("Fires Monday to Friday at 09:30, UTC time. Saved as cron 30 9 * * 1-5"), or what is still
missing ("Choose at least one day."). The page writes and reads only these shapes
(`src/lib/triggerSchedule.ts`); any other stored expression opens as Custom and is shown as it
is. An issue trigger has **Label** (empty for every new issue) and a note with the rules: only
issues opened by an owner, member or collaborator count, only those opened after the trigger was
last turned on, and never issues that issue intake takes or onett's own friction issues. Then
the **Prompt**, and an **On** tick, which is set for a new trigger and always sent (the API's own
default is off). Editing sends only the fields that changed, because sending "on" again would
restart an issue trigger's watch from now. A problem the server finds (a bad cron or zone) shows
under the form.

**Trigger detail** (`/triggers/:id`) — a link back, "All triggers", above the name; then the name with
its status pill (OK, Skipped, Failed, Not fired yet or Off), and for an owner **Run now** (schedule
triggers only), **Edit**, **Turn off** or **Turn on**, and **Delete**. A viewer who is not an owner
sees the same "Only an owner can add or change triggers." paragraph as on the list and no buttons.
Delete asks first: the button reads "Confirm?" for three seconds
and a line says "Deletes the trigger and its firing history. Its conversation stays in Chat.";
afterwards the page goes back to the list. Under the header: the kind and project, and "Open
conversation" once the trigger has fired (every firing of a trigger goes to one conversation). One
sentence says what happens next: blue "Next firing in 17h 00m" with the time and zone beside it ("Due now" once that time has passed), grey
"Off" with "It does not fire until it is turned on." for a switched-off schedule, "No next firing
reported" when the server reports none, or "Waiting for the next issue" with the repository and label
for an issue trigger. A sheet of facts: for a schedule, When (in words, or "Custom schedule"), Time
zone and Cron; for an issue
trigger, When, Repository (a link), Label and "Issues since", the moment from which new issues
count. Then the **Prompt**, as plain text, and **Firings**, newest first, the newest 200: When
(date and time, with "6h ago"), Why ("Scheduled for 05:00", "Run now by bcraig", or "Issue #88"
as a link) and Outcome (a pill, started, skipped or failed, with the reason beside it). Before
the first firing: "This trigger has not fired yet." While the firings load, a skeleton shows in their
place. An unknown ID shows "Trigger not found" and a
way back to the list.

**Users** (`/users`, owners only; anyone else is sent to the Inbox) lists every account that can
sign in to this onett; the role decides what each one may do, and a line under the heading says so.
It is a table with a row per account:
- Columns: username (your own row says "(you)"), role, added (a relative time, or a calendar date
  once it is 30 days old; the full timestamp shows on hover) and actions.
- **Role** is a select that saves as soon as it changes. It says "Saving…" while the change is in
  flight, then "Saved" beside it for a few seconds. Changing your own role reloads your session, so
  the menus match it.
- **Set password** (not on your own row) opens a password field under that row, with Cancel and
  "Set password" in a footer. A short password is named once its field is left. Your own password
  is changed from the account menu's "Change password", which asks for the current one; your row
  says so.
- **Remove** opens a dialog titled "Remove <name>?". It says the account will no longer be able to
  sign in, and that this cannot be undone: to give access back, the account must be added again
  with a new password. Its buttons are "Keep <name>", which has focus first, and "Remove <name>".
  The only owner's row has no Remove button, and says "The only owner cannot be removed."; the
  server refuses that change too.
- **Add user** opens a form above the table with username, password (at least 12 characters) and
  role (default Operator; a line under the field says what that role may do). Its footer has Cancel
  and "Create user", which reads "Creating user…" while it saves. A refused request shows its error
  in the form.
- A refused change, such as demoting or removing the last owner, shows the server's message in
  that user's row.
- If the list cannot load, the page says why and offers "Try again".

Under the table, a short legend says what each role may do: a viewer reads everything and can
change their own password; an operator also approves merges, retries and cancels tasks, and chats;
an owner also changes settings, users and triggers.

**Agents** (`/agents`) lists every configured agent, one row each. An agent is a named role that
tasks are sent to: it has a harness (the program that runs it, such as Claude Code), an optional
model, and a prompt (the instructions it is given). Enabled agents come first; removed ones sit
under a "Removed" heading. A line above the list counts them, such as "3 agents · 1 customised ·
2 commands missing · 1 removed", with only the parts that apply. Anyone can read the page. Viewers
see "Only an owner can add or change agents." above the list, and no buttons.

Each row shows:
- its title (or the name when it has none, with the name beneath), its description, and a badge:
  **built-in** (shipped with onett), **edited** (a built-in changed in `onett.yaml`), **custom**
  (written by you) or **removed** (switched off);
- **Runs on**: "Enabled" or "Role removed". For an enabled agent, its harness and type, its model
  ("Harness default" when unset), and whether the harness's command was found: "Command found",
  "Command missing", "No external command required" (the fake harness, used in tests) or "Command
  check unavailable". A missing command asks the owner to check the harness command on the daemon
  host; this check does not prove that the provider or model will answer. A removed row omits
  these checks;
- **Used for**: the kinds of task sent to this agent, or "Not used by any task.";
- when its prompt file cannot be read, "Prompt could not be loaded", with the error under "Show
  details".

**Role details** is collapsed by default. It holds the **Context** files and **Tools** rules when
they are set; the effort and permission mode (each "harness default" when unset); **Used for**, one
line per route with the project when one is named (a route is a rule in `onett.yaml` that sends a
kind of task to an agent); and the prompt, its first 8 lines with "Show full prompt" to expand it.
An edited built-in whose prompt no longer gets onett's updates says "Customized: no longer receives
onett's prompt updates." For it, "Compare with built-in" puts the built-in prompt beside the
customised one (stacked on a phone). Lines that only one side has are marked on that side, and a
count says how many differ ("3 lines differ", or "Same as the built-in").

An owner also gets:
- **New agent** (in the page heading) opens the editor at the top of the list. The editor is
  grouped:
  - *Who it is*: the name (required, and refused when another agent already has it; the message
    sits under the field), **Start from** (copies another agent's settings and prompt into the
    form, or "Blank"), a title and a description.
  - *What it runs on*: the harness (only the configured ones), model, effort and permission mode.
    The model is a text box that suggests that harness's models (Claude Code's `opus`, Codex's
    `gpt-6.2-sol`) and takes any other. Effort and permission mode are dropdowns of the chosen
    harness's own values, from `harness_choices` in `GET /config/document`, with "Harness default"
    first; a permission mode that skips safety checks says so. A harness that lists none (exec)
    gets text boxes. Picking a harness of another type clears those three, since their values
    belong to the old harness.
  - *What it reads and may use*: context and tools, one per line, and args, one per line.
  - *Prompt*: written here, or a reference such as `builtin:triager` or a path to a Markdown file.

  Its footer has Cancel and "Create agent" (or "Save agent" when editing), and stays in view while
  the form scrolls. Cancel asks "Discard your changes to this agent?" when anything was typed. A
  refused save keeps the editor open and shows the server's reason above the footer. When the
  editor closes, focus returns to the row's Edit button, or to "New agent".
- **Edit** on an enabled row opens the same editor in place of that row, with the name fixed.
- **Remove** on a built-in or edited agent switches it off after a second click ("Confirm?").
  Before the click, the row says which routes Remove will also drop, and which agent each kind of
  task then uses. Remove drops those routes in the same save, because the server refuses routing
  that names a missing or disabled agent. A removed row can be restored from the Removed list,
  where it shows only **Restore**. The chief of staff, the agent that answers chat, has no Remove,
  because chat needs it.
- **Delete** (custom agents) and **Reset to built-in** (edited agents) open a dialog that names the
  agent and says its settings and prompt are removed from `onett.yaml` and that this cannot be
  undone. The button "Keep it as it is" has focus first. Reset puts the agent back on the built-in
  one.
- A saved change shows "Saved" on that row for a few seconds. A refused one shows the server's
  reason under that row's buttons, and changes nothing.

**Config** (`/config`) shows the path of the config file, `onett.yaml` (the file that holds all of
onett's settings), and the redacted copy of it as highlighted JSON: keys in the info colour,
strings in the ok colour and numbers in the warn colour. Redacted means secret values are taken
out. Everyone sees the note "Only an owner can change settings. Secrets are hidden." Operators also
get a Reload button. An owner gets the editor. Four tabs in the page heading choose the view,
**Visual**, **Setup**, **YAML** and **Secrets**, and **Reload from file** makes the daemon read the
file again.

- **Visual** (the default). The settings of `onett.yaml` sit in groups in a list on the left, in
  the order Projects, Agents & routing, Policies, Limits & budget, Loops, Goals, Self-update,
  Channels & notifiers, Chat, Server, then Users (a link to the Users page; users are not in the
  file). The table that says which settings each group shows is `web/src/lib/configGroups.ts`; its
  test fails when a setting is in no group or in two. The active group's settings are on the
  right. Each group shows the number of unsaved changes it holds, with a warning mark, and a
  separate mark when a setting in it has a problem. On phones, the group list becomes a **Settings
  group** select, whose options carry the same counts.
  - **Find a setting** is the search box above the group list. It matches a setting's name, help
    text and config path, never its value. While a search is on, each group shows how many of its
    settings match, and groups with none are dimmed. Matching rows and headings are marked
    **Match**, and a project's subsections that hold a match open. A line above the settings says
    how many match in the open group; when the open group has none, it lists the groups that do as
    buttons. When nothing matches, it says so and offers **Clear search**. Enter jumps to the first
    match, and Escape clears the box. The query is kept in the address as `?find=`. The matching
    logic is `web/src/lib/configFind.ts`.
  - Each setting is a row. Its name, help text and config path (where the value is written in the
    file, such as `server.addr`) are on the left, and its control is on the right. A setting you
    have edited is marked **Unsaved** until it is saved or discarded.
  - A setting with a built-in default shows it as the input's placeholder ("default: 15m") while
    unset, and once it is set a "Reset to default" link removes the key again. A number, text or
    duration setting is an input; a checkbox is "On", with a "Default: on" note while unset when
    leaving it out of the file means on (a loop's `enabled`, friction's `auto_file`, a deploy's
    `auto_rollback`); clearing an input removes the key. A value written as `${NAME}` shows as text
    with a note that onett reads that environment variable.
  - A setting with fixed choices, such as a notifier's `type`, is a dropdown. A list has a row or a
    card per item, with Remove, and an Add button; a list entry (such as a channel or a notifier)
    is removed at once with no question, and Discard in the bar brings it back. A map has one card
    per entry, with Rename and Remove, and a form at the end to add one. Remove asks first, in the
    entry's own row: "Remove <name>?" with Remove and Keep.
  - In Projects, each project starts as a closed row with its repository, branch, deployer and
    check count. **Edit** opens Basics first; the other subsections can be opened independently.
    Validation problems open the subsection that contains them. The nine subsections are Basics,
    Before every task, Environment for agents, Deploy, Watch production, Issues, Agents and routing
    for this project, Loop overrides, and Advanced. Loop overrides show only configured overrides;
    adding one writes it under `projects.<name>.loops.<id>`. Basics keeps the merge policy field
    and provides a four-row instructions box. Advanced explains how a custom path uses a dedicated
    checkout and what Git settings, the origin remote and branch checkout may change.
  - The projects map is the exception to the add form: its place holds a muted line that links to
    the Add project dialog on the Projects page (`/projects?add=1`), because onett checks a
    repository before it saves a project. The Agents map also names the built-in agents the file
    does not write (they are in effect without an entry), so a fresh install's empty list is not
    read as no agents.
  - The `options` of a notifier, channel, deploy block or observer show the fields of the selected
    `type`. A harness shows only the provider section of its own type: `claude` on a `claude-code`
    harness, `codex` (full access, app server) on a `codex` one, `agy` on an `agy` one, none on
    `exec` or before a type is picked. A section of another type that the file already holds stays
    visible, so the owner can clear it (the server refuses it). The table is
    `web/src/lib/harnessSections.ts`.
  - A setting that names an environment variable for a secret is a picker: a box that suggests the
    known names (marked set or not set), accepts a new name written in capitals, and offers a
    suggested name when empty (such as `TELEGRAM_BOT_TOKEN`). Beside it, Set value (or Replace)
    stores the secret through the Secrets API, with the same write-only rules. That is separate
    from the config edit: the name still needs the Save bar. Changing `type` keeps the options the
    new type also has and asks before dropping the rest; with no `type`, or one this onett does not
    know, `options` is edited as JSON. Any other value with no simple form is edited as JSON.
  - Each entry of `notify` and `channels` has a **Send test** button. It sends one clearly labelled
    test notification (a notifier) or message (a chat channel) through the saved entry and shows the
    result beside the button; a failure shows the reason without any secret. It is disabled with
    "Save first" while that entry has unsaved edits, because the daemon tests what is saved.
  - In the **Channels & notifiers** group, an **Open Setup** link takes the owner to the guided flow
    for Telegram, Discord and ntfy on the Setup tab.
  - A **Save bar** sits at the bottom while there are unsaved edits. It says how many there are,
    with **Review**, **Discard** and **Save**. Review lists each change as the old value → the new
    value ("not set" when there was none, "removed" for a deleted entry). While the save is running
    it says "Saving…", and afterwards "Saved and reloaded." for a few seconds. After a save or a
    Discard, keyboard focus moves to the notes above the settings.
  - A refused save turns the bar red: "Not saved. N unsaved changes", with **Show why**, which
    scrolls to the notes above the editor. The notes list each problem with its config path, and
    each problem is also shown under its field. **Show** opens the group that holds that setting,
    scrolls to it and highlights it for a moment. A save writes nothing when the file changed on
    disk since the page opened (a note offers **Load the latest**, which discards your edits) or
    when the result would be invalid.
  - Settings that take effect only after a restart are named in a note until dismissed. The note
    has a **Restart now** button that asks first, restarts the daemon (`POST /restart`) and waits
    for it, at the new address when `server.addr` changed, then reloads the page there (it says so
    if the daemon is not back within a minute).
  - A link can open one map entry: `/config?section=projects&entry=onett` (`section` is a group id;
    an older top-level key such as `routing` still opens its group) opens that group and scrolls to
    the `onett` card, which gets an info-coloured outline (Projects' Edit settings uses it).
  - **Keeping unsaved edits.** Visual edits are kept in this browser tab, for the signed-in person
    only, so leaving the Config page for another page, or reloading, does not lose them. Each draft
    is tagged with the file version it was made against. It is restored only while the file on
    disk is still that version; otherwise a note says the file changed, and the edits are not
    restored. On coming back, a note says how many were restored and asks you to review them before
    saving. A value typed into a setting that should hold the name of a secret's variable, and that
    is not a valid name (most likely the secret itself, pasted by mistake), is never kept in the
    draft and is hidden in the Review list. The browser asks for confirmation before the tab is
    closed while there are unsaved edits. Discard and a successful save remove them, and so does
    moving between the Visual, Setup, YAML and Secrets tabs, which asks first.
- **Setup** is a guided flow for Telegram, Discord and ntfy. It has numbered steps, and a finished
  step shows a tick. It explains how to get the bot token and your user ID, takes the token in a
  password field and stores it through the Secrets API (as `TELEGRAM_BOT_TOKEN`,
  `DISCORD_BOT_TOKEN` or `NTFY_TOKEN`, or the variable the entry already names), writes the same
  config entry `onett init` writes, and has a test button. The token is sent once, the field is
  emptied at once, and nothing shows it again. An existing entry of that type is edited instead of
  duplicated, and the server's validation problems are listed under the Save button.
- **YAML** edits the raw text of the file in a plain text box, read from the server each time the
  tab opens. Tab inserts two spaces, as YAML wants. It has the same bar, notes and keeping of
  unsaved edits, with one difference: a YAML draft is restored only if the file on disk is still
  the version it was typed against. Otherwise a note says the file changed while you were away, so
  your earlier YAML edits were not restored. Switching tabs with unsaved edits asks first.
- **Secrets** manages `secrets.env`, the file of values such as bot tokens, kept apart from the
  config. It is write-only. The table has a row per name:
  - **Status**: "set" or "not set", with a mark. A name that a setting needs but that is not set
    says so, with how many settings need it.
  - **Source**: `secrets.env`, or the daemon's own environment, which wins and is marked "shadowed"
    when it also holds the name.
  - **Used by**: the config paths that use the name.
  - **Actions**: **Set** (or **Replace** when set) opens a password field under the row, cleared
    after saving. **Delete** (only for values in `secrets.env`) opens a dialog that names the secret
    and lists the settings that use it, with "Keep <name>" first and "Delete <name>" second. A value
    that comes from the daemon's own environment cannot be deleted here, and the row says so.

  Values are never shown. **Add a secret** takes a name in capitals (such as `TELEGRAM_BOT_TOKEN`)
  and a value. A saved secret applies at once, including to chat bots and notifiers. "Reload from
  file" makes the daemon read the file again.

## Screenshots for UI PRs

Every PR that touches `web/` shows before and after screenshots at desktop and phone width, and
the author (and the reviewer) looks at them. The two Playwright configs for the mocked checks
(`playwright.config.ts`, `playwright.shots.config.ts`) each pick a free port when they start, so
runs in parallel worktrees never collide; set `ONETT_MOBILE_PORT` or `ONETT_SHOTS_PORT` to pin one.

Every chat UI PR shows before and after screenshots. One command takes them; who publishes them
depends on who is working:

- **An agent that onett runs** (`ONETT_OUTBOX` is set in its environment) holds no GitHub access
  and cannot run the script below. It copies the PNGs into `$ONETT_OUTBOX/shots/before/` and
  `$ONETT_OUTBOX/shots/after/`, and onett publishes them with the run; see "Agents that onett
  runs" below.
- **A person, or an interactive agent that can push to the repository**, publishes them with
  `scripts/pr-shots.sh`:

```sh
cd web && npm run shots:chat && cd ..    # on the base commit
scripts/pr-shots.sh before
cd web && npm run shots:chat && cd ..    # on the PR head
scripts/pr-shots.sh after
```

`npm run shots:chat` builds the UI and runs `web/e2e/chat-shots.spec.ts` against `vite preview`
with the same in-browser mock as the mobile check, so no daemon is needed. It captures eighteen
scenes (among them `chat-thread`, `chat-list-states` (one list row per state), `chat-running`, `task-thread`, `chat-empty`, `chat-error`,
`chat-loading`, `chat-offline` and `chat-offline-load` (the event stream is down, so a running turn
reads "Lost contact with onett" and a conversation that cannot load says "Cannot reach onett"), and the focus scenes `composer-focus`, `composer-keyfocus`, `task-thread-focus` and
`chat-empty-focus`, which click into the composer and type, or Tab to its first control) in four
variants each (desktop 1280x800 and iPhone 390x844, light and dark): 68 PNGs in
`web/e2e-results/chat-shots/<scene>-<variant>.png`. The clock is frozen and animations are off, so
two runs of the same code give the same pixels. It is not part of `npm run test:mobile`.

`scripts/pr-shots.sh <label>` copies those PNGs to a branch `pr-assets/<current-branch>/<label>`
(an orphan branch, created on first use) in a temporary git worktree, pushes it, and prints a
Markdown table with permanent `raw.githubusercontent.com/<repo>/<commit-sha>/...` image links.
Paste the `before` and `after` tables into the PR description. Your own branch and working tree
are not touched, and the worktree is removed when the script exits. The script reads only
`web/e2e-results/chat-shots/`, so it publishes the chat shots and not those of `npm run shots`.
Never merge a `pr-assets` branch.

### Any other page: `npm run shots`

`npm run shots:chat` covers only the Chat page. For every other page (Inbox, Projects, Goals,
Tasks, Runs, Approvals, Deploys, Signals, Friction, Loops, Triggers, Agents, Config, Users, and a
task, run and goal detail page), use the same mocked approach, which needs no daemon and no token:

```sh
cd web && npm run shots
```

It builds the UI and runs `web/e2e/page-shots.spec.ts` (config: `playwright.page-shots.config.ts`,
free port, pin it with `ONETT_PAGE_SHOTS_PORT`). The spec reads the routes from `src/App.tsx`, so a
new page is shot without editing it, except that a route with a `:param` needs an id in its `PARAMS`
table. It signs in as an owner, so Agents, Config and Users show data. Each page is shot at desktop
(1440x900) and phone (390x844), dark and light, into
`web/e2e-results/shots/<route>-<desktop|phone>-<dark|light>.png`; `/` is `overview`, and a detail
route carries its id, for example `tasks_<id>-phone-light.png`. Extra shots show an empty Tasks and
Runs page (`tasks_empty`, `runs_empty`), the Inbox with one project (`overview_one_project`), the Inbox when the daemon does not answer
(`overview_down`: every GET but the sign-in state aborts) and one still waiting for its lists
(`overview_loading`; the only scene allowed to show "Loading…"; the scene names `overview_*` are the
Inbox's older ones and are kept so before and after shots pair up). The Inbox also has
`inbox_stress` (30 tasks, five awkward needs: a 400-character reason with no spaces, a rolled-back
release, a failing loop), `inbox_track` and `inbox_track_stress` (the opened track, the latter with
"+N more"), `inbox_stage_list` (a stage's task list), `inbox_problem` (one problem's decision,
alone on a phone), and Approvals as `approvals_pending` and `approvals_all`. The approval card's
files and checks come from a mocked `GET /tasks/{id}/change` (`taskChange` in
`e2e/page-fixtures.ts`). Also a
chat run with no task (`runs_<id>`) and a goal check-in conversation (`chat_<id>`). For Triggers
there are an empty page (`triggers_empty`), the read-only list and trigger page a viewer sees
(`triggers_readonly`, `trigger_readonly`), the phone's Firings tab (`triggers_firings`), the dialog
for a new trigger and for editing one of each kind (`triggers_new`, `triggers_edit_schedule`,
`triggers_edit_issue`: a scene's `press` names a button to press before the shot), and an issue
trigger's page.

The shots cut each page at the window height, so anything below the fold is not in them, and a
cut-off edge can look like a bug. For long pages, lists and anything below the fold, run
`SHOTS_FULL=1 npm run shots`: it captures the whole scrolling page (the same as `shoot-live.mjs
--full`) into `web/e2e-results/shots-full/` with the same file names, and leaves the default shots
untouched. A chat thread scrolls inside its own panel, so it is not lengthened by this.

The data is `web/e2e/page-fixtures.ts`: the shapes a real daemon holds (chat runs with a
conversation and no task, goal check-ins started by the daemon, 60+ character branch names, long
role names, an image attachment, timestamps from minutes to days old, done, blocked and active
goals, deploys with and without notes, snake_case loop names, multi-paragraph agent prompts). Add
a case there when a page breaks on a data shape the fixtures do not have. `fixtures.ts` is the
opposite, layout-stress data for `npm run test:mobile`.

The clock is frozen, the timezone is UTC, animations are off and the browser rasterises in software,
so two runs of the same code give identical PNGs, and it can run at the same time as
`npm run test:mobile`. Take the shots on the base commit and on your head and look at the pages you
changed. An agent that onett runs then copies those PNGs to `$ONETT_OUTBOX/shots/before/` and
`.../after/` (see below; at most 48 files, so only touched pages). `shoot-live.mjs` shows the same
pages with real data but needs an API token that worker agents do not hold.

### Agents that onett runs: `$ONETT_OUTBOX/shots/`

Worker agents (the agents that onett runs, as opposed to a person or an interactive agent) hold
no GitHub access and cannot run `scripts/pr-shots.sh`. They copy the PNGs, from either command,
into `$ONETT_OUTBOX/shots/before/` and `$ONETT_OUTBOX/shots/after/` instead. When onett publishes
a run, it pushes each label directory (only plain `*.png` files, at most 48 of 8 MB, no symlinks)
to the same `pr-assets/<branch>/<label>` branch and adds a "Screenshots: <label>" section of
`raw.githubusercontent.com` image links to the PR description. This needs a GitHub project
(`repo: owner/name`); a failure is logged and does not fail the run.

#### Capture and export the baseline

From the repository root, use the run's base ref (`ONETT_BASE_REF`) to extract a disposable
checkout into a fresh directory under `$ONETT_SCRATCH`, outside the task checkout. This keeps the task branch
and its edits available for the after shots. Run the steps in the same Bash or Zsh shell.

```sh
scratch=$(mktemp -d "${ONETT_SCRATCH:?}/shots.XXXXXXXX") &&
  (set -o pipefail; git archive "${ONETT_BASE_REF:?set the base ref}" | tar -xf - -C "$scratch")
```

After extraction succeeds, install dependencies from the base's lockfile and capture in the
foreground. Use `npm run shots:chat` for Chat and `npm run shots` for other pages. If both are
touched, run both.

```sh
(cd "$scratch/web" && npm ci && npm run shots)
```

Once capture succeeds, export the touched pages' PNGs in a separate step. For example, these
commands export the Inbox at both widths and in both colour schemes:

```sh
mkdir -p "$ONETT_OUTBOX/shots/before" &&
  cp "$scratch/web/e2e-results/shots"/overview-{desktop,phone}-{dark,light}.png \
    "$ONETT_OUTBOX/shots/before/"
```

For Chat, select the relevant PNGs from `web/e2e-results/chat-shots/` in the scratch checkout.
Capture after shots from the task checkout and export them to `$ONETT_OUTBOX/shots/after/`.
Open the exported images and check them before reporting.

Leave the scratch checkout in place. `$ONETT_SCRATCH` is a directory onett makes for each run
outside the worktree and deletes once the run has ended. Never delete it yourself: some agent
CLIs refuse `rm -rf`, and a refused command blocks the task. The usual rule still applies to
every command: if a tool denies it, stop and report the denial without retrying or working
around it.

### Real-app shots: `scripts/shoot-live.mjs`

`npm run shots:chat` shows mocked data. To see the real app with real data, point
`web/scripts/shoot-live.mjs` at a running daemon:

```sh
cd web
ONETT_API=http://127.0.0.1:7777 ONETT_TOKEN="$(onett token)" node scripts/shoot-live.mjs
```

It writes `<route>-<desktop|phone>-<dark|light>.png` to `web/e2e-results/live-shots/` (`--out DIR`
to change it): 1440x900 and 390x844, in both colour schemes. The default routes are every route
in `src/App.tsx`, plus one detail page each (task, run, goal, chat) using the first id the API
returns; a detail page with no data is skipped with a note. `--routes /tasks,/runs` picks
routes, and `--full` captures the whole scrolling page instead of the first screen.

The live event stream needs a session cookie, which a token is not, so the script answers the
WebSocket locally (it accepts and confirms subscriptions). The sidebar light therefore reads "live"
in these shots, but no live events arrive.

An API token cannot read owner-only data, so Agents, Config and Users show "forbidden" in these
shots. That is on purpose: giving the token (or a screenshot mode) owner powers would break the
rule that an agent cannot reach the owner's settings. The script prints a `note:` for each route
that got a 403, so it is not mistaken for a UI bug; use `npm run shots:chat`-style mocks to
design those pages.

It cannot change anything: the browser aborts every request that is not a GET. It sends
`Authorization: Bearer $ONETT_TOKEN` on API calls and never prints the token. A token is not a
session, so `GET /api/v1/auth/state` is answered locally with a signed-in owner; pages that need
a real owner session (Agents, Config, Users) therefore show `forbidden` for their data. It needs
Chromium from `npx playwright install chromium` (or the cache Playwright already has). Worker
agents hold no API token, so they use `shots:chat`; use this against your own daemon, never a
shared one you do not own.
