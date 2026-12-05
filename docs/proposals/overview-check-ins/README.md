# Overview check-ins

The owner should be able to open Overview, see whether the information is current, find the first decision, and see what is moving. The board answers those questions on a good connection, but its first recommendation is harder to follow than the later ones, and a failed refresh can leave a reassuring headline above older data.

## What was checked

The [product brief](../../../PRODUCT.md) puts decisions first, requires the same information on phone and desktop, and calls for explicit stale states. The [design system](../../../DESIGN.md) assigns colour to state and pairs it with a visible label. The existing [board proposal](../overview-ui/README.md) and [UI guide](../../ui.md#pages) document the lane layout, grouped problems and decision handoffs.

For cycle 1 (task `01a23dd7-4af9-7222-9c54-8aba48ee6a7f`), the local task branch ends at `52ce8fa8` with no task-specific commits. The original report was unavailable. The earlier board proposal is the available historical context, and its findings are not attributed to cycle 1. [PR #509](https://github.com/bobbyrc/onett/pull/509) is present at `b45c64d3`. It established the empty setup copy, the owner’s project action, and the guard against declaring a populated board clear before the problems and approvals lists settle. Those remain the baseline.

### Check-in walkthrough

Screenshots show the current build with a locally mocked backend and a fixed clock. All names, paths and work items shown are fixture data. No daemon, credentials or live data were used. The captures are first-screen views at 1440 × 900 and 390 × 844. The light-theme examples below have matching dark-theme captures in the screenshot runner output.

| Step | What the owner sees | Desktop | Phone |
| --- | --- | --- | --- |
| 1. Open a fresh install | “No projects yet”, then the owner’s “Add a project” action. The first decision is clear. | [Fresh](shots/fresh-desktop.png) | [Fresh](shots/fresh-phone.png) |
| 2. Wait for the board | “Loading…” protects the answer while the key lists are pending. The orchestrator and activity can already render from their independent requests. | [Loading](shots/loading-desktop.png) | [Loading](shots/loading-phone.png) |
| 3. Find the first item | The crowded board says “Start there.” in plain text and links later items. “Blocked on onett” precedes two widgets links in the sentence, while its row follows them in the board. | [Crowded](shots/bad-desktop.png) | [Crowded](shots/bad-phone.png) |
| 4. Check progress or a pause | Desktop exposes run details beside the needs. On phone, the busy view puts details at the foot of the first screen, and the crowded view puts them below it. The paused view provides a visible Resume action for the fixture owner. | [Busy](shots/busy-desktop.png) · [Paused](shots/paused-desktop.png) | [Busy](shots/busy-phone.png) · [Paused](shots/paused-phone.png) |
| 5. Recover from an error | An initial network failure gives clear “Cannot reach onett” guidance and omits the lanes. Cached failure and permission denial were reproduced in component fixtures, described below. | [Unavailable](shots/down-desktop.png) | [Unavailable](shots/down-phone.png) |

[OverviewDown.test.tsx](../../../web/src/pages/OverviewDown.test.tsx) seeds a populated project cache and previously empty attention lists, then fails the refresh. It verifies the “Not updated since” note. Source inspection shows that the reassuring verdict can still use those cached empty lists. A separate cached-empty project test returns a 403 and verifies that the raw access error replaces setup claims. An initial project 403 takes the generic unreachable branch, and a populated cached project error causes the lane component to return a raw error instead of the cached lanes. These are component fixture and source findings, with no viewport capture for those transitions. The screenshot runner opens a mock event connection, so reconnection timing and freshness after mobile sleep were outside the evidence. The captures establish visible labels and placement. Keyboard behaviour, contrast and reduced motion still need implementation checks.

## Improvements, ranked by user impact

### 1. Put data freshness in the answer

A check-in can end at the headline. Move the state of the required reads into that headline so an owner cannot mistake a previous clear board for a current result.

| Condition | Final copy and behaviour |
| --- | --- |
| First required read pending | **Checking what needs you…** Keep independently loaded Activity readable. Suppress any all-clear in the verdict or project needs while the relevant reads are pending. A confirmed empty project list still follows the setup path. |
| Required read fails before usable data and the failure is network or 5xx | **Cannot reach onett**. “Check that onett is running and that this device can reach it.” Keep automatic refresh and add **Try again**. |
| 403 on a required read, including a refresh | **Overview access denied**. “Your account can’t read the information this board needs. Ask an owner to check your access.” Remove rows and actions derived from the refused read. Leave session handling for 401 with the existing sign-in flow. |
| Other initial required-read error | **Cannot load Overview**. “The board could not load. Try again.” Action **Try again**. |
| Network or server failure refreshing a previously usable board | **Overview may be out of date**. “Last checked successfully at {time}. Showing the last available information.” Use the oldest successful required read for the time. Keep cached detail links, omit cached all-clear claims, and make Overview’s retry, cancel and resume actions unavailable until their data is current. Action **Try again**. |

“Required” here means projects, problems and pending approvals. A run, control or stats failure should affect the line summary or run list that uses it, with explicit labels from item 3. **Try again** refreshes the required reads in place and keeps the alert visible while the button says **Trying again…**. If the event connection alone is down while reads still succeed, show “Live updates reconnecting” and keep the current read-based verdict. Restore the normal headline after successful required reads. Reuse the current query keys, polling and event status from [Overview.tsx](../../../web/src/pages/Overview.tsx), [verdict.ts](../../../web/src/lib/verdict.ts), [AndonBoard.tsx](../../../web/src/components/AndonBoard.tsx), [queries.ts](../../../web/src/queries.ts) and [events.ts](../../../web/src/events.ts).

### 2. Make the first recommendation a usable link

Make **Go to first item** an in-page link beside the first recommendation, even when there is one item. Reuse the existing jump behaviour, which scrolls to the row and moves focus to its title. Label the remaining group **Also needs attention** and list its links in the order their rows appear, keeping the primary recommendation chosen by the current needs ranking. Keep the existing cap and use “{n} more below” for overflow, with “1 more below” for a single omitted item.

Land on the existing evidence and actions. **Review** opens `/tasks/:taskId` for risk reasons and the commit. A blocked task opens its task, a failing loop goes to `/loops`, and a blocked goal opens `/goals/:goalId`. Grouped blocked tasks keep **Check again** and confirmation for **Retry all {n}**. Existing role checks determine which controls are present. Reuse [BoardVerdict.tsx](../../../web/src/components/BoardVerdict.tsx), [needs.ts](../../../web/src/lib/needs.ts), [lanes.ts](../../../web/src/lib/lanes.ts) and [NeedRow.tsx](../../../web/src/components/NeedRow.tsx). This uses the existing row IDs and must suppress links to rows unavailable under item 1.

### 3. Give moving work a way in from the first screen

Make **1 active run** or **{n} active runs** in the line window link to `/runs?status=starting%2Crunning`, the existing **Active** filter. Keep **0 active runs** as plain text after a successful read. Distinguish scheduling from activity with **Line accepting work** when unpaused, retaining **Line ready** for confirmed empty setup and **Line paused** with its existing explanation and Resume action. While control is pending use **Checking line status…**, and after a failed read use **Line status unavailable**. Label unavailable active counts **Active runs unavailable** and unavailable queue counts **Queue count unavailable**. In a lane with no usable run result, show **Checking active runs…** or **Could not load active runs** instead of inferring “Nothing running.” If prior run data remains visible after a failure, label it **Last known runs**.

Keep the project run rows with their current title destinations (`/runs/:runId` for a task run and the existing Chat destination for a run without a task). Keep “output {age} ago” and “quiet for {duration}” visible alongside their bars. Reuse [AndonBoard.tsx](../../../web/src/components/AndonBoard.tsx), [RunItem.tsx](../../../web/src/components/RunItem.tsx), [Overview.css](../../../web/src/pages/Overview.css) and [Runs.tsx](../../../web/src/pages/Runs.tsx). Coordinate shared header copy with item 1. No new API or navigation route is needed.

## Decisions and open questions

Keep the charcoal board and project lanes, the first-item priority rules, the setup entry point `/projects?add=1`, decision evidence on the existing detail pages, and the current role and confirmation gates. Keep a text label with every status colour, use existing tokens and local assets, and retain reduced-motion behaviour. No owner decision is needed to build the three items. Measuring recovery over a real phone connection remains open.

## Acceptance criteria

| Change | Desktop at 1440 × 900 | Phone at 390 × 844 |
| --- | --- | --- |
| 1. Freshness and recovery | With pending, 403, initial network failure and cached network failure fixtures, the matching headline is visible at the top. The cached case shows its last successful check time, no all-clear, and no enabled cached decision controls. Try again keeps place and success restores the normal verdict. Confirmed empty owner and viewer states keep their existing role-specific setup guidance. | The same messages and available actions fit above the project lanes without horizontal scrolling. Status is conveyed in words, and recovery never requires opening the menu. |
| 2. First decision | With one item and with several, keyboard activation of **Go to first item** focuses the correct row title. Follow-on links traverse visible rows in board order. Review opens the task with the covered commit and risk evidence. Viewing roles encounter no retry controls. | The first link is visible in the first viewport in the crowded fixture. Tap reveals the row title without it being obscured by the top bar. The same destinations, evidence and role checks apply. |
| 3. Moving work | From the line window, the positive count opens Runs with **Active** selected. Test zero, paused with active runs, delayed runs and failed run or control requests. Zero and unknown are distinct, and paused work can still have active runs. | The positive count stays visible and tappable from the first viewport in the busy and crowded fixtures. It opens the same filter, and the same line, pause and run states have visible text in both themes. |
