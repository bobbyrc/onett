# Round 3, direction 4: Thread

**Open `index.html` in a browser.** It plays the same scripted day as round 2 and loops. "Prototype
controls" switches to a busy day or a first run, restarts, changes speed and cuts the live
connection.

## Concept

The home screen is the conversation with the orchestrator (the agent that runs the factory for
you). The message box is the main control: you start work by saying it, and you ask instead of
looking things up.

- **You type; onett acts.** "Add a /healthz endpoint" becomes a task. It appears in the
  conversation as a live object: a card whose bar fills as the task moves through the stages,
  wherever it sits in the thread. Click it for the task's whole story.
- **Onett comes to you.** When something needs you, onett posts the whole decision into the
  conversation: the same evidence card as in Inbox, with its buttons. Once decided it folds down to
  one line ("You approved the merge · 14:02:17").
- **Nothing waiting can scroll out of reach.** Above the message box a tray lists what waits
  ("2 need you") as chips; a chip jumps to its card. Under it are things you could say next, taken
  from what is true now ("Why is ... blocked?", "What shipped today?").
- **The factory sits beside the conversation** (on a phone: a second tab): the sentence, what
  needs you, the nine stages with counts, and what is moving.

One rule is visible in the design: **typing never approves anything.** Ask it to "approve the
merge" and it answers that it cannot take that decision and points to the card. In onett an
approval is a person's decision; the agent is refused it. Only the button on the card approves.

Cards and one-line notices are posted by onett's own code and are marked "onett"; answers written
by the agent are marked "Orchestrator".

## State to effect

Colours and shapes as in Inbox and round 2.

| State or event | What you see | Motion | With reduced motion |
|---|---|---|---|
| Task queued (by you) | your message, a tool row "onett task add", then the live object | the tool row spins then ticks; the object pops in | appears |
| Agent running, and every later stage | the object's stage word and bar; the stage counts beside | the bar grows to the next stage; a spark travels down the stage list | bar and counts jump |
| Agent streaming | words arrive with a cursor; the message box says "Orchestrator is working" and its border turns blue | words fade in | no fade |
| Tool call running | a row with the tool, its argument, a spinner and a timer | spinner, then a tick | static mark, then tick |
| Waiting on the owner | a card from onett with the evidence and buttons; an amber chip in the tray; the count beside | the card pops in; jumping to it from a chip flashes its edge | card appears |
| Decided | a stamp on the card, then a one-line receipt in its place | stamp lands; card folds | replaced |
| Blocked by a denial | a red card (what was tried, why, what each choice does); a red chip; a suggestion "Why is ... blocked?" | as above | as above |
| Health check failed, rollback | a red line "Health check failed on ... Rolling back.", then a red card with timed steps and the next step | line rises in | appears |
| Shipped | a green line "Shipped. ... is live and healthy."; the object turns green and full | bar completes | changes |
| New messages while you read further up | a "New messages below" button; the thread does not move under you | | same |
| Line paused, connection lost, theme | as in Inbox | | |

## Tokens

The same shared look as Inbox (`../kit.css`, which is round 2's Line look). See
`../inbox/README.md`, "Tokens".

## What it costs to build

No new package and no new font.

- **Builds on what exists:** the Chat page, its composer and its streaming transcript are already
  in the product; this makes that page the home screen and adds live objects and decision cards
  to it.
- **Needs new data or behaviour (decisions for the owner):** the same two API additions as Inbox
  for the full evidence card (changed files with sizes, CI check results). Also: decisions and
  notices posted into a conversation by onett itself, a home conversation that is always there,
  and task objects that update inside old messages. Those are larger changes than Inbox needs.
- **Costs to know about:** every question is an agent turn, which takes seconds and spends budget;
  looking at a list costs nothing. On a rate-limited day the home screen's main control is slow.
- **Weaker than Inbox at:** seeing all that waits at once (five decisions are five cards spread
  through a thread; the tray is the remedy), and at a one-second glance on a phone, where the
  factory is a second tab.
- **Not shown:** grouped blocked tasks, failing loops and blocked goals; choosing the agent or
  model for a message; Work, Operations and Settings.
