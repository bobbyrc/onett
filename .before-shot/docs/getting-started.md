# Getting started

This walks you from a fresh checkout of onett to a first merged pull request on a throwaway
repository. Do it on a test repository first. Onett opens PRs, merges them and, if you configure
it, deploys, so the first run should touch nothing you care about.

Terms used here are defined in the [README](../README.md#terms-used-below). In short: a **task**
is a unit of work, a **run** is one agent attempt at it, a **role** picks the agent and its
instructions, and an **approval** is a decision onett is waiting on from you.

**The web UI is the easiest way through this guide.** After step 2, run `./onett serve`, then
`./onett open` in a second terminal, create the owner account on the page it opens and follow
the "Finish setting up onett" card on the
Overview: add a project on the **Projects** page, check agents and policy on the **Config** page,
connect Telegram, Discord or ntfy on its **Setup** tab, and set secrets on its **Secrets** tab.
The steps below show the same setup with the CLI and `onett.yaml`, which suits scripts and
config-as-code; each step notes where the UI does it. The Config page's settings are kept in step
with the config by [config-ui-coverage.md](config-ui-coverage.md) and a test.

## 1. Check the prerequisites

- `git`, and `gh` logged in to GitHub (`gh auth status`). Onett uses `gh` to open and merge PRs.
- `mise`. The repository's `mise.toml` pins the Go version, and `mise exec --` runs commands with it.
- Node.js and npm. They are needed only to build the web UI.
- The agent CLIs you plan to use. The default `senior-engineer` role runs on Codex, and the
  `chief-of-staff` and `code-reviewer` roles run on Claude Code. Install and log in to both (`codex` and
  `claude`), or change the roles to use only one. No agent CLI yet?
  [Try it without a paid agent](#try-it-without-a-paid-agent) puts a small script in their place.

## 2. Build onett

From the repository root:

```sh
mise exec -- scripts/build.sh    # builds the web UI, then ./onett with the UI embedded
```

The script installs the web dependencies when they are missing or out of date (`npm ci`), builds
the UI into `internal/api/webdist`, then builds `./onett` with that UI embedded and the version
set. `OUT=path` writes the binary somewhere else. The README's Quick start builds the same way.
Move the binary somewhere on your PATH, or keep using `./onett`.

Check it:

```sh
./onett version
./onett help
```

## 3. Create a throwaway repository

```sh
gh repo create onett-trial --private --add-readme --clone
cd onett-trial
pwd    # note this path; you will need it in step 4
```

`--add-readme` gives the repository a first commit, so it has a default branch for onett to read.
Onett reads the branch name when you add the project, so the branch need not be called `main`.

## 4. Write the config

*In the UI:* skip `init`. Run `./onett serve` (step 5), open **Projects** and use **Add project**
(see **Adding a project** below). To hold the project until you are ready, pause it
from the same page. The rest of this step is the file-based way.

```sh
./onett init --project trial --repo YOUR_GITHUB_USER/onett-trial --no-checks
```

This writes `~/.config/onett/onett.yaml`. It refuses to overwrite an existing file. The starter
file has a `log` notifier. Then it adds the `trial` project with the same flow as
the **Adding a project** steps below: onett copies the repository from GitHub, reads its branch and
checks it. `--no-checks` says the project has no setup or checks, which is right for this
repository. Without a terminal, `init` needs one of `--use-guess`, `--setup CMD --check CMD` or
`--no-checks` for the project, as `onett project add` does; `--yes` answers its final question.

With only the `log` notifier, onett cannot tell you when a goal blocks. So when you run `init` in a
terminal it asks once how to reach you: `[1] Telegram [2] Discord [3] ntfy [4] skip`, and then only
for non-secret values (your user ID, or the ntfy topic). To skip the question, or to run `init` from
a script, pass flags instead: `--notify ntfy --ntfy-topic T [--ntfy-server URL]` and/or
`--channel telegram|discord --user-ids ID[,ID]`. Without a terminal and without flags it never asks;
it prints a warning that onett cannot reach you and points at `onett doctor`.

The config never holds a token. For Telegram and Discord, `init` creates
`~/.config/onett/secrets.env` (mode 600) with an empty `TELEGRAM_BOT_TOKEN=` or
`DISCORD_BOT_TOKEN=` line, unless the file exists, and tells you which key to fill in; see
[channels.md](channels.md) for getting the token. An ntfy topic on `ntfy.sh` needs no secret. Open it in your editor and add `paused: true` to the
`trial` project, so the factory starts nothing until you are ready:

```yaml
projects:
  trial:
    repo: "YOUR_GITHUB_USER/onett-trial"
    path: "/absolute/path/to/onett-trial"
    paused: true        # nothing starts for this project until you set this to false
```

`paused` is a key of the project, next to `repo`. There is no `path` line: onett keeps its own copy
of the repository in its data directory (`<data_dir>/repos/trial`) and runs agents there. That copy
is not the clone from step 3, and it is never your checkout. The project's `repo` decides which
repository onett fetches from and pushes to. onett sets the copy's `origin` to that repository and
keeps only a short list of the copy's local git settings, so put settings you need in your global
git config.

Every other key is optional and has a default. `onett.example.yaml` in the repository lists every
option with its default.

**Roles.** Onett ships with job-role agents. Each has a `title`, instructions that say what it
knows and does, and, optionally, `context` (repo files it reads first; missing files are skipped)
and `tools` (tool permission rules pre-approved for its runs; Claude Code honours them, Codex
ignores them and config validation warns). The harness (which agent CLI runs it)
and the model are secondary settings you can change per role.

| Role key | Title | What it does | Old name |
|---|---|---|---|
| `chief-of-staff` | Chief of Staff | the agent you chat with; turns requests into tasks and goals | `orchestrator` |
| `senior-engineer` | Senior Engineer | writes and tests the change for a feature, bug fix or chore | `implementer` |
| `code-reviewer` | Code Reviewer | reviews a PR with fresh context | `reviewer` |
| `tech-lead` | Tech Lead | answers questions about the codebase and triages bug reports | `triager` |
| `sre` | Site Reliability Engineer | investigates production incidents | `sre` |
| `platform-engineer` | Platform Engineer | acts on retro findings to improve the factory | `improver` |
| `product-designer` | Product Designer | designs product behaviour; reached with `--role` | new |
| `visual-designer` | Visual Designer | designs the look of the UI; reached with `--role` | new |

The old names still work as aliases in config, routing and `--role`. The two designer roles have
no task kind, so a task reaches them only with `--role`.

**Changing a built-in role.** An entry under the top-level `agents:` that names a built-in role
replaces it whole; it does not keep the fields you leave out. So give it at least a harness and a
prompt:

```yaml
agents:
  senior-engineer:
    harness: claude                    # the built-in runs on codex
    prompt: builtin:senior-engineer
```

Leave either one out and the config does not load; the error names the line to add. Add `model`,
`description` and the rest if you want them (`onett.example.yaml` shows every field). The
per-project form below is different: it keeps what it leaves out.

**Adding a project.** You do not edit the file by hand for a second repository. The UI's **Add
project** dialog and `onett project add` run the same flow, and onett checks the repository before
it saves anything.

1. **Pick the repository.** In the UI, pick one of your GitHub repositories from the list, or type
   `owner/name` or paste a GitHub link. The list comes from the GitHub CLI (`gh`) on the machine
   onett runs on.
2. **onett copies it** into its own data directory (`<data_dir>/repos/<name>`, where the name is the
   repository's name), reads the default branch and checks that it can open pull requests. If the
   copy fails, nothing is saved: the dialog or the CLI shows GitHub's own message and, when one of
   your repositories has a close name, a "Did you mean" suggestion.
3. **onett guesses setup and checks** from the repository's files: `npm ci` and `npm run lint` from a
   `package.json` with a lockfile and scripts, `go mod download` with `go vet ./...` and `go test
   ./...` from a `go.mod`, and so on. It only reads files; it runs nothing to guess. These run in each
   task's copy, before the agent starts (setup) and before onett opens a pull request (checks), with
   the agent's limited environment, never your credentials. You can change them. When nothing is
   guessed, you type your own commands or choose **No setup or checks**. Either way you choose
   explicitly; a project is never saved with setup and checks you did not see.
4. **You add it.** Only then is the project written to `onett.yaml`. A new project starts with the
   `supervised` policy: small, low-risk changes merge on their own once the reviewing agent approves
   and CI passes, and bigger ones, and any change to dependencies, CI, migrations or auth, wait for
   you. **Advanced** (in the UI) or `--policy default` gives the other policy, where every change
   merges on its own. A project already in `onett.yaml` with no `policy` line still uses `default`.
5. **onett offers one first task**, a question that asks an agent to explain how the repository is
   built and tested. It is offered after the project is added and is never started without a click
   (the CLI prints the command; nothing runs unless you run it). The task asks the agent to read the
   code and change nothing. It still runs setup and checks in a task copy, so you see the whole path
   work before you hand over real work. If the agent did change files, onett would commit them and
   open a pull request as it does for any task, so the question is read-only only by its instruction.

onett keeps its own copy, and gives each task a copy of its own. Keep working in your own checkout.
Never point onett at your checkout: a directory already at onett's place for that name that is not
a clean copy of the same repository (another `origin`, or uncommitted changes) stops the add with an
error, so onett never takes over a checkout.

If `gh` is not signed in on this machine, the dialog shows `gh auth login` with a **Check again**
button. A public repository can still be checked, but a GitHub project cannot be added until `gh` is
signed in, because onett opens its pull requests through it. The CLI stops with the same fix and
adds nothing. Run `gh auth login`, then run the command again.

On the command line:

```sh
./onett project add                                  # lists your repositories and asks the same questions as the UI
./onett project add YOUR_GITHUB_USER/onett-two       # the repository is given; the same questions follow
./onett project add YOUR_GITHUB_USER/onett-two --use-guess --yes   # no terminal: accept the guessed setup and checks
./onett project add YOUR_GITHUB_USER/onett-two --no-checks --yes   # no terminal: no setup or checks
./onett project add YOUR_GITHUB_USER/onett-two --setup ./scripts/bootstrap.sh --check "make lint" --yes
```

`--name`, `--branch` and `--policy supervised|default` are optional and rarely needed. `--yes`
answers the final "Add NAME?" question. There is no `--path`: passing it is a usage error. The
older `onett project add NAME --repo OWNER/NAME` still works, with NAME taken as `--name`.

Without a terminal (in a script, or from `init`), the repository is required and the setup choice must
be explicit: `--use-guess`, `--setup CMD` (repeatable) with `--check CMD` (repeatable), or `--no-checks`. Otherwise the command
prints what it guessed, says "Nothing was added." and exits with status 1. The command edits
`onett.yaml` itself, then asks the running daemon to reload it. If onett is not running, it says the
project is read when onett starts.
Then run `./onett config --reload` (or restart `onett serve`) so the daemon starts using it.

**Per-project agents.** A project can change the agent roles for itself. Under `agents:`, give a
role name the fields to change (`harness`, `model`, `prompt`, `args`, `description`); the fields you
leave out keep the global role's values, and a name the global config does not define adds a role
that only this project has. Under `routing:`, send a task kind to a role for this project only, and
kinds you leave out keep the global routing. `onett.example.yaml` shows `myapp` running its
senior engineer on Claude Code with a different model.

**Per-project checks.** `checks` lists commands onett runs in the worktree after the agent
finishes and before it commits and pushes. A failure re-queues the task with the output instead of
opening a PR that CI would reject:

```yaml
    checks:
      - name: tests
        run: "mise exec -- go test ./..."
        timeout: 10m        # default 10m
```

**Setup.** `setup` lists commands onett runs in each fresh worktree before the agent starts, for
example to install dependencies the agent needs to build and test. It runs on every attempt, so
make the commands idempotent (`npm ci` rather than a one-off install). A failing setup command
fails the attempt and re-queues the task with the command's output; the agent never runs:

```yaml
    setup:
      - name: web deps
        run: "cd web && npm ci --prefer-offline --no-audit"
        timeout: 5m         # default 10m
```

**Environment.** Agents get a small allowlisted environment, not onett's own, so `GH_TOKEN` and
similar secrets are not passed on. A harness can name extra variables to pass through with
`inherit_env: [NAME, ...]`. Worker agents are never given the onett API token. Setup and checks
run with that same environment (the allowlist, the harness's `inherit_env` and the project's `env`),
not onett's, because they execute code the agent may have written.

**Budget.** `limits.daily_budget_usd` stops new task runs once the day's reported cost reaches it.
It counts only pay-per-token runs: runs on a subscription (Claude Code signed in with claude.ai,
Codex signed in with ChatGPT) are left out, and a harness's `billing` setting overrides detection.
The budget is checked before each run starts and counts runs in flight too, but a running run
counts as $0 until it ends unless its harness is Claude Code with a `price` that has a
`cached_input_per_mtok` rate: then onett counts the run's prompt tokens so far at that rate, a
low estimate that the reported cost replaces when the run ends. On a subscription, set that
harness's `billing: subscription` too: the mode is otherwise detected only when a run ends, so
the estimate would count while the run is going. Codex reports no cost, so give its harness a
`price` to count an estimate (shown as `~$0.42`).

Check the setup before you start the daemon:

```sh
./onett doctor
```

It prints one `ok`, `warn` or `FAIL` line per check (config, git, `gh` login, the harness CLIs,
each project's clone and pause state, and the daemon). A `FAIL` line says how to fix it and makes
`doctor` exit 1. The daemon is not running yet, so its check is a warning at this point.

## 5. Start the daemon

In its own terminal:

```sh
./onett serve
```

It keeps running and prints the address it listens on (`127.0.0.1:7777` by default). Leave it
running. Stop it with Ctrl-C.

If there is no config file yet, `onett serve` writes the same starter file `onett init` writes
(no project, only the log notifier; `--addr HOST:PORT` picks its listen address; it never overwrites an existing file) and says where. While no
owner account exists it prints one line saying so: run `./onett open` (below) and create the owner
account on the page it opens, then follow the "Finish setting up onett" card on the Overview (add
a project, check the agents, choose a policy, set up a way to reach you, set secrets). That
address carries a setup code after `#`, not your token; opened without it, the page only says to
run `onett open`.

In a second terminal:

```sh
./onett doctor       # one ok, warn or FAIL line per check: config, git, gh, agent CLIs, clones, daemon
./onett status       # factory state, pending approvals, blocked tasks and running runs
./onett open         # open the web UI; on first run you create the owner account there
```

`onett status` reads "Factory: running" because the factory is not paused. The project is paused
separately, so no run for `trial` will start yet.

`onett status` also prints the daemon's version, and `onett doctor` warns when that differs from
the version of the `onett` you typed: after a rebuild, the daemon keeps running the old code until
you restart it. `./onett doctor --no-daemon` skips the checks that contact the daemon, so you can
validate a config file before anything runs.

The web UI asks for a username and password; the first run creates the owner account. The CLI does
not use a password. It finds the daemon through the config file's `server` address and reads the API
token from the daemon's data directory (`~/.local/share/onett/token` by default). On another
machine, set `ONETT_API` and `ONETT_TOKEN` instead.

To keep the daemon running without a terminal on macOS, install it as a launchd service (launchd is
the macOS service manager). It starts at login and restarts the daemon if it crashes:

```sh
./onett service install     # write the plist and start the daemon
./onett service status      # running (with pid) or not, and where the log is
./onett service uninstall   # stop it and remove the plist
```

The log is `onett.log` in the data directory (`server.data_dir`). Use either `serve` in a terminal
or the service, not both: the second one cannot listen on the same address.

## 6. Create a small task while the project is paused

```sh
./onett task create --project trial --kind chore \
  --title "Add a usage section to the README" \
  --body "Add a short section to README.md that says how to run the tests. Keep it to five lines."
```

The task is created and stays `queued`. A paused project is skipped when work is claimed, so nothing
runs yet. Check the task:

```sh
./onett task list --project trial
```

## 7. Unpause the project and watch the run

Set `paused: false` for `trial` in `~/.config/onett/onett.yaml`, then reload the config:

```sh
./onett config --reload
```

Onett re-reads the file without a restart. From here the work runs on its own. Watch it:

```sh
./onett status                      # "Running" lists the active run and its ID
./onett run list --project trial    # every run, with status
./onett run logs RUN_ID --follow    # stream the agent's output; Ctrl-C stops following
./onett events --follow             # the live event stream, all projects
```

In the web UI, the Overview page shows active runs and the **Needs you** list. Tasks shows every
task and its status. Runs opens a run's full log.

A run ends with one of these outcomes:

- **Changes made**: onett commits them, pushes a `onett/...` branch, opens a PR and moves the
  task to `review`.
- **No changes needed**: the task is done, and the summary explains why.
- **Failed, or the agent reports `failed`**: onett queues the task again for another attempt,
  until `max_attempts` is used up. Then the task is blocked. The same happens when CI fails or the
  code reviewer asks for changes.
- **Denied or stalled**: the task is blocked at once, with the reason, and you are notified.

Once the PR exists, the PR shepherd waits for CI and runs a code-reviewer agent. Your trial repository
needs no CI. Onett treats "no checks" as passing, so the code reviewer is the only gate. A small docs
change is usually rated `low` risk. If the agent and the policy both agree, the PR merges on its
own after the code reviewer approves and CI is green, whatever its risk. Under the opt-in `supervised`
policy (`policy: supervised` on the project), only `low` risk merges alone; otherwise it waits
for you, as in step 8.

To add your own risk rules to a policy, use `extra_rules`. Setting `rules` instead **replaces** the
built-in protections (migrations, CI, auth, dependency manifests, onett's own gates and agent
instructions) and you must then copy them back in. Built-in rules also rate work onett assigned
itself (task sources `followup` and `retro`) `medium`, so under `supervised` it waits for your approval. For a
repository that always runs CI, set the policy's `require_checks: true`: a PR with no checks then
waits instead of being treated as "no CI".

The retro loop files one improve task a day from recent blocked tasks, friction (what agents
report slowed them down) and incidents. It is on by default only for the `self_project`. A
friction report of a problem that already has an open issue is added to that issue as a comment
instead of filing a duplicate: onett matches it by the words of its title and body, or the agent
names the issue and onett checks that claim.

## 8. Answer approvals

With the default policy nothing waits for you here. Under the opt-in `supervised` policy
(`policy: supervised` on the project), a `medium` or `high` risk change does not merge on its
own. The task moves to `awaiting_approval`,
and the request appears in the web UI's **Needs you** list and in:

```sh
./onett approvals                                   # pending approvals
./onett approve APPROVAL_ID                         # approve: the PR merges
./onett approve APPROVAL_ID --reject --note "Split this into two PRs"
```

An approval covers one commit on the PR. If the PR changes after you were asked, the approval is
withdrawn and onett checks the PR again.

## 9. Retry or cancel a blocked task

A blocked task has stopped and will not start again on its own. Look at the reason first:

```sh
./onett task show TASK_ID           # shows the blocked reason and the run history
```

Then either give the agent guidance and retry, or cancel:

```sh
./onett task retry TASK_ID --note "The README is at the repo root, not in docs/."
./onett task cancel TASK_ID
```

The `--note` is added to the task body for the next attempt. Onett also marks a task blocked after
`limits.max_attempts` (default 3) failed attempts.

## 10. Add a deployer (optional)

A deployer releases a project after its PR merges. Without one, a merge is the end of the task. Two
options:

**Nothing is released by onett** (for example, the platform deploys on push). Use `noop`. Onett
still runs the health window and the observers after each merge.

```yaml
projects:
  trial:
    # ...
    deploy:
      type: noop
```

**A shell command releases it.** Onett runs the `deploy` command in the project's clone, with the
commit to release in `ONETT_REF`. A failed health window runs `rollback` with the previous healthy
release in `ONETT_ROLLBACK_ID`:

```yaml
projects:
  myapp:
    # ...
    deploy:
      type: command
      options:
        deploy: "vercel deploy --prod --yes"
        rollback: "vercel rollback $ONETT_ROLLBACK_ID --yes"
      health_url: https://myapp.example.com/healthz   # must answer 2xx during verify_for
      verify_for: 10m          # watch a release this long before calling it healthy
      timeout: 30m             # fail a release still building after this long
      auto_rollback: true
```

Every option, and how deployers read command output, is in [plugins.md](plugins.md#deployers).

To see releases from a terminal, run `./onett deploys`, and `./onett deploys show ID` for one release's fields and evidence log (why it failed).

## 11. Add a Sentry observer (optional)

An observer reports production problems. The prod watch loop polls every observer (every 10 minutes
by default) and opens an `incident` task for each new problem above the threshold. The Sentry
observer needs an auth token with `project:read`:

```yaml
projects:
  myapp:
    # ...
    observe:
      - name: sentry-prod
        type: sentry
        options:
          org: acme
          project: myapp
          # token_env defaults to SENTRY_AUTH_TOKEN
```

Put the token in `secrets.env` (next step), not in the YAML. Details, including self-hosted Sentry
and the query option, are in [plugins.md](plugins.md#sentry).

## 12. Keep secrets out of the config

Onett reads `~/.config/onett/secrets.env` when `onett serve` starts, before it reads the
config. Each line is `KEY=value`. Blank lines and lines starting with `#` are skipped, and one pair of
matching quotes around a value is removed.

```sh
mkdir -p ~/.config/onett
touch ~/.config/onett/secrets.env
chmod 600 ~/.config/onett/secrets.env
code ~/.config/onett/secrets.env    # add lines like SENTRY_AUTH_TOKEN=...
```

- A variable already set in the environment wins over the file.
- In the config, `${NAME}` is replaced with the value of `NAME`. If `NAME` is not set, `onett serve`
  refuses to start and names the variable. A bare `$NAME` is left alone, so it can be used in shell
  commands such as the rollback above.
  `${NAME}` is refused in text that reaches agents: an agent's `prompt_text`, `description` and
  `args`, a harness's `args` and the arguments in its `command` (everything after the program
  name), and a project's `instructions`.
- After you edit `secrets.env` by hand, run `./onett config --reload` (or restart `onett serve`).
  An owner can also add, replace and remove secrets on the **Secrets** page; a saved value
  applies at once, including to chat bots and notifiers, without a restart.

## 13. Pause and resume

There are two switches:

```sh
./onett pause      # the whole factory: nothing new starts, and loops stop acting
./onett resume
```

For one project, run `./onett project pause NAME` (and `./onett project resume NAME`), or use
the Projects page in the web UI. That takes effect at once and survives restarts. A project with
`paused: true` in the config can only be resumed by editing the file and running
`./onett config --reload`. Pausing does not stop agents that are already running. They finish, and
nothing new starts. The `deploy_watch` and `prod_watch` loops keep running while paused, so a release
in flight is still checked and rolled back.

## Running roles on Codex

Install the Codex CLI on the machine that runs onett, put `codex` on that user's PATH, and run
`codex login` as that user. In `onett.yaml`, add a named harness under `harnesses:` and set
`agents.<role>.harness` to its name. The same setting works for any worker role and for
`chief-of-staff`, the role you chat with.

```yaml
harnesses:
  codex-chat:
    type: codex
    codex:
      app_server: true
agents:
  chief-of-staff:
    harness: codex-chat
    prompt: builtin:chief-of-staff
    model: gpt-6.2-sol
    effort: medium
  senior-engineer:
    harness: codex-chat
    prompt: builtin:senior-engineer
    model: gpt-6.2-sol
    effort: high
```

Merge these entries into the existing sections. A top-level role entry replaces the built-in
entry, so keep the prompt and any settings you still need. Use a Codex model ID and an effort
that model supports. Onett offers `minimal`, `low`, `medium`, `high` and `xhigh`. Omit either
setting to use the harness default. After defining the harness, you can make the same role
change as an owner on the web UI's **Agents** page. Click **Edit** on the role and pick the
harness, model and effort there.

Run `./onett doctor` after editing. It runs `codex --version` and prints an `ok` line with the
version when it can run the CLI. A missing CLI is a failure for a harness used by a role and a
warning otherwise. With `app_server: true`, a second line shows whether onett has verified that
version for app-server. Doctor checks the version and leaves sign-in to `codex login`.

With a verified version, app-server lets a chat reuse one Codex process across turns, accept
steering messages during a turn, and report live context usage and structured tool denials.
The process can stay alive across an onett restart so the daemon can reattach. Onett uses one
`codex exec` process per turn when the flag is off (the default) or the installed version is
unverified. Doctor warns about an unverified version and the run log records the fallback.
Onett also falls back if it cannot read the version or apply the configured `isolate` settings
to app-server.

Onett enables network access in Codex's chat sandbox so the onett CLI can reach the daemon
over loopback. That setting enables network access generally. PDF attachments are passed as
file paths in the prompt for the agent to open. Codex reports tokens, and onett can estimate the
run's cost from `harnesses.<name>.price`, in USD per million tokens.

## 14. Run toolchains under Codex's sandbox

Codex is the agent behind the `senior-engineer` and `platform-engineer` roles. Its default `workspace-write`
sandbox can write only to the task's worktree and `/tmp`, and it has no network. Build tools that
write caches under `$HOME` or download dependencies fail inside it, usually with a permission error.

**Keep caches in the worktree or `/tmp`.** For Go, point the build cache (and, if needed, the module
cache and temp directory) at `/tmp`:

```sh
export GOCACHE=/tmp/onett-go/gocache
export GOMODCACHE=/tmp/onett-go/mod     # only if the default module cache is not writable
export GOTMPDIR=/tmp/onett-go/tmp       # only if Go cannot create temp files
mkdir -p "$GOCACHE" "$GOMODCACHE" "$GOTMPDIR"
```

Other toolchains need the same treatment: `CARGO_HOME` and `CARGO_TARGET_DIR` for Rust,
`npm_config_cache` (or `npm ci --cache /tmp/npm`) for npm, `XDG_CACHE_HOME` and `PIP_CACHE_DIR` for
Python.

**Go: when modules are already cached, stop it reaching out.** With no network, a missing module
makes Go wait on the proxy, and VCS stamping runs `git`. These settings make Go use only what is on
disk:

```sh
export GOFLAGS="-mod=readonly -buildvcs=false"
export GOPROXY=off
```

`GOPROXY=off` makes a missing module fail at once instead of hanging, so warm the module cache
before the run if the task needs new dependencies.

**Local listeners are blocked too.** The default sandbox denies all network access, including
binding or connecting to localhost. A test suite that starts an `httptest` server or any other local
listener fails with errors such as `listen tcp6 [::1]:0: bind: operation not permitted`. There are
two ways out:

1. **Route those tasks to the Claude-based senior-engineer role**, `implementer-claude`, which has no such
   restriction. Define it under `agents:` with `harness: claude` (see step 4) and send the task kind
   to it under `routing:`.
2. **Give the harness full access.** Set `full_access: true` in the harness's own section:

   ```yaml
   harnesses:
     codex:
       type: codex
       codex:
         full_access: true   # default false
   ```

   Codex then runs with `--dangerously-bypass-approvals-and-sandbox`: no sandbox and no approval
   prompts. The `claude:` section has the same option for Claude Code (`--permission-mode
   bypassPermissions`). A permission mode chosen for a conversation, an agent's `permission_mode`,
   or a sandbox flag already in the harness `args` still wins; `full_access` only replaces the
   built-in default. `onett doctor` warns for each harness that has it on.

Option 2 is an owner decision with a security trade-off: the agent can then reach the network and
touch anything your user can, so a prompt-injected or mistaken run can send data out, fetch code
or damage files outside its worktree. Agents must never enable it themselves; if a task cannot be
verified without it, report it as blocked.

## Optional: use Google Antigravity (`agy`) as a harness

Onett also runs Google Antigravity's CLI, `agy`. It is not built in: you list it under `harnesses:`
and point a role at it.

1. **Install `agy` and sign in once.** Run `agy` in a terminal as the user that runs onett and
   complete the login. The login lives in the OS keyring, so there is no API key to put in the
   config or a repository, and onett never overrides `HOME` for it. If agy is not signed in, a run
   blocks with a denial asking for a login; run `agy` once and retry the task.
2. **List the harness and give a role to it:**

   ```yaml
   harnesses:
     agy:
       type: agy
       agy:
         full_access: false   # default; true runs agy with --dangerously-skip-permissions
   agents:
     senior-engineer:
       harness: agy
       prompt: builtin:senior-engineer
       model: gemini-4-neon-high   # the ids `agy models` prints; empty = agy's default
       effort: high                # low, medium, high, xhigh or max; empty = default
   ```

   An entry under `agents:` that names a built-in role replaces it whole (see step 4), so give it a
   harness and a prompt. The model ids already carry an effort level in most cases.
3. **Run `./onett doctor`.** It runs `agy --version` and prints `ok` with the version when the CLI is
   found. When it is not on `PATH` the line is a `FAIL` if a role uses the harness and a warning if
   none does. Doctor does not check the login: that shows up only when a run starts. With
   `full_access: true` it also warns that the harness runs with no sandbox and no prompts.

**Permissions.** By default agy runs with `--sandbox`: the worktree and temp directories are
writable, and there is no network. `full_access: true` swaps that for `--dangerously-skip-permissions`,
with the same trade-off as Codex's option in step 14: only the owner should turn it on.

**Known limits:**

- agy reports tokens but no dollar cost, so its billing defaults to `subscription` and its runs
  do not count against `limits.daily_budget_usd`. Give the harness a `price` (as for Codex) and
  `billing: metered` to count an estimate.
- agy gives no rate-limit signal.
- agy always loads the worktree's `AGENTS.md` and `GEMINI.md` and your own `~/.gemini` config
  (MCP servers, hooks, skills), and onett cannot turn that off. A change under review could steer
  it, so do not put agy on the `code-reviewer` role.

## 15. Back up and restore

Onett keeps its whole history (tasks, runs, approvals, users, triggers, loop state) in one file:
`onett.db` in the data directory. Take a copy of it while the daemon runs:

```sh
mkdir -p ~/onett-backups
./onett backup ~/onett-backups/onett-$(date +%F).db
```

Run it on the machine that runs the daemon. The copy holds password hashes and sign-in sessions,
so it is readable only by you, never replaces an existing file, cannot be written inside a git
repository or worktree, and cannot be taken from inside an agent run. The config file,
`secrets.env`, the API token and attachment files are not in it.

To restore, stop the daemon, delete `onett.db-wal` and `onett.db-shm` from the data directory if
they exist (side files of the old database), copy the backup over `onett.db`, and start the daemon
with the onett version that took the backup or a newer one. The README's
[Backup and restore](../README.md#backup-and-restore) section has the details.

## Try it without a paid agent

You can watch the whole flow (task, run, pull request, review, merge) before you install or pay for
an agent CLI. `examples/trial/` has a config and a small shell script that stands in for the agent.
It uses the `exec` harness type: a harness that runs any command you name as the agent (the
protocol is in [plugins.md](plugins.md)). As the senior engineer the script adds one line to
`TRIAL.md`; as the code reviewer it approves. Onett does everything else as usual: it commits,
pushes, opens the pull request and takes it through review and the merge policy.

You still need `git`, `gh` and the throwaway repository from step 3, because onett opens a real
pull request. Do steps 1 to 3 without the agent CLIs. Then, in place of step 4:

```sh
mkdir -p ~/.config/onett
cp -n examples/trial/onett.yaml ~/.config/onett/onett.yaml    # -n: never overwrite a config you have
```

Open the copy and change the two values marked `CHANGE`: the absolute path of
`examples/trial/agent.sh` in your checkout, and your repository. Then continue with step 5. The
project starts paused, as in step 4.

What differs from a real setup:

- The script ignores the task text. Whatever the task says, the change is one line in `TRIAL.md`.
- `onett doctor` reports `FAIL` for the `claude` and `codex` harnesses while those CLIs are not
  installed, because the other built-in roles (the chief of staff, the tech lead and the rest)
  still use them. The trial does not need those roles; chatting with the chief of staff does not
  work until you install an agent CLI.
- The example gives the script no credential: it sets no `env` and no `inherit_env`. The script
  sees only the allowlist onett passes to every agent (`PATH`, `HOME`, locale, proxy settings and
  the agent CLIs' own settings). `GH_TOKEN` and onett's API token are never on that list.
  `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` are, when they are set where onett runs; the script
  reads neither.

When you are done, delete the `agents:` block and the `script` harness from the config to go back
to the built-in roles.

## Troubleshooting

- **``no config at <path>: run `onett init` to create one``**: the CLI cannot find the config file.
  Run `onett init`, or pass `--config` / set `ONETT_CONFIG`.
- **`no token: set ONETT_TOKEN or run on the machine running onett serve`**: the CLI cannot read
  the token. Run the command on the machine that runs the daemon, or set `ONETT_API` and
  `ONETT_TOKEN`.
- **`undefined environment variable ${NAME}`**: the config refers to a variable that is not set.
  Add it to `secrets.env` and reload the config.
- **A task is `blocked` after three attempts with `workspace setup failed` and a
  `git ... fetch ...: exit status 128` line**: onett could not fetch the project's `repo`. Check
  that `repo` names the right repository and that your user can read it over HTTPS
  (`git ls-remote https://github.com/OWNER/NAME.git`); onett fetches with your own git
  credentials. The checkout's `origin` remote is not used: onett sets it from `repo`.
- **`agents.<role>.prompt: must not be empty`** for a built-in role: an entry under the top-level
  `agents:` replaces the built-in role whole. Add the line the message names, for example
  `prompt: builtin:senior-engineer` (see "Changing a built-in role" in step 4).
- **A task is `blocked` with a denial**: read the run log with `./onett run logs RUN_ID`. The agent's
  tool call was refused. Fix the cause (for example, a missing permission or a path outside the
  checkout) and retry with a note.

To get alerts and approve merges from your phone, set up a Telegram or Discord bot: see [`channels.md`](channels.md).

## Next: run onett on itself

`examples/dogfood/` shows a full loop: issues labelled `onett` become tasks, agents open PRs against a `dogfood` branch, and low-risk PRs merge on their own. Each merge is released to a staging copy on port 7798 and verified, and a failed release rolls back and opens an incident. See [`examples/dogfood/README.md`](../examples/dogfood/README.md) for the steps.
