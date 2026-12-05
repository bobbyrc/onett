# Config ease audit (design only)

Every setting in `onett.yaml` already has a typed editor on the Config page
([config-ui-coverage.md](../../config-ui-coverage.md)), and secret values are set write-only on its
Secrets tab. This audit asks a different question: can an owner do each common configuration job
in the web UI **alone and easily**, on a desk and on a phone? "Easily" means they find the right
place from where they already are, finish in a few steps, read plain words (no YAML keys or schema
paths), see the change take effect, and get a clear message when something is wrong.

Nothing here is product code. The result is five ranked changes, each with its final copy and
acceptance criteria, and the doc changes that follow them.

## How the walk was done

- The real UI (`npm run build`) against the in-browser mock that `npm run shots` uses, signed in
  as an owner, at desktop 1440x900 and phone 390x844, light scheme. No daemon, no live config.
- The mock's own config fixture is a three-section stub, so the walk served the **real schema**
  (`config.Schema()`, the built-in routing and every harness type's model and effort lists, dumped
  from Go) and a document shaped like the dogfood `onett.yaml` (two projects, one with deploy,
  observer, checks, env and a loop override; one policy with an extra rule; limits; one `claude`
  harness; a `log` notifier).
- The script is `walk/config-walk.spec.ts`; `walk/README.md` says how to run it again. Shots are
  in `shots/`, named `<job>-<step>-<desktop|phone>.png`. Long reference shots capture the whole page. Shots of saved changes focus on the relevant fields.
- The walk adds in-memory writes and readback to the shared shots mock. Repository discovery and
  check results, config reloads, role and user changes, secret presence, loop history, trigger changes
  and provider test responses are simulated. The browser drives the production forms and requests.
  The local preview helper uses Go to validate the limit edits, check whether the server address
  edit needs a restart, evaluate the saved policy, and list effective loop settings.
  No repository is cloned, no process is restarted, no trigger fires and no message is delivered.
  Password and token inputs use disposable fixture text. Secret readback returns presence only.

## Per-job walkthrough

"Steps" counts clicks, choices and filled fields from the first page named, with scrolling
recorded separately. Counts exclude opening the phone menu and prerequisites on the host or in
provider apps. The script opens some pages by URL between edits. The evidence index links to the
end of each mocked walk.

| Job | Entry points an owner tries | Steps today | Needs a terminal, YAML or secrets.env | Must know or guess a key or path | Missing feedback | Phone problems |
|---|---|---|---|---|---|---|
| **1a. Switch a role to another existing harness, model, effort** | Agents → Edit on the role | 5 (Edit, Harness, Model, Effort, Save agent) | None | Harness list shows bare names (`claude`, `codex`) with no type or what each is | Editor closes and the card shows harness, model and effort. No save message or run check. | Editor opens at the top of the page, above the card you tapped |
| **1b. Same, onto a new harness (Codex with app server)** | Agents → Edit (no way to create one there); then Config → Agents & routing → Harnesses | ~14 over two pages: Config, scroll past agents and routing, type a harness name, Add harness, scroll up to Type, pick `codex`, scroll to the Codex section, tick App server, Save; Agents, Edit, pick it, Model, Effort, Save agent | `codex login` and installing the CLI (unavoidable, the UI cannot log in for you); `onett doctor` is the only check that the CLI runs and its app-server version is verified | Invent a harness name; know that `codex` is the type; know "app server"; the built-in `codex` harness is **not listed** on Config, so changing it means guessing to add an entry named exactly `codex`; the Type list offers `fake`, a test-only harness | Nothing ties the two saves together; nothing says whether the Codex CLI was found until a run fails | Agents & routing group is 3,077px before the new card, which adds ~1,800px; the Type select and the Codex section are a screen apart |
| **2a. Add a project** | Projects → Add project; Overview checklist step 1 | 5 (Add project, enter repo, Check, No setup or checks, Add); choosing a listed repo combines entry and Check | `gh auth login` when signed out (the dialog shows it with Copy) | No config keys; custom setup and checks require knowing the repository commands | Check rows, then “Ready for work” with an optional first task | On phone the dialog scrolls to reach the Add button |
| **2b. Edit a project (repo, deploy, env, policy, supervision)** | Projects → Edit settings (opens Config at the card) | 3 for the repository (Edit settings, Repo, Save). A separate settings edit takes 6 (Edit settings, branch, deploy health URL, env value, policy, Save) | None | Repo shows `projects.onett.repo` and asks for `owner/name`. **Policy is free text** ("default: default"): the owner must know the policy names `default` and `supervised`; the Add project dialog's "Small changes merge on their own" choice is never offered again; deploy type shows raw `command`/`noop`; Path is offered although the docs say to leave it empty | Both saves say “Saved and reloaded.” The changed Repo survives reloading the page. The editor gives no repository check or repository-specific confirmation. | Repo is near the top of the selected card. The rest of the page reaches **16,314px** on desktop and **21,159px** on phone: every project is open, with ~25 sub-sections each, including all ten per-project loop overrides as empty sections |
| **2c. Remove a project** | Projects → Remove | 2 (Remove, confirm) | None | None | Confirm names the project and says what will be removed. The card disappears after saving | Native confirmation covers the page briefly |
| **3. Notifications and channels with their tokens** | Overview checklist "Reach me" → Setup; Config → Channels & notifiers | From Setup, 5 for each bot (provider, token, user ID, Save & connect, Send test); up to 5 for ntfy (provider, topic, optional token, Save, Send test) | Obtain bot credentials/ID in provider app; Telegram needs a first message to the bot. No onett terminal or config file | Channels & notifiers now has **Open Setup**. In the editor, cards are "Notify 1"; "Add notify"; Min priority is free text | Good on Setup (Send test); a plain card has Send test too | Fine |
| **4a. Limits (concurrency, timeouts, budget)** | Config → Limits & budget | 3 per setting (field, value, Save) | None | Each label carries its YAML key (`limits.max_concurrent_runs`); help text leaks Go names ("see Harness.Billing", "read it with RunShimOn"); **Run shim's box is unticked while the setting is on** (the line under it says "Default: on") | Concurrency 2 → 4, Run timeout 90m → 2h, and Daily budget USD 25 → 42.5 each say “Saved and reloaded” and survive reopening Config. Entering −1 for concurrency returns “must be greater than 0” next to the key. Only the separate Server address edit shows the restart notice | The 11 group chips take the first screen |
| **4b. Merge and approval policy** | Config → Policies; Projects (no entry) | 3 for the high-risk gate (Policies, untick Auto merge, Save) | None | Built-in `default` and `supervised` are not listed unless written; Risk is free text (`high`); Gates are added by typing a name ("gate name", must be `low`/`medium`/`high`); help starts "MaxLines:", "RequireChecks:", "CIGrace:"; "doublestar globs" | “Saved and reloaded.” Auto merge stays off after reopening. The editor does not explain that switching it off requires a person to approve the merge. | The gate is below the general policy settings. |
| **5. Secrets and which are missing** | Config → Secrets; Overview checklist "Secrets set" | 1 to see, 3 to set | None for a config secret; agent and GitHub CLI sign-ins are separate | "Used by" shows `projects.onett.observe[0].options.token_env`; a not-set row looks like any other row | The Set action changes to Replace after saving | The full page is 1px wider than the 390px viewport |
| **6. Users and access** | Users (owner only) | 5 to add (Add user, name, password, role, Create); 1 to change a role | API tokens: `onett token` on the machine; no UI (on purpose, see Decisions) | None. The form explains the selected role and shows the 12-character minimum | The role persists after reopening Users. The form has a place for the server’s refusal | Fine |
| **7a. Loops on/off and schedules** | Loops page (sees them, can only Run); Config → Loops | 8 to save Off and a new interval from Loops (Config, Loops, tick Enabled, Save, untick Enabled, Every, Save, return to Loops). Turning it back on takes another edit and save | None | **An unset "Enabled" box can be unticked with "Default: on" under it**, so a running loop looks off; per-project overrides sit inside the project card | After returning to Loops, home-lab shows Off at 12m, then OK at 12m after re-enabling. onett keeps its own On and 1m override | Config Loops is 4,175px on a phone |
| **7b. Triggers** | Triggers page | 5 (Edit, At, Save, Turn off, Turn on); reopen Edit after reloading to verify the time | None | The regular schedule picker needs no config keys. Custom recurrence asks for cron syntax | When shows the edited time. The card switches to Off with a Turn on button, then back to On with Turn off. The changes are shown on the card without a separate confirmation | The schedule editor fits the phone, and the rule can move down the list after it is turned off |

On both viewports the role walk changes Chief of Staff from Claude to the existing `codex`
harness with `gpt-6.2-sol` and Medium effort. A separate walk creates `codex-chat` with App server
enabled in Config, saves, then reloads Config and checks that **App server** is still ticked
on the saved harness. It then picks that harness for the same role with `gpt-6.2-astra` and High
effort. Both walks check the card immediately after **Save agent**, then reload Agents and
reopen **Edit** to verify all three fields from the saved mock document. The mock does not
start Codex or check that the model can run.

The repository walk opens **Projects → Edit settings** on the existing onett project. It
replaces **Repo** (`bobbyrc/onett`) with `example-org/onett-fork`, saves, and checks for
“Saved and reloaded.” After reloading the browser, **Repo** shows the new value. **Default
branch** stays `main`, **Policy** stays on the default, and the deploy health URL and
`GOPROXY` value stay the same. The UI submits only the repository change. The mock stores
the patch in memory and supplies the save response. The real config validator accepts
`owner/name` syntax or an absolute local path. This walkthrough does not verify remote
access, a clone, or any change to a running daemon.

The limits walk saves three separate edits on each viewport. **Max concurrent runs** takes a
whole number. **Run timeout** takes a duration with a unit, such as `2h`. **Daily budget USD**
takes a non-negative number in US dollars, including decimals. The daemon treats zero budget
as no limit. The walkthrough checks the reload message after each save, then reopens Config and
checks the saved value. The in-memory mock supplies readback, and the Go parser checks the
submitted limits. No running task or spending counter changes in the walkthrough.

The policy walk changes **Auto merge** in the configured `default` policy's high-risk gate.
After saving and reopening Config, it checks that Auto merge stays off and both review and CI stay
required. It also feeds the before and after documents into the real policy evaluator for a
high-risk change on home-lab. Before the edit the decision permits automatic merge. After the edit
it requires human approval, review and CI. The browser shows the saved gate and the generic
reload message. No pull request runs through those gates.

The loop walk starts with Issue Intake on at 5m for home-lab. Config draws the unset factory
checkbox unchecked. The walk first saves explicit On, then unchecks the box and saves Off.
It checks the effective project rows after both Off and On saves, including the onett override.
Go produces both rows from the saved configuration, including the 30s Triggers interval and
the conditional Retro and Self-update states. Issue Intake's `OK` reflects seeded run history.
`Off` reflects the effective enabled setting. The walkthrough does not run or schedule a loop.

The trigger walk edits **Friday release notes** from 16:00 to 15:00 New York time. It checks
that saving closes the editor and updates **When**, then that **Turn off** shows **Off** and
**Turn on** restores **On**. After reloading Triggers, it checks that the card is still **On**
and reopens **Edit** to confirm **At** still reads 15:00. Both viewports exercise the same
steps. The mock persists the rule in memory and supplies the next run time for the edited
schedule. No firing is attempted.

### Desktop and phone evidence

| Job | Desktop | Phone |
|---|---|---|
| Role saved and editor reopened after reload | [Existing harness](shots/j1-role-existing-reopened-desktop.png), [new app-server harness](shots/j1-role-saved-desktop.png) | [Existing harness](shots/j1-role-existing-reopened-phone.png), [new app-server harness](shots/j1-role-saved-phone.png) |
| App server still enabled after reloading Config | [Saved Codex setting](shots/j1-app-server-reopened-desktop.png) | [Saved Codex setting](shots/j1-app-server-reopened-phone.png) |
| Project add, edit, remove | [Picker](shots/j2-add-project-desktop.png), [added](shots/j2-project-added-desktop.png), [repository after reload](shots/j2-project-repository-saved-desktop.png), [other settings edited](shots/j2-project-edited-desktop.png), [removed](shots/j2-project-removed-desktop.png) | [Picker](shots/j2-add-project-phone.png), [added](shots/j2-project-added-phone.png), [repository after reload](shots/j2-project-repository-saved-phone.png), [other settings edited](shots/j2-project-edited-phone.png), [removed](shots/j2-project-removed-phone.png) |
| Providers saved and test requested | [Setup](shots/j3-setup-telegram-desktop.png), [Telegram](shots/j3-telegram-tested-desktop.png), [Discord](shots/j3-discord-tested-desktop.png), [ntfy](shots/j3-ntfy-tested-desktop.png) | [Setup](shots/j3-setup-telegram-phone.png), [Telegram](shots/j3-telegram-tested-phone.png), [Discord](shots/j3-discord-tested-phone.png), [ntfy](shots/j3-ntfy-tested-phone.png) |
| Limits, validation, address restart and policy | [Concurrency](shots/j4-save-saved-desktop.png), [timeout](shots/j4-timeout-saved-desktop.png), [budget](shots/j4-budget-saved-desktop.png), [rejected](shots/j4-save-error-desktop.png), [restart](shots/j4-restart-desktop.png), [gate before](shots/j4-policies-desktop.png), [gate saved](shots/j4-policy-saved-desktop.png) | [Concurrency](shots/j4-save-saved-phone.png), [timeout](shots/j4-timeout-saved-phone.png), [budget](shots/j4-budget-saved-phone.png), [rejected](shots/j4-save-error-phone.png), [restart](shots/j4-restart-phone.png), [gate before](shots/j4-policies-phone.png), [gate saved](shots/j4-policy-saved-phone.png) |
| Secret presence | [Missing](shots/j5-secrets-desktop.png), [set](shots/j5-secret-set-desktop.png) | [Missing](shots/j5-secrets-phone.png), [set](shots/j5-secret-set-phone.png) |
| User added and role changed | [Saved role](shots/j6-user-saved-desktop.png) | [Saved role](shots/j6-user-saved-phone.png) |
| Loop and trigger schedule | [Loop off](shots/j7-loop-off-desktop.png), [back on](shots/j7-loop-saved-desktop.png), [trigger off](shots/j7-trigger-off-desktop.png), [back on after reload](shots/j7-trigger-saved-desktop.png) | [Loop off](shots/j7-loop-off-phone.png), [back on](shots/j7-loop-saved-phone.png), [trigger off](shots/j7-trigger-off-phone.png), [back on after reload](shots/j7-trigger-saved-phone.png) |

Two things hold across every job: the Config page shows the YAML key next to every label, and its
help text is the Go doc comment of the field, so about 20 of the 160 help paragraphs name Go
fields or other YAML paths (`Read it with IsolateOn`, `MaxLines:`, `see Harness.Billing`).

## Ranked changes

Ranked by how many owners hit the problem and how badly it stops them. 1 and 2 matter most: 1 is
the motivating job and today cannot be done without guessing; 2 touches every job.

### 1. Create a harness from the agent editor

**Problem.** Switching a role to Codex with app server needs a harness that does not exist yet.
The agent editor only lists harness names ([j1-agent-edit-desktop](shots/j1-agent-edit-desktop.png)),
so the owner has to leave for Config, invent a name, know the type value `codex`, and find the App
server box a screen away from the Type select
([j1-config-agents-desktop](shots/j1-config-agents-desktop.png),
[j1-add-harness-desktop](shots/j1-add-harness-desktop.png)). The built-in `codex` harness is not
listed there at all. `docs/getting-started.md` sends people to `onett.yaml` for this.

![The agent editor's harness list: bare names, no way to add one](shots/j1-agent-edit-desktop.png)

**Flow.**

1. Agents → **Edit** on a role. The **Harness** list labels each option with its type:
   `claude — Claude Code`, `codex — Codex`, `codex-app-server — Codex, app server`. The last option
   is **New harness…**.
2. Choosing **New harness…** opens a panel inside the editor, under the Harness row.
3. The owner picks what it runs on, ticks the options for that type, and keeps or edits the
   suggested name. Model, Effort and Permission mode switch to that type's lists at once.
4. **Save agent** saves the new harness and the agent in one change (one `PATCH
   /config/document` with both entries), so there is never a harness without its agent or an
   agent pointing at a harness that was not saved.
5. The card shows the new harness. If onett cannot find the program, the card says so.

**Final copy.**

- Harness option labels: `<name> — Claude Code`, `<name> — Codex`, `<name> — Codex, app server`,
  `<name> — Antigravity`, `<name> — your command`. Last option: `New harness…`.
- Panel heading: **New harness**. Lead line: "A harness is the agent program that runs this role.
  It is saved with this agent, and other agents can pick it afterwards."
- **Runs on** (choice): "Claude Code", "Codex", "Antigravity", "A command you write". (Never the
  test-only `fake` type.)
- Codex only: ☐ **Keep one Codex process per chat (app server)** — "Lets a chat take follow-up
  messages during a turn and shows how much context is used. If this Codex version is not
  verified, onett runs one process per turn instead and says so in the run log."
- Claude Code, Codex, Antigravity: ☐ **Full access** — "Runs the agent with no sandbox and no
  approval prompts. onett's agents work in throwaway copies, but they can still reach this machine
  and its network."
- A command you write: **Command** — "The program and its arguments, for example
  ./my-agent.sh --json."
- **Name** — prefilled `codex-app-server`, `codex-full-access`, `claude-full-access`, or the type
  with `-2`, `-3` until free. Hint: "How the harness is listed. Lower-case letters, digits and
  dashes."
- Name taken: "A harness named codex-app-server already exists. Pick it from the Harness list, or
  choose another name."
- Name invalid: "Use lower-case letters, digits and dashes only."
- Panel button: **Cancel new harness** (the Harness list goes back to what it was).
- Saved: "Saved. Chief of Staff now runs on codex-app-server (Codex, app server), model
  gpt-6.2-sol, effort medium."
- Card warning when `harness_cli_found` is false: "onett cannot find the codex program on this
  machine. Install Codex, run codex login as the user that runs onett, then check again." with a
  **Check again** button (refetches `/agents`).
- A refused save shows the server's problems under the form, each next to its field.

**Touches.** `web/src/components/AgentEditor.tsx`, a new
`web/src/components/HarnessQuickCreate.tsx`, the agent form's save helper (the function that builds
`changes`), `web/src/components/AgentCard.tsx` (warning), `docs/ui.md`.
**Kind.** Behaviour, JS only. **API change.** None: `PATCH /config/document` already takes a list
of changes, and `/agents` already reports `harness_cli_found`.

**Acceptance criteria (desktop and phone).**

- [ ] The Harness list labels every option with its type; the last option is "New harness…".
- [ ] Choosing it shows the panel; picking Codex shows the app server and Full access boxes and
      switches Model's suggestions to Codex models (`gpt-6.2-sol`) and Effort to Codex efforts.
- [ ] The name is prefilled and unique; a taken or invalid name shows the copy above and blocks
      Save agent.
- [ ] One click on Save agent writes the harness entry and the agent in a single request; the YAML
      tab then shows both.
- [ ] Cancel new harness restores the previous harness and leaves the file unchanged.
- [ ] The test-only `fake` type is never offered.
- [ ] With `harness_cli_found: false` the card shows the warning and Check again.
- [ ] Viewers and operators see no Edit and no panel (owner only, as today).
- [ ] At 390px the panel fits with no sideways scroll and Save agent is reachable below it.

### 2. Plain words: hide YAML keys, rewrite help, name fields in messages

**Problem.** Every field shows its YAML key beside its label
([j4-limits-desktop](shots/j4-limits-desktop.png)). Help text is the Go doc comment and leaks Go
names: "Read it with IsolateOn", "read it with RunShimOn", "see Harness.Billing", "MaxLines:",
"RequireChecks:", "Effort is the reasoning effort and PermissionMode…". A refused save says
`limits.max_concurrent_runs: must be greater than 0`
([j4-save-error-phone](shots/j4-save-error-phone.png)); the restart note says "server.addr"
([j4-restart-desktop](shots/j4-restart-desktop.png)); Secrets' "Used by" column says
`projects.onett.observe[0].options.token_env` ([j5-secrets-desktop](shots/j5-secrets-desktop.png)).

![Limits: YAML keys beside labels, and help that names Go fields](shots/j4-limits-desktop.png)

**Flow.**

- The label row shows the plain label only. An owner who wants the keys turns on **Show YAML
  keys** in the Config header (Visual tab); the choice is remembered in the browser.
- Help is the **first paragraph** of the doc comment. Developer notes (Go names, "read it with")
  move to a later paragraph of the same comment, which the schema does not send. The ~25 leaking
  comments are rewritten, and a Go test fails when help names a Go field or says "read it with".
- Wherever the UI names a setting to a person (problem list, restart note, Secrets' Used by), it
  says **Group › Entry › Field** in the page's own labels, as a link that opens that field.

**Final copy.**

- Header switch: **Show YAML keys**. (Off by default.)
- Problem banner: "Not saved. Fix the fields marked below:" then one line per problem, for example
  "Limits & budget › Max concurrent runs: enter a number greater than 0." Each line opens its field.
- Restart note: "Restart onett to apply: Server › Address." with **Restart now** and **Dismiss** (as
  today).
- Secrets, Used by: "Projects › onett › Sentry observer", "Channels › Telegram". Not set and used:
  the Status cell reads **Not set** in the stop colour, with "Used by … — it will not work until
  this is set." under the name. Not set and unused: "Not set" in muted text.
- Rewritten help (examples; the rest follow the same rule):
  - Run shim: "Keeps each agent running behind a small helper process, so a restart of onett does
    not end it; onett picks the run up again when it comes back."
  - Isolate: "Runs the agent without your personal setup for that program (Claude Code's
    connectors, plugins and hooks; Codex's config.toml). Sign-in still works. Turn on when a
    connector that comes and goes keeps breaking runs."
  - Daily budget (USD): "Stops starting new runs once today's agent cost reaches this amount. 0
    means no limit. Only pay-per-token harnesses count; chat with the chief of staff does not."
  - Billing: "How this harness is paid for. Detect automatically unless runs are counted wrong."
  - Max lines (policy): "A change with more added and deleted lines than this is at least medium
    risk."
  - Require checks: "For repositories that always run CI: a pull request with no checks waits,
    then blocks after 30 minutes, instead of counting as having no CI."
  - CI grace: "How long a new pull request with no checks yet counts as waiting for CI, so a fast
    review cannot merge before CI starts."
  - Effort (agent): "How hard the model thinks, in the harness's own words."
  - Paths (policy rule): "File patterns that match the change, for example deploy/** or *.sql."

**Touches.** `web/src/components/config/ConfigFieldInput.tsx` and `ConfigSection.tsx` (label row),
`web/src/pages/Config.tsx` (switch), the problem list in `ConfigEditor.tsx`, `RestartNow.tsx`,
`SecretsPanel.tsx`, a new `web/src/lib/describePath.ts` (path → "Group › Entry › Field", with
tests); `internal/config/config.go`, `options.go`, `channels.go` (comments),
`internal/config/schema.go` (first paragraph only) and a new test in `internal/config`;
regenerated `docs/config-ui-coverage.md` if it changes; `docs/ui.md`.
**Kind.** Copy plus JS and Go logic (help extraction, path naming). **API change.** None: `help`
keeps its shape, only its text changes.

**Acceptance criteria (desktop and phone).**

- [ ] With Show YAML keys off (the default), no field label on the Visual tab shows a dotted path.
      Turning it on shows them again and survives a reload.
- [ ] No help paragraph in `GET /config/document` contains a Go field name of the config structs or
      "read it with"; the new Go test enforces it.
- [ ] A 422 save lists each problem as "Group › Entry › Field: message" and each line opens that
      field.
- [ ] The restart note names settings by label, not by path.
- [ ] Secrets' Used by uses the same names; a used, not-set secret is marked in words and colour.
- [ ] The YAML tab is unchanged.

### 3. Fixed choices as dropdowns, built-ins listed, switches that tell the truth

**Problem.** Many settings with a fixed set of values are free text, so the owner has to know the
value: a project's Policy ([j2-project-config-top-desktop](shots/j2-project-config-top-desktop.png)),
a rule's Risk and a policy's Gates ([j4-policies-desktop](shots/j4-policies-desktop.png)), routing's
task kind and agent, a harness's Billing, a notifier's Min priority, Prod watch's Min level. The
Type list shows raw ids and offers the test-only `fake`. Built-in policies (`default`,
`supervised`) and harnesses (`claude`, `codex`) are invisible unless the file writes them. Worst:
an unset switch whose default is on is drawn **unticked**, with "Default: on" under it. An
inheriting loop can look off in Config while the Loops page shows it running
([j7-config-loops-phone](shots/j7-config-loops-phone.png)). Small bug: "OnReset to default (false)"
has no space ([j1-config-agents-desktop](shots/j1-config-agents-desktop.png)).

![Loops in Config: running loops drawn as unticked boxes](shots/j7-config-loops-phone.png)

**Flow and final copy.**

- **Switches.** A project shows the effective value and where it came from, such as
  "On · Project override" or "Off · Uses factory default". For ordinary loops an unset factory
  setting shows the built-in value. For project-dependent defaults the global control reads
  "Use built-in default" and shows the rule as help. Project rows show the daemon's effective
  result. Resolve the setting in this order: project override, factory value, built-in default.
  For a conditional factory default offer **Use built-in default**, **On** and **Off**. Choosing
  the built-in clears the saved value. At project scope **Reset project override** clears the
  override. A conditional loop can report Off even when On is saved.
  - Retro help reads "By default, runs only for onett's own project." An explicit setting wins.
  - Self-update help reads "Runs only for onett's own project when an update command is available."
    Show “Off · Only available for onett’s own project” on ordinary projects when the self
    project is known. On the self project, show “Off” with the prerequisite help when the daemon
    gives no specific reason. With **Use built-in default**, a command inferred by onett can
    enable Self-update. At factory scope, apply change 5’s command check before saving explicit
    **On**, even with zero projects. At project scope, the daemon requires a configured command
    wherever the setting resolves to On, including ordinary projects. Only the self project can
    run it.
- **Project › Who merges** replaces the Policy text box. Offer built-ins only when the document
  has no configured entry by that name. Add project uses the same labels and resolution.
  - "Small changes merge on their own — Low-risk changes can merge automatically. Medium- and
    high-risk changes wait for your approval." (built-in `supervised`)
  - "All risk levels can merge automatically — Merges wait for required review and CI."
    (built-in `default`)
  - "<name> · Custom policy — Review its risk gates in Policies." Use this label for every
    explicitly configured entry, including `default` and `supervised`. The default selection
    resolves the name `default` through the same rule. Show "Used when no project policy is set"
    alongside that entry. Automatic merges still need the policy's other checks.
- **Policy rule › Risk**: Low, Medium, High.
- **Policy › Gates**: the add row is a select of "Low risk", "Medium risk", "High risk" (already
  added ones are left out) with **Add gate**. Each gate labels its switch **Merge automatically**.
  When on, say “Changes at this risk level can merge once the required checks pass.” When off,
  say “Changes at this risk level wait for approval.” Keep **Require review** and **Require CI**
  as separate settings.
- **Routing**: the add row is two selects, **Task kind** (Feature, Bug fix, Chore, Improvement,
  Incident, Issue, Question, Review; kinds already routed are left out) and **Agent** (enabled
  agents by title). Each row's value is the same Agent select.
- **Harness › Billing**: "Detect automatically (default)", "Pay per token", "Flat-rate
  subscription".
- **Notifier › Min priority** and **Prod watch › Min level**: their allowed values, in words.
- **Type** (harness, deploy, observer, notifier, channel): words first — "Claude Code", "Codex",
  "Antigravity", "A command you write"; "Run a command", "No deploy"; "Sentry", "A command you
  write"; "Telegram", "Discord", "ntfy", "Log", "A command you write". `fake` is left out unless the
  file already uses it.
- **Built-ins.** Offer missing built-in policies in the picker. In the Config group show
  "Built-in settings are used until you add an entry with the same name." List the absent names
  only. Custom policies use the custom label everywhere, including project summaries.

**Touches.** `internal/config/config.go` (enum tags on billing, risk, min priority, min level),
`internal/config/schema.go` (a new optional `key_enum` on map nodes, for gates and routing kinds),
`docs/api.md` and `docs/openapi.yaml` (schema node field), `web/src/types.ts`,
`web/src/components/config/ConfigFieldInput.tsx` (switch, selects), `ConfigSection.tsx` (map add
rows, built-in notes), a new `web/src/lib/choiceLabels.ts` (value → words, with tests),
`AddProjectDialog.tsx`, `docs/ui.md`.
**Kind.** Behaviour, Go and JS. **API change.** Yes, additive: a `key_enum` list on schema map
nodes, and more `enum` values on existing string nodes. Policy names and agent names come from the
document and `/agents`. Project loop statuses use the existing `/loops` response. If that
response gives no reason for an ineligible Self-update row, show the prerequisite help beside
"Off" and reserve the specific reason for when it can be determined.

**Acceptance criteria (desktop and phone).**

- [ ] Given one self project and one ordinary project, unset Retro is On for self and Off for
      ordinary. Set a global value, add an opposite project override and reset it. The row
      tracks each effective result. With no self project both start Off.
- [ ] Self-update is Off on an ordinary project even with explicit On and a command.
      On the self project it is Off without a command, On with a configured or inferred command
      and an unset switch, and Off again when explicitly disabled.
- [ ] No switch reads "OnReset…".
- [ ] With no custom policies, the project picker and Add project show the built-in descriptions.
      With a configured `supervised` whose high-risk gate merges automatically, both show
      "supervised · Custom policy". A configured `default` stays custom when inherited.
- [ ] Risk, Billing, Min priority, Min level and every Type are dropdowns in words; a value the
      file holds that is not in the list still shows, as itself.
- [ ] Gates and Routing use selectors that list only unused keys. Turning off **Merge
      automatically** for a configured high-risk gate explains the approval requirement, and
      saving and reopening leaves the review and CI switches as they were.
- [ ] `fake` is never offered for a new harness.
- [ ] Harnesses and Policies name their built-ins when the file does not write them.

### 4. Project settings that fit on a phone

**Problem.** Projects is the Config page's first group, and it opens every project with every
sub-section: 16,314px on a desktop and 21,159px on a phone for two projects
([j2-project-config-phone](shots/j2-project-config-phone.png)). Each project carries ten empty
per-project loop sections. Instructions, often several paragraphs, is a one-line box. On a phone
the eleven group chips fill the first screen ([nav-config-phone](shots/nav-config-phone.png)).

![Config on a phone: the group chips fill the first screen](shots/nav-config-phone.png)

**Flow.**

- Each project is a closed row with a summary; **Edit** opens it. A link with `entry=<name>`
  (Projects' Edit settings) opens that project already open, as today.
- Inside, the sub-sections are in this order, each closable, only **Basics** open: Basics, Before
  every task, Environment for agents, Deploy, Watch production, Issues, Agents and routing for this
  project, Loop overrides, Advanced. A closed section says what it holds.
- Loop overrides lists only the loops this project sets, with a select to add one.
- On a phone the group chips become one select.

**Final copy.**

- Project row summary: "<repo> · <branch> · <Who merges label> · <deployer words or 'no deploy'> ·
  <n> checks". Use change 3's policy resolution and the same label as the picker, with the
  text after the dash available under **Who merges** in Basics. For example, a project inheriting
  a configured `default` reads "bobbyrc/onett · main · default · Custom policy · Run a command ·
  1 check". If the factory has no configured `default`, the policy label reads "All risk levels
  can merge automatically". Button: **Edit** / **Close**.
- Section titles and closed summaries: "Basics", "Before every task · 1 setup, 1 check",
  "Environment for agents · 2 variables", "Deploy · Run a command, health check", "Watch production
  · Sentry", "Issues", "Agents and routing for this project · none", "Loop overrides · Issue
  intake", "Advanced".
- Basics: Repository, Branch, Who merges (change 3), **Instructions for agents** as a 4-row text
  area — "Added to every agent's instructions for this project."
- Advanced › Path: "Leave blank to let onett keep its own copy in its data directory. Set a path
  only for a checkout dedicated to onett. onett can rewrite that checkout's Git settings, replace
  its `origin` remote with the configured repository, and, if the checkout is clean, switch it to
  the latest commit on the project's configured branch without keeping a branch checked out
  (detached HEAD)."
- Loop overrides empty: "This project uses the global loop settings. Change them under Loops." Add
  control: **Override a loop for this project** (select of loops not yet overridden).
- Phone group select label: **Settings group**.

**Touches.** `web/src/components/config/ConfigSection.tsx` (map entry rendering for projects), a
new `web/src/components/config/ProjectEntry.tsx` and `web/src/lib/projectSummary.ts` (with tests),
`web/src/lib/configGroups.ts` (sub-section order and titles), `web/src/pages/Config.tsx` (phone
select), the Config CSS, `docs/ui.md`. The summary uses the policy labels from change 3's
`web/src/lib/choiceLabels.ts`.
**Kind.** Visual and JS. **API change.** None.

**Acceptance criteria.**

- [ ] With the walk's two-project document, Config → Projects is at most two phone screens
      (≤1,700px at 390px) and one desktop screen before any project is opened.
- [ ] Opening the dogfood-shaped project with only Basics open is at most three phone screens.
- [ ] `/config?section=projects&entry=onett` opens that project and scrolls to it.
- [ ] Each closed section's summary matches the file (counts and words).
- [ ] At desktop and phone widths, opening Advanced shows the Path guidance before saving. It
      explains what happens when Path is blank, reserves a custom path for a dedicated checkout,
      and names the possible Git settings, origin and checkout changes.
- [ ] At desktop and phone widths, a project without an explicit policy that inherits a
      configured `default` with a high-risk approval gate shows "default · Custom policy" in both
      the closed row and Basics. Remove the custom policy and the row and picker show
      "All risk levels can merge automatically". Basics explains that merges wait for required
      review and CI.
- [ ] Loop overrides shows only set loops; adding one writes `projects.<name>.loops.<id>`.
- [ ] A section with a problem from a refused save opens itself and marks the problem.
- [ ] At 390px the group select replaces the chips and nothing scrolls sideways.

### 5. Edit loop defaults and project overrides from Loops

**Problem.** The Loops page shows each loop's state and schedule but only offers **Run**; turning a
loop off or changing how often it runs means leaving for Config → Loops
([j7-loops-desktop](shots/j7-loops-desktop.png)). The [phone walkthrough](shots/j7-loop-off-phone.png)
shows both project rows after changing the factory setting. The page only has project rows, so
editing any one row cannot change the default for other projects.

![Loops: state and schedule are shown, but only Run is offered](shots/j7-loops-desktop.png)

**Flow and final copy.**

- **Edit factory defaults** sits above the table and stays available to owners with zero projects.
  It opens a **Factory loop defaults** sheet on Loops. Help reads “Defaults apply to projects
  without an override for that setting.” The **Loop** picker lists configurable loops, including
  Self-update. After picking one, load its saved factory choices. **Enabled** offers **Use
  built-in default**, **On** and **Off**. Show the built-in setting or conditional help from
  change 3. **Run every** shows the saved interval, with “For example 30s, 5m or 1h.” and
  **Use built-in interval** to clear it. Show the built-in interval, for example “Built-in
  interval: 5m.” Keep the current draft open if the owner tries to change loops with unsaved
  edits. Offer **Keep editing** and **Discard changes**.
- For factory **Self-update**, validate explicit **On** against the saved factory update
  command before sending any change. A missing, empty or whitespace-only command blocks the
  save, keeps the draft and shows “Configure a factory update command before turning
  Self-update on.” beside **Enabled**. Link **Self-update settings** to Config’s Self-update
  group. Apply the same check with zero projects. A command inferred for onett's own project
  or set on a project can make that project eligible, but a future project can inherit the
  factory's explicit On without inheriting that command. Reopen the editor after saving the
  command in Config to read the latest settings. **Off** and **Use built-in default** remain
  available without a factory command.
- **Save defaults** writes only the selected loop's changed enabled and interval fields. Clearing
  either field deletes it from the document. Keep every project override and other setting.
  Refresh both the document and the effective Loops rows after the daemon confirms the save.
  Say “Saved factory defaults for Issue Intake.” **Cancel** discards the draft and returns
  focus to **Edit factory defaults**.
- Each configurable project row gets an **Edit** button labelled “Edit Issue Intake for onett”
  for assistive technology. It opens **Issue Intake · onett** on Loops. **Enabled** offers
  **Use factory default**, **On** and **Off**. **Run every** uses the same duration hint and
  offers **Use factory interval**. Each inheritance choice clears only its own project field.
  **Reset project override** clears both in the draft and preserves other settings for that loop.
  **Save** applies the draft. **Cancel** returns focus to the row's **Edit** button. Always show
  the daemon's effective state and which settings inherit. For example, the switch can inherit
  while the interval is overridden. Apply change 3's prerequisite help to conditional rows.
- After a project save, name the project and show the effective status and interval returned
  by the daemon. Say “Issue Intake for onett is off. Saved interval: 10m.” or “Issue Intake
  for onett is on. Runs every 10m.” When the saved choice and effective state differ, say
  “Saved Self-update settings for onett. Self-update is off.” and show the prerequisite help.
- A blank custom interval, zero or an invalid duration shows “Enter a duration greater than
  zero, such as 30s, 5m or 1h.” Keep the draft and the last confirmed status after a refused
  write. Show “Loop settings couldn’t be saved.” and the redacted cause. For an explicit On
  that the daemon refuses because a Self-update command is missing, use “Onett couldn’t save
  Self-update as On. Configure an update command or choose a different Enabled setting.” and
  link **Self-update settings** to Config's Self-update group.
- If the document changed meanwhile, show “Settings changed while you were editing.” Offer
  **Load latest settings** without resubmitting the stale draft. If the file was saved but
  reload failed, say “Settings saved. Onett couldn’t reload them.” with the redacted cause.
  Label the existing rows “Last confirmed settings” until a fresh response is available.
- The Triggers loop has a fixed check interval. Omit Triggers from the defaults picker.
  Its rows show status and schedule with **Manage triggers** linking to Triggers. Operators
  and viewers keep their current access. Only a signed-in owner sees factory or project edits.

**Touches.** `web/src/pages/Loops.tsx`, a new `web/src/components/LoopControls.tsx`, a new
`web/src/lib/loopConfig.ts` (selectively patching factory and project settings, with tests),
`docs/ui.md`.
**Kind.** Behaviour, JS only. **API change.** None. Read the editable document and its version
from `GET /config/document`, apply changes with `PATCH /config/document` in the owner session,
and fetch effective rows from `GET /loops`. Reuse Config's version conflict and reload error
handling. A failed reload can leave some new settings active, so report the last confirmed
view and give the owner a refresh action.

The current Go validator checks for a missing Self-update command inside its per-project
validation. An empty factory accepts explicit On without a command, then rejects adding an
ordinary project that would inherit On without a command. The factory editor prevents the
initial write using the existing API.

**Acceptance criteria (desktop and phone).**

- [ ] An owner opens a project row's editor, saves Off and a shorter interval, then saves On.
      After each save the effective row and feedback update without a page reload. Another
      project stays at its previous settings.
- [ ] With zero projects, an owner opens **Edit factory defaults**, selects Issue Intake,
      chooses Off and enters 10m. After saving and reopening, Off and 10m are selected.
      The write changes only `loops.issue_intake.enabled` and `loops.issue_intake.every`.
- [ ] With an inheriting project and one that overrides both fields, saving factory Off and 10m
      changes the inheriting row to Off at 10m without a page reload. The overridden row keeps
      its settings. Resetting the defaults restores built-in On at 5m for the inheriting row.
- [ ] Reset the factory interval alone and Off remains saved. Reset the factory enabled setting
      afterwards and the inheriting row returns to On. From a project row, clear only its enabled
      override and confirm its interval remains overridden. Reset both, save, reopen and confirm
      the row inherits both fields. Unrelated settings survive each save.
- [ ] The defaults sheet explains Retro’s conditional default and Self-update’s prerequisites.
      With zero projects and no configured factory update command, choosing explicit On and
      pressing Save defaults shows the command hint and link, keeps the draft and sends no
      config write. Repeat with a whitespace-only command, and with projects whose commands are
      set only as overrides or inferred for the self project. Off and Use built-in default can
      still be saved without a factory command.
- [ ] With a factory command configured, explicit On saves with zero projects and can be read
      back on reopening the defaults sheet. With a self project and an ordinary project,
      saving On enables the self project. The ordinary project stays Off. Without a command
      or inference, the self project shows Off under the built-in default.
- [ ] The Triggers row links to Triggers for rule edits and has no factory or project setting controls.
- [ ] Operators and viewers see status and schedule text. Factory and project editing controls
      are owner-only.
- [ ] A bad duration ("5 minutes") shows the duration hint and leaves the effective schedule unchanged.
- [ ] A concurrent edit gets a conflict message and a way to load the latest settings.
      If the file saves but reload fails, feedback identifies the partial success and the old
      rows are labelled as last confirmed. A refused write keeps the draft.
- [ ] At 390px the factory and project forms stack fields and actions without sideways scroll.

### States across the proposed flows

- **Loading.** Show “Loading settings…” while opening an editor. On submit, use “Saving…”
  and disable duplicate saves. Keep the draft visible until the response arrives.
- **Empty.** On Projects with no entries, show “No projects yet.” and **Add project**. On Loops
  with no project rows, show “Add a project to see its loops.” Keep **Edit factory defaults**
  available to owners. Preserve the Triggers empty examples and the Setup provider picker.
- **Error.** Keep input and focus the first field with a validation problem. If loading fails,
  show “Couldn’t load settings.” with **Try again**. Distinguish a refused write from a write
  followed by a failed reload. A failed provider test says “Test failed. Check the connection
  settings and try again.” Include the redacted cause when available. If Setup saved a token
  before a config refusal, show “Token saved. Connection settings could not be saved.”
- **Permission denied.** Keep existing read access and owner-only editing. Hide owner controls
  for operators and viewers. If a save receives a refusal after a session changes, show “Only
  an owner can save these settings.” Keep the draft available. The server continues to enforce
  permissions on every write.

## What can run in parallel

| Change | Main files | Can run with | Must wait for |
|---|---|---|---|
| 1 Harness from the agent editor | `AgentEditor.tsx`, new `HarnessQuickCreate.tsx`, `AgentCard.tsx` | 2, 5 | — |
| 2 Plain words | `ConfigFieldInput.tsx`, `ConfigSection.tsx`, `Config.tsx`, `SecretsPanel.tsx`, `RestartNow.tsx`, `internal/config/config.go`, `schema.go` | 1, 5 | — |
| 3 Choices and switches | `ConfigFieldInput.tsx`, `ConfigSection.tsx`, `internal/config/config.go`, `schema.go`, API docs | 1, 5 | 2 (same field and Go files) |
| 4 Projects that fit | `ConfigSection.tsx`, `Config.tsx`, `configGroups.ts`, new `ProjectEntry.tsx` | 1, 5 | 2 and 3 (same files; Who merges comes from 3) |
| 5 Edit from Loops | `Loops.tsx`, new `LoopControls.tsx`, new `loopConfig.ts` | 1, 2, 3, 4 | Verify alongside 3 so both editors use the same labels and resolution rules |

Start 1, 2 and 5 together. Do 3 after 2, then 4 after 3.
Integrate the `docs/ui.md` sections in sequence because they share a file.
Changes 1, 2 and 5 have implementation branches. Apply this audit's acceptance criteria to those
branches before opening any follow-up for the same work.

## Doc changes so the UI path comes first

1. `docs/getting-started.md`, **Running roles on Codex**: after change 1, lead with "Agents → Edit
   on the role → Harness → New harness… → Codex, tick Keep one Codex process per chat, Save agent".
   Keep installing Codex and `codex login` first (they are outside onett), and keep the YAML as
   "In the file". Until change 1 ships, say the built-in `codex` harness can already be picked on
   the Agents page; only app server needs a harness entry.
2. `docs/getting-started.md`, step 12: lead with the Secrets tab; the `secrets.env` shell commands
   go under "By hand".
3. `docs/getting-started.md`, step 13: a project paused in the file can be resumed from Config →
   Projects (untick Paused, Save), not only by editing the file.
4. `docs/channels.md` already leads with Setup and Secrets before the shell steps. When pointing
   readers to Setup, include the new **Open Setup** entry in Channels & notifiers.
5. `docs/ui.md`: each change updates the Config, Agents and Loops sections as it lands.

## Decisions made here

- **API tokens stay off the UI.** The owner token is read with `onett token` on the machine. Showing
  or rotating it in a browser would widen what a stolen session can take
  ([token-boundary.md](../token-boundary.md)). Users and roles are already fully in the UI.
- **Agent CLI sign-in stays in the terminal.** `claude` and `codex login` run as the user that runs
  onett; the UI says so (change 1's card warning) rather than trying to do it.
- **Built-in entries stay out of the file.** The UI lists them in a note and writes an entry only
  when the owner changes one, the same rule Agents already follows.
- **YAML keys are hidden, not removed.** Owners who write config as code turn on Show YAML keys.

## Open questions for the owner

1. Change 1's harness names: is `codex-app-server` the right suggested name, or should a new
   harness for an existing type replace the built-in (`codex`) instead of adding a second one?
2. Change 3 adds `key_enum` to the schema (an additive API change). Acceptable, or keep the gate
   and task-kind lists in the frontend?


## Audit acceptance criteria

- [ ] Each listed job has a reproducible desktop and phone walkthrough to a saved or refused
  result. The evidence labels simulated responses and identifies outside prerequisites.
  The walk covers the current owner UI. The proposed owner-only editors, inheritance resets
  and conflict handling are acceptance checks for the implementation.
- [ ] The five ranked changes include final copy, ownership boundaries, expected API impact
  and checks that apply at both viewport sizes.
- [ ] Custom merge policies and conditional loop defaults use the effective configuration.
  The Loops page provides separate paths for project overrides and factory defaults.
