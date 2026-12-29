#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir "$TMP/bin" "$TMP/module" "$TMP/game" "$TMP/operational" "$TMP/full"
export REAL_STAT=$(command -v stat) REAL_TAR=$(command -v tar) REAL_SHA=$(command -v sha256sum) REAL_RM=$(command -v rm)
cat >"$TMP/bin/id" <<'EOF'
#!/bin/sh
echo "${ROOT_UID:-0}"
EOF
cat >"$TMP/bin/chown" <<'EOF'
#!/bin/sh
exit 0
EOF
cat >"$TMP/bin/stat" <<'EOF'
#!/bin/sh
if [ "$1" = -c ] && [ "$2" = %u:%a ];then
 if [ -d "$3" ];then echo 0:700;else echo 0:600;fi
else exec "$REAL_STAT" "$@";fi
EOF
cat >"$TMP/bin/df" <<'EOF'
#!/bin/sh
echo 'Filesystem 1024-blocks Used Available Capacity Mounted'
echo "disk 200000000 1 ${FREE_KIB:-100000000} 1% /data"
EOF
cat >"$TMP/bin/tar" <<'EOF'
#!/bin/sh
if [ "${FAULT:-}" = tar ] && [ "$1" = -cf ];then exit 3;fi
exec "$REAL_TAR" "$@"
EOF
cat >"$TMP/bin/sha256sum" <<'EOF'
#!/bin/sh
if [ "${FAULT:-}" = verify ] && [ "$1" = -c ];then exit 3;fi
exec "$REAL_SHA" "$@"
EOF
cat >"$TMP/bin/rm" <<'EOF'
#!/bin/sh
if [ "${FAULT:-}" = old-delete ] && [ "${2:-}" = "${OLD_PATH:-undefined}" ];then exit 3;fi
exec "$REAL_RM" "$@"
EOF
chmod +x "$TMP/bin/"*
export PATH="$TMP/bin:$PATH" ROOT_UID=0 FAULT='' FREE_KIB=100000000
# Replace only the fixed Android backup root in this isolated host fixture.
sed "s@/data/adb/pikmin-popup-snapshots@$TMP/operational@g" "$ROOT/popup-recovery.sh" >"$TMP/helper.sh"
. "$TMP/helper.sh"
export MODDIR="$TMP/module" APP_FILES="$TMP/game" OFFSET_FILE="$TMP/module/upload.offset" TSV="$TMP/game/mushrooms.tsv"
printf 'test-config\n' >"$MODDIR/config"
printf 'test-token\n' >"$MODDIR/token"
printf 'original-data\n' >"$TSV"
stat -c %s "$TSV" >"$OFFSET_FILE"
printf 'pending-preserved\n' >"$MODDIR/upload.pending"
printf 'ack-preserved\n' >"$APP_FILES/scan.ack"
printf 'full-account-backup-must-survive\n' >"$TMP/full/snapshot.tar"
FULL=$(sha256sum "$TMP/full/snapshot.tar")
old() {
 mkdir -p "$1"
 echo archive >"$1/snapshot.tar";echo complete >"$1/complete";echo hash >"$1/archive.sha256"
}
old "$TMP/operational/1-daily-recap-1"
ROOT_UID=1000;export ROOT_UID
if popup_daily_backup >/dev/null 2>&1;then exit 1;fi
[ -f "$TMP/operational/1-daily-recap-1/snapshot.tar" ]
ROOT_UID=0;FREE_KIB=1;export ROOT_UID FREE_KIB
if popup_daily_backup >/dev/null 2>&1;then exit 1;fi
[ -f "$TMP/operational/1-daily-recap-1/snapshot.tar" ]
FREE_KIB=100000000;export FREE_KIB
for FAULT in tar verify;do
 export FAULT
 if popup_daily_backup >/dev/null 2>&1;then exit 1;fi
 [ "$(find "$TMP/operational" -name snapshot.tar |wc -l)" -eq 1 ]
done
FAULT='';export FAULT
B=$(popup_daily_backup)
[ -f "$B/complete" ] && [ -s "$B/archive.sha256" ]
[ ! -e "$B/payload" ] && [ ! -e "$B/verified" ]
[ ! -e "$TMP/operational/1-daily-recap-1" ]
[ "$(tar -xOf "$B/snapshot.tar" payload/module/config)" = test-config ]
[ "$(tar -xOf "$B/snapshot.tar" payload/module/token)" = test-token ]
[ "$(tar -xOf "$B/snapshot.tar" payload/module/upload.pending)" = pending-preserved ]
[ "$(tar -xOf "$B/snapshot.tar" payload/game/scan.ack)" = ack-preserved ]
[ "$(tar -xOf "$B/snapshot.tar" payload/game/mushrooms.tsv)" = original-data ]
[ "$(sha256sum "$TMP/full/snapshot.tar")" = "$FULL" ]
old "$TMP/operational/unexpected-daily-recap-name"
B2=$(popup_daily_backup)
[ "$B" != "$B2" ] && [ ! -e "$B" ]
[ -f "$TMP/operational/unexpected-daily-recap-name/complete" ]
# Once replacement is sealed, failure deleting an old archive cannot remove it.
OLD_PATH=$B2;FAULT=old-delete;export OLD_PATH FAULT
if popup_daily_backup >/dev/null 2>&1;then exit 1;fi
[ "$(find "$TMP/operational" -name complete|wc -l)" -ge 3 ]
FAULT='';export FAULT
B3=$(popup_daily_backup)
[ -f "$B3/complete" ]
[ "$(find "$TMP/operational" -name complete|wc -l)" -eq 2 ]
[ "$(sha256sum "$TMP/full/snapshot.tar")" = "$FULL" ]
echo 'PASS root/free-space guards; copy/verification failure rollback; one operational archive; payload/ACK preservation; full recovery untouched; unexpected entries preserved; sealed replacement survives cleanup failure.'
