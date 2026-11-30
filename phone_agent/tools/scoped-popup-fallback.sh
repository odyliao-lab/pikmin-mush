#!/system/bin/sh
# Opt-in wrapper installed only with an identity-verified preserved base probe.
# The original classifier remains authoritative for all recognized screens.
HERE=${0%/*}
BASE="$HERE/popup-probe.1581-base"
NOTICE="$HERE/popup-probe-1581-notice"
[ -x "$BASE" ] || { printf 'unknown\n'; exit 0; }
RESULT="$("$BASE" "$@")" || { printf 'unknown\n'; exit 0; }
if [ "$RESULT" = unknown ] && [ "$#" = 1 ] && [ -f "$1" ] && [ -x "$NOTICE" ]; then
  exec "$NOTICE" "$1"
fi
printf '%s\n' "$RESULT"
