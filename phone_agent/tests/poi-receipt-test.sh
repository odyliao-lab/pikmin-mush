#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
for fn in prepare_poi_target poi_receipt_query; do
  eval "$(sed -n "/^$fn() {/,/^}/p" "$ROOT/agent.sh")"
done
APP_FILES=$TMP SCAN_READY=$TMP/scan.ready SCAN_PENDING=$TMP/pending
DIAG_SOURCE=object REFRESH_OK=1 DIAG_RESTARTS=0 OFFSET=100 AFTER_SIZE=100
RECOVERY_BEFORE='42 1000' RECOVERY_NATIVE_BEFORE=$'42\t159.5'
TASK_TARGET_ID=32 REFRESH_TOKEN=179777800000000032 TASK_POI_HEX=41622d37
TASK_STARTED_AT=1797777999 NEW_ROWS=0 NEW_BYTES=0
stat() {
  if [ "$2" = '%u' ]; then printf '10001\n'; else command stat "$@"; fi
}
chown() { test "$1" = 10001; }
date() { printf '1797778010\n'; }
game_process_identity() { printf '%s\n' "$PROCESS"; }
pending_upload_bytes() { printf '%s\n' "$PENDING"; }
PROCESS=$RECOVERY_BEFORE PENDING=0
reject() {
  local out
  if out="$(poi_receipt_query)" || [ -n "$out" ]; then
    echo "unexpected witness at line $1" >&2
    exit 1
  fi
}
witness() {
  printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" "$5" >"$TMP/poi.ready"
}
proof() { witness "$REFRESH_TOKEN" "$TASK_POI_HEX" "$1" 1797778003 42; }
: >"$TMP/poi.ready"
prepare_poi_target
test ! -e "$TMP/poi.ready"
test "$(cat "$TMP/poi.target")" = "$REFRESH_TOKEN"$'\t'"$TASK_POI_HEX"
if TASK_POI_HEX=42f prepare_poi_target || TASK_POI_HEX=4G prepare_poi_target ||
   TASK_TARGET_ID=100000000 prepare_poi_target; then exit 1; fi
printf '%s\n' "$RECOVERY_NATIVE_BEFORE" >"$TMP/native.ready"
printf '%s\tobject\t1\t2\t1797778002\n' "$REFRESH_TOKEN" >"$SCAN_READY"
reject "$LINENO"
for level in 1 2; do
  proof "$level"
  test "$(poi_receipt_query)" = "&poi_receipt=1&poi_id_hex=$TASK_POI_HEX&poi_level=$level&poi_at=1797778003&poi_token=$REFRESH_TOKEN"
done
for level in 3 4; do
  proof "$level"
  reject "$LINENO"
  test -n "$(NEW_ROWS=1 NEW_BYTES=60 poi_receipt_query)"
done
proof 0
test "$(poi_receipt_query)" = '&poi_receipt=1&poi_level=0'
for level in 5 '1&x=1'; do
  proof "$level"
  reject "$LINENO"
done
proof 2
DIAG_SOURCE=query reject "$LINENO"
DIAG_SOURCE=timeout reject "$LINENO"
DIAG_RESTARTS=1 reject "$LINENO"
REFRESH_OK=0 reject "$LINENO"
PROCESS='42 1001' reject "$LINENO"
PENDING=1 reject "$LINENO"
TASK_TARGET_ID=33 reject "$LINENO"
TASK_TARGET_ID=100000032 reject "$LINENO"
OFFSET=50 reject "$LINENO"
touch "$SCAN_PENDING"
reject "$LINENO"
rm "$SCAN_PENDING"
witness 179777800000000033 "$TASK_POI_HEX" 2 1797778003 42
reject "$LINENO"
witness "$REFRESH_TOKEN" 41622d38 2 1797778003 42
reject "$LINENO"
witness "$REFRESH_TOKEN" "$TASK_POI_HEX" 2 1797778003 43
reject "$LINENO"
for t in 1797777999 1797778001 1797778011; do
  witness "$REFRESH_TOKEN" "$TASK_POI_HEX" 2 "$t" 42
  reject "$LINENO"
done
proof 2
printf '\n' >>"$TMP/poi.ready"
reject "$LINENO"
proof 2
printf '42\t159.1\n' >"$TMP/native.ready"
reject "$LINENO"
echo 'POI receipt: exact, missing, query, stale, restart, malformed, offset and PID cases passed'

# Exercise the actual task argument, durable pending record, ACK and retry.
for fn in number_or_zero scan_snapshot execute_scan_task retry_scan_ack; do
  eval "$(sed -n "/^$fn() {/,/^}/p" "$ROOT/agent.sh")"
done
MODDIR=$TMP TSV=$TMP/data TELEPORT=$TMP/teleport QUERY_READY=$TMP/query
MAP_REFRESH_EXPERIMENT=1 MAP_REFRESH_TIMEOUT_SECONDS=18 QUERY_ONLY_RESTART_STREAK=12
QUERY_ONLY_STREAK=0 VISUAL_RECOVERY_ENABLED=0 OFFSET=0 FAIL_ACK=0
: >"$TSV"
printf '%s\n' "$RECOVERY_NATIVE_BEFORE" >"$TMP/native.ready"
refresh_local_pause() { return 1; }
scan_can_run() { return 0; }
set_system_gps() { return 0; }
ensure_game_running() { return 0; }
empty_recovery_query() { return 1; }
write_game_teleport() { printf '%s\n' "$1" >"$TELEPORT"; }
game_keyevent() { return 0; }
sleep() { return 0; }
interruptible_wait() { return 0; }
wait_for_map_refresh() {
  REFRESH_SOURCE=object
  printf '%s\tobject\t1\t2\t1797778010\n' "$REFRESH_TOKEN" >"$SCAN_READY"
  witness "$REFRESH_TOKEN" "$TASK_POI_HEX" "$LEVEL" 1797778010 42
  if [ "$LEVEL" -ge 3 ]; then
    printf '1797778010\tAb-7\t1\t2\tc\t0\t%s\t1\t0\t0\t0\t0\t0\n' "$LEVEL" >>"$TSV"
  fi
}
upload_new() { OFFSET=$(wc -c <"$TSV" | tr -d ' '); }
send_scan_ack() { printf '%s\n' "$7" >"$TMP/ack"; test "$FAIL_ACK" = 0; }
run_task() { execute_scan_task 42 "$1" 0 20 1 2 0 5 0 1 fixture country city 41622d37; }
LEVEL=2
run_task 32
grep -q '&poi_receipt=1&poi_id_hex=41622d37&poi_level=2&poi_at=1797778010&poi_token=179777801000000032$' "$TMP/ack"
test ! -s "$TSV"
LEVEL=3
run_task 33
grep -q '&poi_level=3&poi_at=1797778010&poi_token=179777801000000033$' "$TMP/ack"
test -s "$TSV"
LEVEL=1 FAIL_ACK=1
run_task 34
grep -q '&poi_level=1&poi_at=1797778010&poi_token=179777801000000034$' "$TMP/ack"
test -s "$SCAN_PENDING"
if grep -q poi_receipt "$SCAN_PENDING"; then exit 1; fi
FAIL_ACK=0
retry_scan_ack
if grep -q poi_receipt "$TMP/ack"; then exit 1; fi
test ! -e "$SCAN_PENDING"
echo 'POI receipt: live ACK field, positive TSV, no frozen witness on retry passed'

LEVEL=0 FAIL_ACK=1 PENDING=0
run_task 35
grep -q '&poi_receipt=1&poi_level=0$' "$TMP/ack"
grep -q '&poi_receipt=1&poi_level=0' "$SCAN_PENDING"
if grep -q 'poi_id_hex' "$SCAN_PENDING"; then exit 1; fi
FAIL_ACK=0
retry_scan_ack
grep -q '&poi_receipt=1&poi_level=0$' "$TMP/ack"
echo 'POI receipt: conflict veto survives pending retry with no proof or POI ID'
