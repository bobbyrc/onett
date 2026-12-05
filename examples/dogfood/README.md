# Dogfood: onett on its own repo

onett runs against its own repository (`bobbyrc/onett`). Agent PRs target the `dogfood`
branch, never `main`. Each merged change is released to a local staging copy of onett, which
runs on port 7798 while the daemon serves its UI on port 7797.

## Prerequisites

- `go` and `gofmt` on PATH (mise works: `mise exec -- go`, or put its bin directory on PATH)
- `node` and `npm` (the `web deps` setup step runs `npm ci`)
- `gh`, authenticated (`gh auth status`)
- the `claude` CLI, logged in
- `python3` for the observer (`/usr/bin/python3` is used)

## Setup

```
export DOGFOOD=~/.local/share/onett-dogfood
mkdir -p "$DOGFOOD"
git clone https://github.com/bobbyrc/onett "$DOGFOOD/clone" && git -C "$DOGFOOD/clone" checkout dogfood
onett serve --config examples/dogfood/onett.yaml
```

`DOGFOOD` must be exported in the shell that runs `onett serve`. The deploy, logs and observer
commands inherit it from there.

To keep the instance running across logins and crashes on macOS, use the launchd service instead
of a terminal. Install it from a shell where `DOGFOOD` is exported and `go` is on PATH:

```
"$DOGFOOD/onett" service install --config "$DOGFOOD/clone/examples/dogfood/onett.yaml"
```

Install it with the binary at `$DOGFOOD/onett` and the config `update.sh` uses, so that updates
restart the right daemon. The config is `ONETT_CONFIG`, else `$DOGFOOD/onett.yaml` when it
exists, else the example. The service records `DOGFOOD` and `PATH` from that shell. Installing
again only restarts it; to change a recorded value, `service uninstall` and install again. Its log
is `~/Library/Logs/onett/onett.log`.

## Watching

- Web UI: http://127.0.0.1:7797
- Staging copy: http://127.0.0.1:7798/api/v1/health
  A browser sends a host's cookies to every port on that host. To open the staging copy's UI, use
  the other host name (`http://localhost:7798`), so your sign-in on `127.0.0.1:7797` is not sent to it.
- Staging log: `$DOGFOOD/staging/log/staging.log`

## How work arrives

- Issues labelled `onett` in `bobbyrc/onett` become tasks.
- Or create one by hand:
  `onett task create --project onett --kind feature --title "..." --body "..."`.

## What needs a human

- Approvals for medium and high risk changes. Approve or reject them in the UI.
- Any change under `examples/dogfood/**` is high risk. That covers the release scripts, so a
  human approves every change to the deploy pipeline.

## Keeping the base branch current

Agent PRs target `dogfood`. Each time it moves, open PRs that touch the same files can start to
conflict, and a conflict sends the task back to the queue and uses up one of its attempts.
`sync-base.sh` moves `dogfood` to `origin/main` only when it fast-forwards and every open PR against
`dogfood` still merges cleanly into the new tip. Otherwise it changes nothing, lists the PRs in the
way and exits 2; run it again once they have merged.

```
examples/dogfood/sync-base.sh          # ONETT_SYNC_DRY_RUN=1 to only report
```

## Updating

`update.sh` moves the instance to the latest `main` in one step:

```
mise exec -- examples/dogfood/update.sh
```

It does these steps in order:

1. Builds `main` in a temporary worktree.
2. Pauses the factory and waits until no run is active and no release is in flight.
3. Swaps `$DOGFOOD/onett`, keeping the old binary as `onett.prev`.
4. Restarts the daemon and checks that it answers with the new version.
5. Resumes the factory, unless it was already paused before the update.

If the new version doesn't come up healthy, the script restarts the previous binary. It does nothing if
the instance already runs `main`. A launcher at `$DOGFOOD/run-daemon.sh`, if present, is used to
start the daemon. Run the script from your own shell, never from an agent that onett runs.

To test the script without touching the running instance, set `ONETT_UPDATE_DRY_RUN=1`. It builds the
commit and says what it would do, then stops before swapping the binary or
restarting the daemon. This is the only mode that runs inside an onett agent run.

## Self-update

The factory can keep itself up to date. When the newest release of the `self_project` has been
healthy on staging for `min_healthy`, the `self_update` loop starts `update.sh` with
`ONETT_UPDATE_REF` set to that commit, so the daemon runs exactly what staging verified rather
than whatever `main` is. It does not wait for the factory to go quiet and does not pause it: agent runs carry on across
the restart through their detached `onett run-shim` process, and resume the agent's session if the
shim is gone. The one exception is a release in flight (a deploy command is a child of the daemon),
so the loop waits until no project has one. The script builds the commit, swaps the binary,
restarts the daemon, and rolls back if the new one does not come up healthy. You get a notification when it starts, when it fails (with the end
of `$DOGFOOD/data/self-update.log`) and when the new daemon is up. It is on by default for the
`self_project` once a command is known, and never applies to other projects. If `command` is empty,
onett infers it, but only for this exact layout: the binary is `$DOGFOOD/onett`, the config is
`$DOGFOOD/onett.yaml`, `server.data_dir` is `$DOGFOOD/data`, `mise` is on `PATH`, and the
`self_project` clone contains `examples/dogfood/update.sh`. Then it runs
`DOGFOOD=$DOGFOOD mise exec -- <clone>/examples/dogfood/update.sh`. For any other layout nothing is
guessed: self-update stays off and `onett doctor` says "self-update is off: no command". Set the
command yourself, or turn it off with `enabled: false`, in `$DOGFOOD/onett.yaml`:

```yaml
loops:
  self_update:
    enabled: true      # unset = on when a command is known; false turns it off
    every: 5m          # how often to check (default 5m)
    min_healthy: 10m   # how long the release must have been healthy (default 10m)
    command: "DOGFOOD=$HOME/.local/share/onett-dogfood mise exec -- /path/to/clone/examples/dogfood/update.sh"
```

The loop does nothing while the factory is paused, while a release (of any project) is being
deployed or verified, for a `dev` build or one built with uncommitted changes (a version ending in
`-dirty`), when the daemon already runs that commit or a newer one, or while an earlier
updater is alive (its PID is in `data/self-update.lock`). A commit whose update fails three times is
skipped until the daemon restarts, and one that was rolled back is not tried again.

Self-update only moves forward. A release is a target only when its commit is a strict descendant
of the commit the daemon was built from, which git answers in the `self_project` clone. So after
you update by hand (`update.sh` from your own shell) to a commit that is newer than every staging
release, the loop leaves the daemon there. It updates again when a later release that contains
your commit has been healthy for `min_healthy`. A release starts only when a factory task merges,
so a change you merge by hand reaches the daemon with the next factory release or your next manual
update. When the loop cannot tell which is newer (a `dev` or `-dirty` build, or a build whose
commit is not in the clone), it does not update and writes one `not updating: <reason>` line to
`$DOGFOOD/data/self-update.log` and to the daemon log. The line is written when the reason changes,
not on every pass, and the reason is not shown in the UI yet.

### Keep macOS privacy grants across updates

If the daemon needs Full Disk Access (for example a toolchain on an external drive), sign every
build with a stable certificate. Otherwise each update replaces the binary with one macOS sees as
a new app, and the grant is lost. Create a self-signed code-signing certificate in Keychain Access
(Certificate Assistant > Create a Certificate, Certificate Type: Code Signing), pass its name to
the build through the `command`, and grant Full Disk Access to the signed binary once more after
the first signed build:

```yaml
    command: "DOGFOOD=$HOME/.local/share/onett-dogfood ONETT_CODESIGN_IDENTITY=onett-codesign mise exec -- /path/to/clone/examples/dogfood/update.sh"
```

As a safety net, `update.sh` notes whether the running daemon can read its tool directories. If the
new daemon's first check fails where the old one passed, the script restores the previous binary,
and the notification says the new build lost macOS privacy access. That commit is not tried again.

## Stopping

- Stop new work: `onett pause`.
- Stop the daemon: interrupt `onett serve`, or `onett service uninstall` for the service.
- Stop the staging copy: its pid is in `$DOGFOOD/staging/pid`. Check that the process is still
  onett (`ps -p <pid> -o command=`) before you kill it.
