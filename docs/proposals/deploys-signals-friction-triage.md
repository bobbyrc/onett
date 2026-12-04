# Deploys, Signals and Friction triage (UX audit cycle 6)

Status: proposal. Live verification is partial because the worker credential could read Deploys but received HTTP 403 `forbidden` on `GET /api/v1/signals`. The live Friction read was not attempted after that refusal. Fixture evidence supports the design decisions for those pages. Live comparison requires an owner to open those pages in an authorised session and provide redacted captures. No access changes are proposed.

## Why

During a phone check-in, the owner needs to distinguish a release that recovered, a release that still needs investigation, a production error with work already tracked, and an agent report that has yet to be linked to an issue. During a desktop session they need to follow the evidence to the right task, source or issue. These pages provide context for those decisions. Reserve “Needs you” for actual owner decisions surfaced by the app, such as approvals and blocked tasks.

## What we walked through

Evidence files are in `shots/before/`. The live daemon and the worktree both reported `df9da69`. The audit checked merged history first. The live list returned 200 healthy releases with logs. The four live Deploys captures preserve the list and status/timing structure. Project names, refs, task IDs and destination URLs were replaced before rendering, and log and note text was withheld. The surrounding shell data and account are simulated. The release already has a wide log dialog (#38, #41), Friction already defaults to excluding closed issues (`1b1f76a`), and the Tasks pages already handle a lost connection while retaining loaded task data (#457). Keep those improvements and reuse the Tasks behaviour where practical.

1. **Deploys, then release evidence.** The live response contained 200 healthy releases with logs. `live-deploys-desktop-light.png` and `live-deploys-phone-dark.png` show the table and mobile sheets with project names, links, refs, identifiers and free text replaced before rendering. Release states, timestamps and the presence of actions come from the live response. The release failure and log journey below uses fixtures.
2. **Signals, then source or incident.** `fixture-data-signals-desktop-dark.png` and `fixture-data-signals-phone-light.png` show an error with both destinations and a warning with neither. The visible row leaves the relationship between a signal and its incident implicit.
3. **Friction, then issue or filter.** `fixture-data-friction-desktop-light.png` includes open, unknown and unlinked reports. `fixture-filtered-empty-friction-phone-light.png` selects a project and Closed; the empty copy still says no friction was reported.
4. **Loading, empty and lost access.** On each page the first list fetch can leave a blank body below the filters. A connection failure gives browser error text and 403 gives a raw refusal. The explicitly named fixture captures below isolate the list read; the app shell and connection are simulated. They do not establish real-time delivery, upstream permissions or the availability of linked tools.

> 🧠 **From Hindsight memory (Key decisions and rationale)** — Deployment verification records the failure and can roll back to a previous healthy release. The current `internal/engine/loop_deploy.go` confirms that successful rollback, failed rollback and no eligible previous release are distinct outcomes, and that the incident task and the original merged task are separate records.

## Ranked proposal

### 1. Deploys — put the outcome, reason and next step together

**Before.** `fixture-data-deploys-desktop-light.png`, `fixture-data-deploys-phone-dark.png`, `fixture-log-deploys-phone-light.png`. The state and its notes are present, but the task cell shows an ID and “View” is in a separate column. The original task is the only direct task destination in the row. A detailed rollback failure can consume the same space as the main outcome.

**Visual ownership.** Use the existing status pill and put outcome, reason and destinations together on the same row or stacked sheet. Show “Release log” and the relevant task links together, above optional URL and timestamp details on the phone. Keep the wide dialog and its normal keyboard controls.

**Behaviour and copy.** Keep status text from the status mapping. For `rolled_back`, add “Previous release restored.” For `failed`, show the recorded reason and any recorded rollback diagnostic. Show “No failure details recorded.” only for a failed or rolled-back row with no notes. Use “View release log”, “Open merged task” and “Open incident task” when those destinations exist. The log dialog heading is “Release {short ref} log”. Without an incident link on a failed or rolled-back row, keep the merged-task and log actions if applicable. If neither is present, show “No linked task or release log recorded.” A recorded failure needs investigation in context. The row cannot determine present service health or whether the owner personally needs to intervene.

**Likely files and dependencies.** `web/src/pages/Deploys.tsx`, `web/src/components/Modal.tsx`, `web/src/lib/status.ts`. Ship the reason and current destinations from existing fields first. A direct incident link depends on adding an optional incident task ID to the deployment list contract, resolved for that project and `deploy:{deployment ID}`. Likely touchpoints are `internal/api/handlers.go`, the task lookup, `web/src/types.ts` and the API docs. Reuse the persisted source reference, including for old records. Permission and missing-record handling must match task reads. The engineer can choose how to look it up efficiently. Do not parse the incident ID or rollback result out of notes.

### 2. All three lists — show whether the list is loading, unavailable or out of date

**Before.** `fixture-loading-deploys-desktop-light.png`, `fixture-unreachable-signals-phone-light.png`, `fixture-denied-friction-phone-light.png`, `fixture-empty-signals-desktop-light.png`, `fixture-empty-deploys-desktop-light.png`, `fixture-empty-friction-desktop-light.png`.

**Visual ownership.** Use one status region below the existing filters. Keep error and retry beside the list heading or filters even on a phone. Show the standard dashed empty sheet only after a successful empty read. During a background refresh the layout stays in place.

**Behaviour and exact copy.** First load uses “Loading deploys…”, “Loading signals…” or “Loading friction reports…” in a polite status region. Network failure uses “Cannot reach onett.” With cached data for the same filter and account add “Showing the last loaded results.” Other list errors use “Could not load {deploys / signals / friction reports}.” and the same cached-data rule. Both recoverable errors offer “Try again”. HTTP 403 uses “You don’t have access to {deploys / signals / friction reports}.” with no cached rows or retry. Session expiration keeps the app’s existing sign-in flow. Successful unfiltered empty copy is “No deploys recorded yet.”, “No production signals recorded yet.” or “No friction reports recorded yet.” For a project-filtered successful empty use “No {deploys / production signals / friction reports} recorded for this project.” and “Show all projects”. When project choices fail separately, show “Could not load projects.” and “Try again” next to the picker. The current selection stays visible, and a successful list remains usable. For Friction’s issue-filter no-match rule, see item 4.

**Likely files and dependencies.** The three pages, `web/src/components/ErrorLine.tsx`, `web/src/components/ProjectSelect.tsx`, `web/src/api.ts`, `web/src/queries.ts`. Reuse the unreachable check and approach from `Tasks.tsx` and the HTTP status already carried by `ApiError`. Web-only; can ship without items 1, 3 and 4.

### 3. Signals — say what was observed and where it is tracked

**Before.** `fixture-data-signals-desktop-dark.png`, `fixture-data-signals-phone-light.png`. The source currently links through the title and the task through a short ID. A dash does not explain whether the incident exists. The API carries optional culprit and release fields that are not shown.

**Visual ownership.** Lead with the signal title and text level, then project, source, occurrence count and last seen. Below the title show optional “Location” and “Release” where supplied. On the phone put destinations with the title and leave the timing details below them.

**Behaviour and copy.** Use “Open incident task” for a linked task, otherwise “No incident task linked”. Separately show “View in {source}” only for a safe source URL, otherwise “No source link recorded”. Use “Occurrences” for the aggregate count. Keep the title and level visible in both cases. An unlinked signal may be below the policy threshold or have another cause. The row makes no claim about which condition applied and offers no manual incident creation. The source and linked incident are the next places to learn why the production error happened.

**Likely files and dependencies.** `web/src/pages/Signals.tsx`, `web/src/components/Table.tsx` styles if needed, `web/src/lib/format.ts`. Use existing API fields and safe-link validation. Incident permission stays with the task route. No API dependency.

### 4. Friction — distinguish open issues from unlinked reports

**Before.** `fixture-data-friction-desktop-light.png`, `fixture-data-friction-phone-dark.png`, `fixture-filtered-empty-friction-phone-light.png`. The UI labels the default filter “Open” even when it includes reports without issues or a known state. A dash hides the difference between no issue link and a linked issue whose state has yet to be recorded.

**Visual ownership.** Keep the two filters and show explicit status text beside the issue link, within the same phone sheet as the report title and count.

**Behaviour and copy.** Label the picker “Issue status”. Preserve the existing URL values and filter logic. Display “Open or unconfirmed”, “All reports” and “Closed”. Under the default picker show “Includes open issues and reports without a confirmed issue status.” For a safe link, show “View issue #N” if a number is recorded, otherwise “View issue”, followed by “Open”, “Closed” or “Issue status unknown”. When there is no safe link, show “No issue link recorded”. If there are reports for the selected project but none match the issue filter, show “No reports match this issue status.” and “Show all reports”. This action changes only the issue filter. When the project has no reports, use the empty copy and project reset from item 2. No issue is filed or updated from this page.

**Likely files and dependencies.** `web/src/pages/Friction.tsx`, its filter tests, and item 2 for consistent empty and retry components. Uses the existing issue state and route parameters. The issue tracker controls access to external links.

## Decisions and open points

Keep the observational workflow, URL filters, text statuses, safe links and mobile sheet layout. Use the fonts, colours, surfaces and controls already shipped. Bundle assets locally; this scope needs no new npm dependency. The direct Deploys incident link is the one new data dependency. Exact placement and column widths within the existing visual system are implementation choices. There is no open product decision. Live Signals and Friction verification remains open as an evidence requirement.

## Audit verification

Reviewed 46 PNGs: four live Deploys captures and 42 fixture captures. Data and log scenes cover both themes. Empty, loading, unreachable and 403 scenes use light theme at both widths. All phone captures measured a 390 px document width. Go vet passed and the existing web suite passed all 1,190 tests. The before captures and existing tests verify the audit baseline. The after captures and interaction checks below are implementation acceptance criteria.

## Acceptance criteria

- **Deploys.** Fixture tests cover a healthy release, a successful rollback, a rollback failure with its diagnostic, and an older release missing notes or links. Assert the logged outcome is visible and links distinguish the original and incident tasks. Assert the dialog opens via keyboard, closes with Escape and restores focus. Compare the Deploys data and log baselines with matching after captures and retain a healthy live desktop and phone comparison.
- **List states.** For each route test pending, successful empty, filtered empty, fetch failure with and without prior results, an HTTP server error, 403, 401, failed project choices and successful retry. Assert the exact copy, stale-row policy, accessible announcement and that a prior result from another project or account never appears. Compare each named state baseline with an after capture at the same size and theme.
- **Signals.** Test one row with both safe destinations and location/release, and one with neither or an unsafe source URL. Assert destination labels and hrefs, text level and occurrence count. Compare the desktop and phone data baselines with equivalent after captures and validate the links in an authorised live session.
- **Friction.** Test open, closed, unknown, unlinked and unsafe-link rows. Assert default/all/closed membership, explicit labels, project-filter preservation, reload with the same URL and the two kinds of empty state. Compare the desktop and phone data and filtered-empty baselines with equivalent after captures and validate an issue link in an authorised live session.
- **All four items.** Save paired before/after PNGs at 1440×900 and 390×844 in both themes for affected data scenes and at matching sizes/themes for state scenes. At 390×844, long real-looking text wraps, the document has no horizontal overflow, actions fit without requiring sideways scrolling, and status reads without relying on colour. Check accessible link names, tab order, focus and contrast in both themes. Run web lint, typecheck, tests and build, plus the browser mobile check (`npm run test:mobile`) with the added scenarios. If the Deploys API changes, verify the optional field against old records and run the Go and API contract checks.
