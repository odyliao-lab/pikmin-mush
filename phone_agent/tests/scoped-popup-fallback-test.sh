#!/usr/bin/env bash
set -euo pipefail
TEST_TMP=$(mktemp -d)
TEST_BIN="$TEST_TMP/space name"
mkdir "$TEST_BIN"
cleanup() {
  rm -f -- "$TEST_BIN/popup-probe" "$TEST_BIN/popup-probe.1581-base" "$TEST_BIN/popup-probe-1581-notice" "$TEST_BIN/fixture" "$TEST_TMP/called"
  rmdir -- "$TEST_BIN" "$TEST_TMP"
}
trap cleanup EXIT
cp "$(dirname "$0")/../tools/scoped-popup-fallback.sh" "$TEST_BIN/popup-probe"
cat >"$TEST_BIN/popup-probe.1581-base" <<'SH'
#!/bin/sh
printf '%s\n' "${BASE_RESULT:-unknown}"
exit "${BASE_EXIT:-0}"
SH
cat >"$TEST_BIN/popup-probe-1581-notice" <<'SH'
#!/bin/sh
printf called >"$CALLED"
printf 'announcement 105 1815\n'
SH
chmod 700 "$TEST_BIN"/*
touch "$TEST_BIN/fixture"
export CALLED="$TEST_TMP/called"
# Use sh explicitly so the Android shebang is not a host dependency.
for result in 'dashboard 540 1815' 'network 540 1150' 'restricted 540 1287'; do
  actual=$(BASE_RESULT="$result" sh "$TEST_BIN/popup-probe" "$TEST_BIN/fixture")
  test "$actual" = "$result"
  test ! -e "$CALLED"
done
test "$(sh "$TEST_BIN/popup-probe" "$TEST_BIN/fixture")" = 'announcement 105 1815'
test -e "$CALLED"
rm -- "$CALLED"
test "$(BASE_EXIT=1 sh "$TEST_BIN/popup-probe" "$TEST_BIN/fixture")" = unknown
test "$(sh "$TEST_BIN/popup-probe" "$TEST_BIN/missing")" = unknown
test "$(sh "$TEST_BIN/popup-probe" "$TEST_BIN/fixture" extra)" = unknown
test ! -e "$CALLED"
echo 'scoped popup fallback: original results, errors, file bounds and quoting passed'
