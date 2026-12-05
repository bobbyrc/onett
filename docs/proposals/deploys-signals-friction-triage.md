# Deploys, Signals and Friction triage

Status: UX audit cycle 6 proposal. Live Deploys data was available. The earlier attempt recorded HTTP 403 `forbidden` for `GET /api/v1/signals` using the worker credential. That request was not repeated, and live Friction was not requested. Completing the live comparison requires redacted captures from an authorised browser session.

## Why

During a phone check-in the owner needs to tell whether a release recovered, whether a production error has an incident task, and whether repeated agent friction has an issue. At a desk they need to follow each piece of evidence to the right destination. These pages describe what onett recorded. Approvals and blocked tasks are where onett identifies decisions waiting on the owner.

## Walkthrough and baseline

All filenames below refer to `shots/before/` in the audit outbox. The UI is the current worktree at `63bec49`; daemon health reported `5961cf2`. The three routes were checked against `web/src/App.tsx` and `docs/ui.md`, with `PRODUCT.md` and `DESIGN.md` as the product and visual baseline.

1. **Deploys, then release evidence.** `live-deploys-desktop-light.png` and `live-deploys-phone-dark.png` show the current UI with rows from the live read. The API returned 200 healthy releases. The browser received pseudonyms for project names and identifiers, substitute destinations and placeholders for release notes and logs. Shell, session and connection indicators are simulated. `fixture-data-deploys-desktop-light.png`, `fixture-data-deploys-phone-dark.png` and `fixture-log-deploys-phone-light.png` show fictional failures and a log. The outcome, recorded reason, rollback result, log and task destinations are already grouped where evidence exists. This is merged work from #479 and #481. The incident task tracks the failure, and the merged task explains what shipped. The log opened by keyboard and returned focus to its trigger after Escape. A missing failure reason is labelled in the row. A recorded outcome describes that release at that time.
2. **Signals, then source or incident.** `fixture-data-signals-desktop-dark.png` and `fixture-data-signals-phone-light.png` show an error with both destinations and a warning with neither. The title opens the original source when a URL is present. The second destination is an ID whose purpose is implicit, and an unlinked row shows a dash. The level and occurrence count are visible.
3. **Friction, then issue or filter.** `fixture-data-friction-desktop-light.png` and `fixture-data-friction-phone-dark.png` show open, unknown and unlinked reports together. The default already excludes closed issues. `fixture-filtered-empty-friction-phone-light.png` shows a project with reports and a Closed filter with zero matches. Its empty message says no friction was reported.
4. **Loading, empty and access errors.** The `fixture-loading-*`, `fixture-empty-*`, `fixture-unreachable-*` and `fixture-denied-*` captures isolate the list request after the shell is loaded. Loading leaves a blank body, successful empty reads have a message, and failed reads show raw error text. The captures do not exercise cold-start sign-in, actual stream interruption, or remote permissions. A real 403 was recorded previously for the worker token on Signals. Fixture 403s model the UI response to denial only.

The merged Tasks change #457 already handles lost contact while keeping loaded task data visible. The unmerged Deploys branch `onett/d02fd8e4-deploys-explain-loading-lost-access-and` at `fb325dd` already implements the Deploys portion of that pattern, including paused offline requests. Use it as the dependency for item 1 where it lands.

## Ranked improvements

### 1. Make loading, failure and loss of access distinguishable

**Evidence.** `fixture-loading-deploys-desktop-light.png`, `fixture-unreachable-signals-phone-light.png`, `fixture-denied-friction-phone-light.png`, `fixture-empty-signals-desktop-light.png`.

**Visual ownership.** Put a status region just below the filters, using the existing muted text, error, button and empty-sheet styles. Keep the last loaded rows and their position during a refresh. Place retry next to its message and keep it visible at phone width.

**Behaviour and exact copy.** For the first pending list read show “Loading deploys…”, “Loading signals…” or “Loading friction reports…”. For network failure or a request paused because the browser is offline use “Cannot reach onett.” For another recoverable error use “Could not load {deploys / signals / friction reports}.” Append “Showing the last loaded results.” when rows from the same account and list query remain visible. Offer “Try again” for recoverable errors. On HTTP 403 show “You don’t have access to {deploys / signals / friction reports}.” and remove the rows and any open evidence dialog immediately. Leave 401 to the existing sign-in flow. On successful empty reads use “No deploys recorded yet.”, “No production signals recorded yet.” or “No friction reports recorded yet.” With a project filter use “No {deploys / production signals / friction reports} recorded for this project.” and “Show all projects”. Item 3 handles the issue filter. An independent project-picker error uses “Could not load projects.” and “Try again”, preserving the selection and any successful list.

**Likely files and dependencies.** `web/src/pages/{Deploys,Signals,Friction}.tsx`, `web/src/components/ProjectSelect.tsx`, `web/src/queries.ts`, relevant component tests and `docs/ui.md`. Reuse the pending Deploys implementation and its picker work when available. This uses the existing error status and query keys. The Signals and Friction work can be checked independently of the other ranked changes.

### 2. Give every signal two clearly named destinations

**Evidence.** `fixture-data-signals-desktop-dark.png`, `fixture-data-signals-phone-light.png`.

**Visual ownership.** Keep the title and text level together. Group the destinations with the title, above timestamps on the phone. Show optional “Location” and “Release” below the title. Keep project, source and “Last seen” readable.

**Behaviour and exact copy.** Use “View in {source}” for a safe source URL and “No source link recorded” otherwise. Separately use “Open incident task” for the linked task and “No incident task linked” otherwise. Label the count “Occurrences”. Map Location and Release to the stored culprit and release values and omit absent fields. The source is the next place to inspect the observed error. The task is the next place to inspect investigation and work status. An absent task leaves the reason unconfirmed. Keep both destinations read-only from this page.

**Likely files and dependencies.** `web/src/pages/Signals.tsx`, `web/src/lib/format.ts`, page tests and `docs/ui.md`. The list already returns task ID, URL, culprit and release. Reuse safe URL validation and existing task-route permissions. No API change.

### 3. Explain what the Friction issue filter includes

**Evidence.** `fixture-data-friction-desktop-light.png`, `fixture-data-friction-phone-dark.png`, `fixture-filtered-empty-friction-phone-light.png`.

**Visual ownership.** Keep the two filters. Put issue status and destination together in the existing cell or phone sheet and place the default filter explanation under its picker.

**Behaviour and exact copy.** Label the picker “Issue status”. Display “Open or unconfirmed”, “All reports” and “Closed”, keeping the current URL values and membership rules. Under the default picker show “Includes open issues and reports without a confirmed issue status.” For a safe link show “View issue #N” if an issue number is recorded, otherwise “View issue”. Show “Open”, “Closed” or “Issue status unknown” for a linked issue. For a missing or unsafe destination show “No issue link recorded”. If the latest returned batch has reports but none match the selected issue filter, show “No recent reports match this issue status.” and “Show all reports”. Change only the issue filter. If the returned batch is empty, use item 1’s successful empty state.

**Likely files and dependencies.** `web/src/pages/Friction.tsx`, its filter tests and `docs/ui.md`. Use the existing issue state, issue number and URL. Reuse item 1’s empty-state treatment. The external issue tracker controls access.

### 4. State how much release history Deploys is showing

**Evidence.** `live-deploys-desktop-light.png` and `live-deploys-phone-dark.png`. The live response filled the UI’s 200-row limit with healthy releases. The screen gives no indication that earlier releases may be outside the list. The API applies the selected project before returning releases newest first by start time.

**Visual ownership.** Use a quiet line below the project picker and before the first release. Keep it visible at phone width. Use normal body text and no warning lamp.

**Behaviour and exact copy.** At the cap show “Showing the latest 200 deploys. Older deploys may be missing.” Apply the rule to the successful result for the active project selection. Hide the line when that result has fewer rows. If item 1 retains a full batch after a refresh failure, show the cap line alongside the stale-results notice. Keep the recorded statuses and the existing project picker. Pagination is outside this proposal.

**Likely files and dependencies.** `web/src/pages/Deploys.tsx`, `web/src/queries.ts` for `DEPLOYMENT_LIMIT`, its page tests and `docs/ui.md`. Use the current API. Coordinate with the Deploys list-state branch for placement and stale rows.

## Decisions and open points

Keep the existing status text, locally bundled assets, and desktop table and phone sheet layouts. This scope needs no additional npm dependency. Keep filters in the URL and use the existing navigation and keyboard patterns. No product choice is outstanding. Authorised live evidence for Signals and Friction, plus real outage and role verification, remains open.

## Audit verification

Inspected 46 Chromium PNGs, including four captures using redacted live Deploys rows and 42 fixture captures. Data and log scenes cover both themes. Loading, empty, unreachable and denied scenes use light theme at both widths. Every phone scene measured 390 px of document width. Go vet, web lint, typecheck, all 1,195 web tests and the production build passed. No Go packages or product code changed. The screenshot walkthrough checked the current mobile layout. The implementation acceptance suite and after captures are specified below.

## Acceptance criteria

- **List states.** For all three routes test pending, unfiltered and project-filtered successful empty, network errors with and without prior rows, paused offline requests, server error, 403, 401, project-picker error and successful retry. Assert the exact copy, accessible announcements, no cached rows or evidence dialog on 403, and no rows from a different project or account. Compare the named state captures with equivalent after shots.
- **Signals.** Test a row with both destinations and optional metadata and a row with neither. Cover an unsafe source URL. Assert the rendered text level and count, link labels and hrefs, and optional fields. Compare the named data shots with equivalent after shots. Confirm source and incident links against authorised live data when available.
- **Friction.** Test open, closed, unknown, unlinked and unsafe-link rows. Check membership for all three issue filters, labels and existing URL values, persistence on reload, and that “Show all reports” preserves the project. Test both empty conditions. Compare the named data and filtered-empty shots with equivalent after shots. Verify an issue link against authorised live data when available.
- **Deploys.** Test 199 and 200 rows, including a switch from a full batch to a smaller project batch. Test a full retained batch after refresh fails. Assert exact scope copy, current data order, and continued access to the release log, merged task and incident task when available. Pair the live Deploys and fictional failure/log baselines with equivalent after shots.
- **All changes.** Save paired before and after PNGs at 1440×900 and 390×844 in both themes for affected data views. Match the recorded size and theme for list states. At 390×844 check document width, wrapping of long titles and URLs, keyboard and touch access to actions, and readable text statuses. Check visible focus, meaningful accessible link names and contrast in both themes. Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` and `npm run test:mobile` with the added scenarios.
