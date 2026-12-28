#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
MODDIR=$TMP PAUSE_FILE=$TMP/pause SCAN_PENDING=$TMP/pending
. "$ROOT/scoped/cancer-cooling.sh"
PG_STATE=running PG_THERMAL=1 PG_NOW=100 BYTES=0
pending_upload_bytes(){ echo "$BYTES"; }
cc_log(){ :; }
# Lower thermal levels claim immediately. Level 2 requires a fresh 30s wait.
cc_before_claim
PG_THERMAL=2
if cc_before_claim; then exit 11; fi
PG_NOW=129; if cc_before_claim; then exit 12; fi
PG_NOW=130; cc_before_claim
[ ! -e "$TMP/power.cool-request" ]
PG_NOW=131; if cc_before_claim; then exit 13; fi
# Cooling never permits claim. Pending uploads/ACK and manual pause win.
PG_STATE=cooling; PG_NOW=170
if cc_before_claim; then exit 14; fi
PG_STATE=running
: > "$SCAN_PENDING"; if cc_before_claim; then exit 15; fi
rm "$SCAN_PENDING"; BYTES=8; if cc_before_claim; then exit 16; fi
BYTES=0; echo manual > "$PAUSE_FILE"; if cc_before_claim; then exit 17; fi
rm "$PAUSE_FILE"
# Severe and missing/unknown sensor states fail closed even after timer expiry.
for PG_THERMAL in 3 4 5 6 unknown ''; do
 if cc_before_claim; then exit 18; fi
done
# Recovery to level 1 clears the wait. Clock rollback restarts it.
PG_THERMAL=1; cc_before_claim
PG_THERMAL=2; PG_NOW=180; if cc_before_claim; then exit 19; fi
PG_NOW=10; if cc_before_claim; then exit 20; fi
PG_NOW=39; if cc_before_claim; then exit 21; fi
PG_NOW=40; cc_before_claim
# Broken pending symlink is pending as well.
if ln -s "$TMP/missing" "$SCAN_PENDING" 2>/dev/null; then
 PG_NOW=80; if cc_before_claim; then exit 22; fi
else
 [ "${REQUIRE_SYMLINK_TEST:-0}" != 1 ] || exit 23
 echo "SKIP symlink creation unsupported on this host"
fi
[ ! -e "$TMP/power.cool-request" ]
echo 'PASS level2 pacing, repeated waits, cooling/manual/pending precedence, severe/unknown rejection, reset and monotonic rollback'
