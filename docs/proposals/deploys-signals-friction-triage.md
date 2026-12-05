# Deploys, Signals and Friction triage

Status: proposed, UX audit cycle 6.

## Why

An owner checking onett from a phone needs to tell whether a release recovered, whether a
production error has an incident task, and whether repeated agent friction has a filed issue.
At a desk, the owner needs a clear path from each record to its evidence. Approvals and blocked
tasks are the places to check for decisions that wait on the owner. A failed release, a fatal
signal or a frequently reported problem can warrant investigation without waiting on a decision.

## Walkthrough and evidence

The audit uses the built UI from `8360aba` with the repository's mocked screenshot backend.
The PR's before gallery includes every filename cited below and the four desktop and phone
theme variants of each standard list. The selection in `shots/before/` fits the publisher's
48-image limit. Every screenshot uses synthetic data. Files starting
with `fixture_` use extra cases added in the disposable capture workspace. The displayed
account name and example destinations were substituted in the fixtures before capture. The audit checked
the routes in `web/src/App.tsx`, the pages and query code, and the behaviour documented in
`docs/ui.md`, against `PRODUCT.md` and `DESIGN.md`. The simulated session and connection
indicator describe the screenshot setup. Abort and 403 cases exercise only the named list
request, so the shell remains visible. Real outage, role permissions and external destinations
remain unverified.

1. **Deploys → release evidence.** The rows from #479 and #481 already group status, recorded
   reason, rollback outcome, log and task links. “Open incident task” leads to investigation.
   “Open merged task” leads to what shipped. A missing reason is labelled. A historical result
   describes that release at the time. See `deploys-desktop-light.png`,
   `deploys-phone-dark.png`, `fixture_deploys_rollback_row-phone-dark.png` and
   `deploys_release_log-phone-light.png`.
2. **Signals → source or incident.** Levels, occurrences and timestamps are visible. A linked
   title opens the original source and a separate short ID opens the task. The two destinations
   call for different decisions, and the task ID and missing-link dash ask the owner to infer
   too much. See `signals-desktop-dark.png`, `signals-phone-light.png` and
   `fixture_signals_unlinked_row-phone-light.png`.
3. **Friction → issue or filter.** The default view includes open and unlinked reports, while
   the closed issue appears under All. The filter caption says “Issue”, the choice says “Open”,
   and linked open rows show only “view issue”. A closed-only search can look as if no agent
   ever reported friction. See `friction-desktop-light.png`, `friction-phone-dark.png` and
   `fixture_friction_all-desktop-dark.png`.
4. **Check whether the list can be trusted.** #484 is merged into this baseline. Deploys
   announces loading, distinguishes an empty list, names lost contact and denied access, and
   offers retry on recoverable errors. Signals and Friction show an empty body during loading
   and raw errors after a failed read. Their empty messages show on successful empty reads.
   See `deploys_loading-desktop-light.png`, `deploys_empty-phone-light.png`,
   `deploys_error-phone-light.png`, `fixture_deploys_unreachable-phone-dark.png`,
   `fixture_deploys_denied-desktop-dark.png`, `fixture_signals_pending-desktop-light.png`,
   `fixture_signals_empty-desktop-light.png`, `fixture_signals_unreachable-phone-light.png`,
   `fixture_friction_pending-desktop-light.png`, `fixture_friction_empty-desktop-light.png`,
   `fixture_friction_unreachable-phone-light.png` and `fixture_friction_denied-phone-light.png`.

To reproduce the extra scenes, extend `web/e2e/page-shots.spec.ts` in a disposable
checkout and run `npm run shots` against its mocked backend. For the named page's list
request, leave pending requests unanswered, return an empty array for empty results, abort
with a connection refusal for unreachable, or return HTTP 403 with `{"error":"forbidden"}`
for denied. Leave the other responses on the standard fixtures. For the capped Deploys
scene, return 200 copies of the standard successful release with unique IDs and descending
start times. For the rollback and unlinked signal scenes, scroll the standard fixture to
“Previous release restored.” and the slow-query signal respectively. For Friction All,
use `?issue=all` with the standard fixture. For the no-match scene use `?issue=closed`
and exclude closed reports from the returned batch so the batch still has two reports.

## Ranked improvements

### 1. Make Signals and Friction list states explicit

**Before.** `fixture_signals_pending-desktop-light.png`,
`fixture_signals_unreachable-phone-light.png`, `fixture_friction_denied-phone-light.png`.
Use `deploys_error-phone-light.png` as the existing recovery pattern.

**Visual ownership.** Put one status region below the filters. Use the existing muted text,
button and empty-sheet styles. Keep retry beside its message and allow the button to wrap
beneath it. Preserve the rows' positions during a background refresh.

**Behaviour and exact copy.** With no loaded result and a pending request show “Loading
signals…” or “Loading friction reports…”. For loss of network or an offline-paused request
show “Cannot reach onett.” For any other recoverable list error show “Could not load signals.”
or “Could not load friction reports.” Offer “Try again” for recoverable errors. Keep previously
loaded rows if they match the current session and project and append “Showing the last loaded
results.” when visible rows remain. A successful retry clears the notice. On HTTP 403 show “You
don’t have access to signals.” or “You don’t have access to friction reports.” Hide cached rows
across project filters for that signed-in session. A fresh authorised response may restore
them. A late response started before denial cannot restore them. HTTP 401 follows the existing
sign-in flow. Announce loading and error changes politely.

On successful empty reads show “No production signals recorded yet.” or “No friction reports
recorded yet.” If a project is selected use “No production signals recorded for this project.”
or “No friction reports recorded for this project.” and “Show all projects”. Item 3 covers
reports hidden by the issue filter. An independent project-picker failure uses the existing
“Could not load projects.” and “Try again”, preserving the selected project and any permitted
list results.

**Likely files and dependencies.** `web/src/pages/Signals.tsx`, `web/src/pages/Friction.tsx`,
`web/src/queries.ts`, `web/src/keys.ts`, page tests and `docs/ui.md`. Follow the already merged
Deploys request and access model from #484 and use the existing `ProjectSelect` error option.
No API changes.

### 2. Name both places to investigate a signal

**Before.** `signals-desktop-dark.png` and `signals-phone-light.png`.

**Visual ownership.** Keep the title, text level and destinations together in the phone sheet,
before times. Add muted metadata beside the title on desktop and below it on the phone. Keep
the level, project, source and “Last seen” readable.

**Behaviour and exact copy.** Render the title as text. Use “View in {source}” for a safe source
URL (for example, “View in Sentry”) and “No source link recorded” otherwise. Separately use
“Open incident task” or “No incident task linked”. Label the count “Occurrences”. Show
“Location” with the stored culprit and “Release” with the recorded release. Omit either
metadata line when its value is absent. These fields describe the recorded observation.
The source may have a stack trace or other evidence. The incident task tracks investigation. Give repeated destination links accessible names that
start with their visible label and end with the signal title. Keep both destinations read-only here.

**Likely files and dependencies.** `web/src/pages/Signals.tsx`, page tests and `docs/ui.md`.
Use the existing result fields, `safeHref` and task permissions. Independent of item 1.

### 3. Explain which Friction reports have a filed issue

**Before.** `friction-desktop-light.png`, `friction-phone-dark.png`,
`fixture_friction_all-desktop-dark.png`, `fixture_friction_closed_no_match-phone-light.png`.

**Visual ownership.** Put the issue status and destination together in the existing cell or
phone sheet. Place the default filter explanation under its picker and keep the report title
and occurrence count prominent.

**Behaviour and exact copy.** Label the picker “Issue status”. Show “Open or unconfirmed”,
“All reports” and “Closed”, keeping the current URL values and membership. Under the default
picker show “Includes open issues and reports without a confirmed issue status.” For a safe,
parseable HTTP(S) destination, show “View issue #N” only when the linked URL is on
`github.com` and its path matches `/<owner>/<repo>/issues/<positive decimal number>` with
an optional trailing slash. Read the number from that path and keep the same validated URL
as the link target, including any query or fragment. Use “View issue” for other safe,
parseable destinations, including other tracker hosts and unrecognised paths. The stored
`issue` number is a reporter hint. The filing loop records the destination URL and issue state,
so the hint can disagree with the linked issue. Show
“Open”, “Closed” or “Issue status unknown” with the link. For a missing or unsafe URL show
“No issue link recorded”. Give repeated links accessible names that start with their visible
label and end with the report title. Leave the state filter based on the recorded state. When reports
exist in the returned batch but none match, show “No recent reports match this issue status.”
and “Show all reports”. This changes only the issue filter. An empty batch uses item 1's copy.
The external issue tracker controls access to its own records.

**Likely files and dependencies.** `web/src/pages/Friction.tsx`, page tests and `docs/ui.md`.
Use the existing issue state and destination URL. Depends on item 1 for the successful-empty copy.

### 4. Say when Deploys shows only recent history

**Before.** `fixture_deploys_at_limit-desktop-light.png` and
`fixture_deploys_at_limit-phone-dark.png`. The fixture fills the actual 200-row request limit.
The page has no scope notice. The store applies the project filter before taking the latest
releases by start time.

**Visual ownership.** Put one muted line between the filters and the release list, using
existing body text so it reads as scope information. Keep it above the first row on a phone.

**Behaviour and exact copy.** At the limit show “Showing the latest 200 deploys. Older deploys
may be missing.” Base this on the successful batch for the current project selection. Hide it
for smaller batches and when rows are hidden. If a full batch stays visible after a refresh
fails, keep the scope line beside the existing stale-results notice.

**Likely files and dependencies.** `web/src/pages/Deploys.tsx`, `web/src/queries.ts` for
`DEPLOYMENT_LIMIT`, its page tests and `docs/ui.md`. Use #484's existing visibility rules.
Pagination is outside this proposal.

## Decisions and open points

Keep the existing visual system, text status labels, bundled assets, project filters and
desktop table and phone sheet layouts. No extra npm dependencies or CDN assets are needed.
The evidence destinations remain read-only on these three pages. No owner decision is required
for the proposal. Real-world prevalence and actual permissions remain open.

## Audit verification

The review revision reran the targeted `npm run shots` suite and passed 92 scenarios across
23 scenes, each at desktop and phone width in both themes. Each capture checked document width
against its viewport. The selected gallery has 31 PNGs and covers all 25 distinct citations.
The rollback scene opened the log with Enter and returned focus on Escape. The Friction
no-match fixture confirmed two reports under All and an empty Closed view for the same batch.
Go vet and the production web build passed on the review revision. The initial audit also
passed web lint, typecheck and all 1,258 web unit tests.
The repository change is documentation only. After captures and the updated behaviour tests
are implementation acceptance checks.

## Acceptance criteria

- **List states.** Add web tests for both routes covering pending, paused offline, unreachable,
  server error, success after retry, empty with and without a project filter, picker failure,
  401 and 403 after success. Check exact copy and polite announcements, preservation of the
  current result during recoverable errors, removal across filters after denial and protection
  from stale responses and cross-session results. Pair the cited pending, unreachable and
  denied captures with equivalent after shots and capture both successful empty cases.
- **Signals.** Test a row with both links and metadata, a row with neither, and an unsafe
  source URL. Assert text level, count, link names and targets, and presence or absence of the
  metadata. Compare before and after Signals captures and check the phone shows both
  destinations with the signal before timestamps.
- **Friction.** Test open, closed, unknown, unlinked and unsafe-link rows. A GitHub URL ending
  in `/issues/301` shows “View issue #301” with a missing hint or a conflicting hint of 288.
  A supported URL with a trailing slash, query or fragment keeps that destination and uses
  its path number. A safe custom tracker URL or a GitHub pull request URL shows “View issue”
  even with a number hint. A malformed or unsafe URL shows “No issue link recorded”.
  Assert filter membership, URL values after reload, and that “Show all reports” preserves the project.
  Check both successful empty conditions. Pair the default, All and no-match before shots
  with equivalent after shots, including the filter reset at phone width.
- **Deploys.** Test 199 and 200 records, switching to a smaller project batch, a recoverable
  error retaining 200 records, and denied access. Assert the exact scope copy, record ordering
  and continued access to existing log, incident and merged-task destinations when present.
  Compare the capped views before and after and check the release log still fits on the phone.
- **All four.** Save equivalent before and after PNGs using the same fixtures at 1440×900 and
  390×844 in both themes. Check that document width stays within 390 px, long titles and
  destinations wrap, status text stays readable, buttons and links work by keyboard and
  touch, and focus is visible. Check contrast in both themes. Run web lint, typecheck, unit
  tests, build and `npm run test:mobile` with the affected scenarios.
