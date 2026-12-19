#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODDIR="$(mktemp -d)"
trap 'rm -rf "$MODDIR"' EXIT
source "$ROOT/power-guard.sh"
eval "$(sed -n '/^pending_upload_bytes() {/,/^}/p' "$ROOT/agent.sh")"
eval "$(sed -n '/^scan_control() {/,/^}/p' "$ROOT/agent.sh")"
power_guard_init
POWER_GUARD_ENABLED=1 PG_STATE=cooling PG_VALID=1 PG_REASON=thermal-severe PG_HOLD_AT=100 PG_NOW=400
JOB_ID=4 TASK_TARGET_ID=9 TASK_LEASE=fixture
SCAN_JOB_ID=4 SCAN_TARGET_ID=9 SCAN_LEASE=fixture
SCAN_PENDING="$MODDIR/scan.pending" PAUSE_FILE="$MODDIR/pause.until"
OFFSET_FILE="$MODDIR/upload.offset" TSV="$MODDIR/tsv" OFFSET=4 PG_CLAIM_BASE=4
printf '123\n' >"$TSV"
echo 4 >"$OFFSET_FILE"
echo thermal-severe >"$PG_HOLD_FILE"
echo '1750000000 thermal-severe' >"$PG_EVENT_ACTIVE"
PKG=test.game
pidof() { return 1; }
keep() { test -z "$(power_guard_handoff)"; }
test "$(power_guard_handoff)" = pause-1750000000
PG_NOW=399 keep
PG_REASON=requested keep
PG_VALID=0 keep
PG_CLAIM_BASE=3 keep
TASK_TARGET_ID=8 keep
TASK_LEASE=other keep
SCAN_JOB_ID=7 keep
( pidof() { echo 123; }; keep )
( pidof() { return 127; }; keep )
for file in "$SCAN_PENDING" "$PAUSE_FILE" "$MODDIR/power.cool-request" "$MODDIR/disable" "$MODDIR/remove" \
  "$MODDIR/upload.pending" "$MODDIR/upload.preparing" "$OFFSET_FILE.new" "$MODDIR/upload.source.new" \
  "$MODDIR/upload.stream.new" "$MODDIR/upload.chunk.complete"; do
  : >"$file"
  keep
  rm "$file"
  # MSYS without symlink privileges cannot create a dangling link.
  if ln -s "$MODDIR/missing" "$file" 2>/dev/null; then
    keep
    rm "$file"
  fi
done
mkdir "$MODDIR/upload.pending"
keep
rmdir "$MODDIR/upload.pending"
echo '1750000000 requested' >"$PG_EVENT_ACTIVE"
keep
echo '1750000000 thermal-severe' >"$PG_EVENT_ACTIVE"
echo 0 >"$OFFSET_FILE"
keep
echo 4 >"$OFFSET_FILE"
printf 'abc\n' >>"$TSV"
keep
# Upload caught up after claiming the point. Do not volunteer it.
echo 8 >"$OFFSET_FILE"
OFFSET=8 keep
printf '123\n' >"$TSV"
echo 4 >"$OFFSET_FILE"

# Simulate both DNS variants, using the actual control header builder.
curl_fixture() {
  cat >/dev/null
  for arg in "$@"; do
    case "$arg" in 'X-Agent-Cooling-Handoff: '*) printf '%s\n' "$arg" >"$MODDIR/header";; esac
  done
  echo "$ANSWER"
}
CURL_BIN=curl_fixture TOKEN=fixture AGENT_ID=fixture SERVER_URL=https://fixture.invalid
AGENT_VERSION=fixture GAME_VERSION=fixture MODULE_VERSION=fixture
for CURL_DNS_SERVERS in '' 1.1.1.1; do
  ANSWER=run
  PG_NOW=$((PG_NOW+30))
  power_guard_heartbeat
  grep -Fxq 'X-Agent-Cooling-Handoff: pause-1750000000' "$MODDIR/header"
  test "$SCAN_TARGET_ID" = 9
  scan_control >/dev/null
  grep -Fxq 'X-Agent-Cooling-Handoff: ' "$MODDIR/header"
done
ANSWER=stop PG_NOW=$((PG_NOW+30))
power_guard_heartbeat
test -z "$SCAN_TARGET_ID" && test -z "$SCAN_LEASE"
test "$PG_STATE" = cooling && test -s "$PG_HOLD_FILE"
echo 'cooling handoff checks passed'
