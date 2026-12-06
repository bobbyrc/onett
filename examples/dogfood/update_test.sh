#!/usr/bin/env bash
# Exercise update.sh with a disposable installation and no real git, launchctl or HTTP calls.
set -euo pipefail

update=$(cd "$(dirname "$0")" && pwd)/update.sh
scratch=$(mktemp -d "${TMPDIR:-/tmp}/onett-update-test.XXXXXXXX")
trap 'rm -rf "$scratch"' EXIT
export HOME=$scratch/home DOGFOOD=$scratch/dogfood TMPDIR=$scratch
export ONETT_CONFIG=$DOGFOOD/onett.yaml ONETT_DATA_DIR=$DOGFOOD/data
unset ONETT_OUTBOX ONETT_UPDATE_DRY_RUN ONETT_UPDATE_REF
mkdir -p "$HOME/Library/LaunchAgents" "$DOGFOOD" "$scratch/stubs"
export PATH="$scratch/stubs:$PATH"

cat >"$scratch/stubs/git" <<'STUB'
#!/usr/bin/env bash
case "$3" in
  rev-parse) echo candidate ;;
  worktree)
    if [ "$4" = add ]; then
      mkdir -p "$7/scripts"
      cp "$DOGFOOD/build" "$7/scripts/build.sh"
    fi
    ;;
esac
STUB
cat >"$DOGFOOD/build" <<'STUB'
#!/usr/bin/env bash
sed 's/^version=previous$/version=candidate/' "$DOGFOOD/previous" >"$OUT"
chmod +x "$OUT"
if [ "${BLOCK_DIAGNOSTICS:-}" = yes ]; then
  diagnostics=$(dirname "$OUT")/restart-diagnostics
  mkdir -p "$diagnostics"/{candidate,rollback}-{launch,probe}
fi
STUB
cat >"$DOGFOOD/previous" <<'STUB'
#!/usr/bin/env bash
version=previous
case "$*" in
  version) echo "onett $version" ;;
  doctor) exit 0 ;;
  "service status")
    printf 'running\nlog: %s/serve.log\n' "$DOGFOOD"
    ;;
  "service install")
    if [ "$version" = "$FAIL_LAUNCH" ]; then
      printf '%-4096s\n' EXCESS
      echo "launchctl kickstart: signal: killed" >&2
      exit 1
    fi
    echo "$version" >"$DOGFOOD/running"
    ;;
  *) exit 1 ;;
esac
STUB
cat >"$scratch/stubs/curl" <<'STUB'
#!/usr/bin/env bash
version=$(cat "$DOGFOOD/running")
if [ "$version" = "$FAIL_PROBE" ]; then
  [[ "$1" = *S* ]] && echo 'curl: (7) connection refused' >&2
  exit 7
fi
printf '{"version":"%s"}\n' "$version"
STUB
printf '#!/bin/sh\nexit 0\n' >"$scratch/stubs/sleep"
chmod +x "$scratch/stubs/"* "$DOGFOOD/build" "$DOGFOOD/previous"
printf 'server:\n  addr: 127.0.0.1:1\n' >"$ONETT_CONFIG"
printf '<string>%s</string>\n' "$DOGFOOD/onett" "$ONETT_CONFIG" \
  >"$HOME/Library/LaunchAgents/io.onett.serve.plist"

failed_update() {
  cp "$DOGFOOD/previous" "$DOGFOOD/onett"
  echo previous >"$DOGFOOD/running"
  local status=0
  FAIL_LAUNCH=$1 FAIL_PROBE=$2 bash "$update" >"$scratch/update.log" 2>&1 || status=$?
  [ "$status" -eq 1 ]
  cmp "$DOGFOOD/previous" "$DOGFOOD/onett"
  grep -qx 'status=rolled_back' "$ONETT_DATA_DIR/self-update.result"
  if grep -q EXCESS "$scratch/update.log"; then
    echo 'unbounded launcher output reached the update log' >&2
    exit 1
  fi
}

expect_log() {
  if ! grep -qF "$1" "$scratch/update.log"; then
    cat "$scratch/update.log" >&2
    echo "missing log entry: $1" >&2
    exit 1
  fi
}

failed_update previous candidate
expect_log 'candidate (candidate) health check failed'
expect_log 'curl: (7) connection refused'
expect_log 'rollback (previous) launch failed'
expect_log 'launchctl kickstart: signal: killed'
grep -qx 'reason=daemon health check failed' "$ONETT_DATA_DIR/self-update.result"

failed_update candidate none
expect_log 'candidate (candidate) launch failed'
expect_log 'launchctl kickstart: signal: killed'
expect_log 'rollback (previous) is healthy'
grep -qx 'reason=daemon launch failed' "$ONETT_DATA_DIR/self-update.result"
[ "$(cat "$DOGFOOD/running")" = previous ]

FAIL_LAUNCH=none FAIL_PROBE=none bash "$update" >"$scratch/update.log" 2>&1
expect_log 'candidate (candidate) is healthy'
grep -qx 'status=ok' "$ONETT_DATA_DIR/self-update.result"
[ "$(cat "$DOGFOOD/running")" = candidate ]

# A diagnostic path that cannot be opened must affect neither launch nor health.
BLOCK_DIAGNOSTICS=yes failed_update none candidate
expect_log 'candidate (candidate) health check failed'
expect_log 'probe exited 7'
expect_log 'restart diagnostic output unavailable'
expect_log 'rollback (previous) is healthy'
grep -qx 'reason=daemon health check failed' "$ONETT_DATA_DIR/self-update.result"
[ "$(cat "$DOGFOOD/running")" = previous ]
