#!/system/bin/sh
# Loaded only when explicitly enabled on a calibrated physical-screen agent.
popup_foreground() {
  # The focused window, not an activity retained behind a permission dialog,
  # keyguard or notification shade, must belong to the exact game package.
  timeout -k 1 5 dumpsys window 2>/dev/null |
    grep 'mCurrentFocus=' | grep -Fq " $PKG/"
}

popup_state() {
  [ "${LOCAL_DISPLAY:-0}" = 0 ] && popup_foreground || { echo unknown; return; }
  rm -f "$MODDIR/popup.raw"
  (umask 077; timeout -k 1 8 screencap "$MODDIR/popup.raw") >/dev/null 2>&1 || {
    rm -f "$MODDIR/popup.raw"; echo unknown; return;
  }
  "$MODDIR/bin/popup-probe" "$MODDIR/popup.raw"
  rm -f "$MODDIR/popup.raw"
}

popup_actionable() {
  case "$1" in driving|restricted|danger|speed|dashboard|recap|recapmood|network|announcement) ;; *) return 1;; esac
  case "$1" in announcement) [ "${POPUP_ANNOUNCEMENT_CLOSE_ENABLED:-0}" = 1 ] || return 1;; esac
  case "$1" in network) [ "${POPUP_NETWORK_RETRY_ENABLED:-0}" = 1 ] || return 1;; esac
  case "$1" in recap|recapmood)
    [ "${POPUP_DAILY_RECAP_ENABLED:-0}" = 1 ] &&
      [ "${POPUP_DAILY_RESTART_ACTIVE:-0}" != 1 ] || return 1;; esac
  case "$2,$3" in *[!0-9,]*|,*|*,) return 1;; esac
  [ "$2" -gt 0 ] && [ "$2" -lt 1440 ] && [ "$3" -gt 0 ] && [ "$3" -lt 3120 ]
}

# This runs in a subshell: strict failures cannot terminate the owning Agent.
# Keep the complete uploader/auth/pending state on the device, never in logs.
popup_daily_backup() {
  # A separate shell keeps -e effective even when our caller tests this
  # function's exit status (POSIX functions otherwise inherit ignored errexit).
  MODDIR="$MODDIR" APP_FILES="$APP_FILES" OFFSET_FILE="$OFFSET_FILE" TSV="$TSV" sh -eu <<'DAILY_BACKUP'
  umask 077
  [ "$(id -u)" = 0 ]
  [ -d "$MODDIR" ] && [ ! -L "$MODDIR" ]
  [ -s "$MODDIR/config" ] && [ ! -L "$MODDIR/config" ]
  [ -s "$OFFSET_FILE" ] && [ -f "$TSV" ] && [ ! -L "$TSV" ]
  POPUP_ROOT=/data/adb/pikmin-popup-snapshots
  [ ! -L "$POPUP_ROOT" ]
  POPUP_FREE=$(df -Pk /data | awk 'NR==2 {print $4}')
  POPUP_NEED=$((4 * ($(du -sk "$MODDIR" | awk '{print $1}') + $(stat -c %s "$TSV") / 1024 + 1) + 262144))
  [ "$POPUP_FREE" -ge "$((POPUP_NEED + 5242880))" ] # retain 5 GiB for live data
  POPUP_B="$POPUP_ROOT/$(date +%s)-daily-recap-$$"
  [ ! -e "$POPUP_B" ]
  mkdir -p "$POPUP_B/payload/game" "$POPUP_B/verified"
  chmod 700 "$POPUP_ROOT" "$POPUP_B" "$POPUP_B/payload" "$POPUP_B/payload/game" "$POPUP_B/verified"
  # Clean only this attempt if copying or verification fails.
  trap '[ -z "$POPUP_B" ] || rm -rf "$POPUP_B"' EXIT
  cp -a "$MODDIR" "$POPUP_B/payload/module"
  # Read offset before copying the append-only TSV. This is a live snapshot,
  # not an atomic database snapshot; its copied offset must fit its copied TSV.
  cp -p "$OFFSET_FILE" "$POPUP_B/payload/module/upload.offset"
  for POPUP_FILE in "$APP_FILES"/*; do
    [ -f "$POPUP_FILE" ] || continue
    case "${POPUP_FILE##*/}" in
      mushrooms.tsv|teleport.txt|native.ready|scan.ready|map_query.ready|*.pending*|*.ack*)
        [ ! -L "$POPUP_FILE" ]; cp -p "$POPUP_FILE" "$POPUP_B/payload/game/" ;;
    esac
  done
  POPUP_OFFSET=$(cat "$POPUP_B/payload/module/upload.offset")
  case "$POPUP_OFFSET" in ''|*[!0-9]*) exit 1;; esac
  [ "$POPUP_OFFSET" -le "$(stat -c %s "$POPUP_B/payload/game/mushrooms.tsv")" ]
  chown -R 0:0 "$POPUP_B"
  chmod -R go-rwx "$POPUP_B"
  (cd "$POPUP_B/payload"; find . -type f -exec sha256sum {} \;) >"$POPUP_B/manifest.sha256"
  tar -cf "$POPUP_B/snapshot.tar" -C "$POPUP_B" payload manifest.sha256
  chmod 600 "$POPUP_B/snapshot.tar"
  tar -xf "$POPUP_B/snapshot.tar" -C "$POPUP_B/verified"
  (cd "$POPUP_B/verified/payload"; sha256sum -c ../manifest.sha256 >/dev/null)
  [ "$(stat -c %u:%a "$POPUP_B")" = 0:700 ]
  [ "$(stat -c %u:%a "$POPUP_B/snapshot.tar")" = 0:600 ]
  sha256sum "$POPUP_B/snapshot.tar" >"$POPUP_B/archive.sha256"
  # Payload and verification trees duplicate the sealed archive.
  rm -rf "$POPUP_B/payload" "$POPUP_B/verified"
  : >"$POPUP_B/complete"
  chmod 600 "$POPUP_B/manifest.sha256" "$POPUP_B/archive.sha256" "$POPUP_B/complete"
  POPUP_DONE="$POPUP_B"
  POPUP_B=''
  # Only rotate completed operational snapshots in this dedicated root.
  # Keep full application/account recovery archives in their existing root.
  for POPUP_OLD in "$POPUP_ROOT"/*-daily-recap-*; do
    [ "$POPUP_OLD" != "$POPUP_DONE" ] || continue
    [ -d "$POPUP_OLD" ] && [ ! -L "$POPUP_OLD" ] || continue
    [ "$(readlink -f "$POPUP_OLD")" = "$POPUP_OLD" ] || continue
    POPUP_NAME="${POPUP_OLD##*/}"
    POPUP_TIME="${POPUP_NAME%%-daily-recap-*}" POPUP_PID="${POPUP_NAME##*-daily-recap-}"
    case "$POPUP_TIME:$POPUP_PID" in *[!0-9:]*|:*|*:) continue;; esac
    [ "$POPUP_NAME" = "$POPUP_TIME-daily-recap-$POPUP_PID" ] || continue
    [ -f "$POPUP_OLD/complete" ] && [ -f "$POPUP_OLD/snapshot.tar" ] &&
      [ -s "$POPUP_OLD/archive.sha256" ] || continue
    rm -rf "$POPUP_OLD"
  done
  printf '%s\n' "$POPUP_DONE"
DAILY_BACKUP
}

popup_daily_restart() {
  [ "${POPUP_DAILY_RECAP_ENABLED:-0}" = 1 ] &&
    [ "${SCAN_RECOVERY_ENABLED:-0}" = 1 ] || return 1
  scan_can_run || return 2
  scan_recovery_restart_allowed || return 1
  POPUP_BOOT=$(cat /proc/sys/kernel/random/boot_id) || return 1
  read -r POPUP_CLOCK POPUP_UNUSED </proc/uptime || return 1
  POPUP_CLOCK=${POPUP_CLOCK%%.*}
  if [ -e "$MODDIR/popup.recap.last-restart" ]; then
    read -r POPUP_OLD_BOOT POPUP_OLD_TIME <"$MODDIR/popup.recap.last-restart" || return 1
    case "$POPUP_OLD_TIME" in ''|*[!0-9]*) return 1;; esac
    if [ "$POPUP_BOOT" = "$POPUP_OLD_BOOT" ] && [ $((POPUP_CLOCK - POPUP_OLD_TIME)) -lt 21600 ]; then
      echo '[popup] daily recap restart deferred reason=six-hour-limit'
      return 1
    fi
  fi
  if ! POPUP_BACKUP=$(popup_daily_backup); then
    echo '[popup] daily recap restart blocked reason=backup-failed'
    return 1
  fi
  scan_can_run || return 2
  # Backup may take time. Reconfirm the exact classified screen and focus.
  [ "$(popup_state)" = "$1" ] && popup_foreground || return 1
  if ! POPUP_CONTROL=$(scan_control); then
    echo '[popup] daily recap restart blocked reason=control-unavailable'
    return 1
  fi
  # Ordinary dwell polling is advisory, but this new destructive action needs
  # positive permission for the current formal target. Empty/errors fail closed.
  [ "$POPUP_CONTROL" = run ] || return 2
  scan_can_run && popup_foreground || return 2
  # Persist the attempt BEFORE changing the game, including failed launches.
  (umask 077; printf '%s %s\n' "$POPUP_BOOT" "$POPUP_CLOCK" >"$MODDIR/popup.recap.last-restart") || return 1
  scan_recovery_started || return 1
  echo "[popup] daily recap cold launch backup=$POPUP_BACKUP"
  run_as_shell "am force-stop $PKG" >/dev/null 2>&1 || return 1
  POPUP_STOP_LEFT=15
  while pidof "$PKG" >/dev/null 2>&1 && [ "$POPUP_STOP_LEFT" -gt 0 ]; do
    sleep 1; POPUP_STOP_LEFT=$((POPUP_STOP_LEFT - 1))
  done
  if pidof "$PKG" >/dev/null 2>&1; then
    echo '[popup] daily recap cold launch blocked reason=process-still-alive'
    return 1
  fi
  scan_can_run || return 2
  launch_game || return $?
  # Ordinary startup notices may themselves block managed-domain readiness.
  # Let their existing guarded classifier run during the native wait, while
  # suppressing nested daily-recap attempts. Always restore both flags.
  POPUP_DAILY_RESTART_ACTIVE=1
  POPUP_RECOVERY_ACTIVE=0
  POPUP_NATIVE_RESULT=0
  scan_recovery_wait_native || POPUP_NATIVE_RESULT=$?
  POPUP_RECOVERY_ACTIVE=1
  POPUP_DAILY_RESTART_ACTIVE=0
  [ "$POPUP_NATIVE_RESULT" = 0 ] || return "$POPUP_NATIVE_RESULT"
  echo '[popup] daily recap new native session ready; scan acceptance pending'
}

popup_network_clock() {
  cat /proc/sys/kernel/random/boot_id || return 1
  cut -d. -f1 /proc/uptime
}

# At most three attempts per 30-minute monotonic window, 120s apart.
# Persist before input, so a failed/ignored tap also consumes an attempt.
popup_network_prepare() {
  [ "${POPUP_NETWORK_RETRY_ENABLED:-0}" = 1 ] || return 1
  POPUP_NET_CLOCK=$(popup_network_clock) || return 1
  set -- $POPUP_NET_CLOCK
  [ "$#" = 2 ] || return 1
  POPUP_NET_BOOT=$1 POPUP_NET_NOW=$2
  case "$POPUP_NET_NOW" in ''|*[!0-9]*) return 1;; esac
  POPUP_NET_START=$POPUP_NET_NOW POPUP_NET_LAST=0 POPUP_NET_COUNT=0
  POPUP_NET_FILE="$MODDIR/popup.network.retry"
  [ ! -L "$POPUP_NET_FILE" ] || return 1
  if [ -e "$POPUP_NET_FILE" ]; then
    read -r POPUP_NET_OLD_BOOT POPUP_NET_START POPUP_NET_LAST POPUP_NET_COUNT POPUP_NET_EXTRA <"$POPUP_NET_FILE" || return 1
    [ -z "$POPUP_NET_EXTRA" ] || return 1
    case "$POPUP_NET_START:$POPUP_NET_LAST:$POPUP_NET_COUNT" in *[!0-9:]*) return 1;; esac
    [ -n "$POPUP_NET_START" ] && [ -n "$POPUP_NET_LAST" ] && [ -n "$POPUP_NET_COUNT" ] || return 1
    [ "$POPUP_NET_COUNT" -le 3 ] || return 1
    if [ "$POPUP_NET_BOOT" != "$POPUP_NET_OLD_BOOT" ] || [ $((POPUP_NET_NOW - POPUP_NET_START)) -ge 1800 ]; then
      POPUP_NET_START=$POPUP_NET_NOW POPUP_NET_LAST=0 POPUP_NET_COUNT=0
    else
      [ "$POPUP_NET_NOW" -ge "$POPUP_NET_START" ] && [ "$POPUP_NET_NOW" -ge "$POPUP_NET_LAST" ] || return 1
      [ "$POPUP_NET_COUNT" -lt 3 ] && [ $((POPUP_NET_NOW - POPUP_NET_LAST)) -ge 120 ] || return 1
    fi
  fi
  POPUP_NET_EXPECTED=$POPUP_NETWORK_EXPECTED
  popup_daily_backup >/dev/null || return 1
  scan_can_run && popup_foreground || return 2
  [ "$(popup_state)" = "$POPUP_NET_EXPECTED" ] || return 1
  POPUP_NET_CONTROL=$(scan_control) || return 1
  [ "$POPUP_NET_CONTROL" = run ] || return 2
  scan_can_run && popup_foreground || return 2
  (umask 077; printf '%s %s %s %s\n' "$POPUP_NET_BOOT" "$POPUP_NET_START" "$POPUP_NET_NOW" "$((POPUP_NET_COUNT + 1))" >"$POPUP_NET_FILE.tmp.$$") || return 1
  mv -f "$POPUP_NET_FILE.tmp.$$" "$POPUP_NET_FILE" || return 1
}

# Only the calibrated public announcement's X is eligible, never its details
# link. One attempt per 30 minutes/boot, persisted before input, fails closed.
popup_announcement_prepare() {
  [ "${POPUP_ANNOUNCEMENT_CLOSE_ENABLED:-0}" = 1 ] || return 1
  POPUP_ANN_CLOCK=$(popup_network_clock) || return 1
  set -- $POPUP_ANN_CLOCK
  [ "$#" = 2 ] || return 1
  POPUP_ANN_BOOT=$1 POPUP_ANN_NOW=$2
  case "$POPUP_ANN_NOW" in ''|*[!0-9]*) return 1;; esac
  POPUP_ANN_FILE="$MODDIR/popup.announcement.attempt"
  [ ! -L "$POPUP_ANN_FILE" ] || return 1
  if [ -e "$POPUP_ANN_FILE" ]; then
    read -r POPUP_ANN_OLD_BOOT POPUP_ANN_LAST POPUP_ANN_EXTRA <"$POPUP_ANN_FILE" || return 1
    [ -z "$POPUP_ANN_EXTRA" ] || return 1
    case "$POPUP_ANN_LAST" in ''|*[!0-9]*) return 1;; esac
    if [ "$POPUP_ANN_BOOT" = "$POPUP_ANN_OLD_BOOT" ]; then
      [ "$POPUP_ANN_NOW" -ge "$POPUP_ANN_LAST" ] &&
        [ $((POPUP_ANN_NOW - POPUP_ANN_LAST)) -ge 1800 ] || return 1
    fi
  fi
  POPUP_ANN_EXPECTED=$POPUP_ANNOUNCEMENT_EXPECTED
  popup_daily_backup >/dev/null || return 1
  scan_can_run && popup_foreground || return 2
  [ "$(popup_state)" = "$POPUP_ANN_EXPECTED" ] || return 1
  POPUP_ANN_CONTROL=$(scan_control) || return 1
  [ "$POPUP_ANN_CONTROL" = run ] || return 2
  scan_can_run && popup_foreground || return 2
  (umask 077; printf '%s %s\n' "$POPUP_ANN_BOOT" "$POPUP_ANN_NOW" >"$POPUP_ANN_FILE.tmp.$$") || return 1
  mv -f "$POPUP_ANN_FILE.tmp.$$" "$POPUP_ANN_FILE" || return 1
}

popup_recover() {
  POPUP_PREVIOUS=""
  for POPUP_STEP in 1 2 3; do
    scan_can_run || return 2
    POPUP_A="$(popup_state)"
    [ "$POPUP_A" != "$POPUP_PREVIOUS" ] || return 0
    # No eval; the only accepted roles originate in the calibrated classifier.
    set -- $POPUP_A
    [ "$#" = 3 ] && popup_actionable "$1" "$2" "$3" || return 0
    sleep 1
    scan_can_run || return 2
    POPUP_B="$(popup_state)"
    [ "$POPUP_A" = "$POPUP_B" ] && popup_foreground || return 0
    scan_can_run || return 2
    # The guard can take time or change the foreground (for example stopping
    # the game for charging protection). Recheck focus after that final guard.
    popup_foreground || return 0
    case "$1" in recap|recapmood)
      # The final recap leads to a personal mood choice, with no observed skip.
      # Never choose a mood or share. Use one backed-up, throttled cold launch.
      popup_daily_restart "$POPUP_B" || return $?
      return 0
      ;;
    esac
    if [ "$1" = network ]; then
      POPUP_NETWORK_EXPECTED=$POPUP_B
      popup_network_prepare || return $?
    fi
    if [ "$1" = announcement ]; then
      POPUP_ANNOUNCEMENT_EXPECTED=$POPUP_B
      popup_announcement_prepare || return $?
    fi
    POPUP_INPUT_ALLOWED=1
    POPUP_TAP_RESULT=0
    game_tap "$2" "$3" || POPUP_TAP_RESULT=$?
    POPUP_INPUT_ALLOWED=0
    [ "$POPUP_TAP_RESULT" = 0 ] || return "$POPUP_TAP_RESULT"
    echo "[popup] recovery input kind=$1 x=$2 y=$3"
    POPUP_PREVIOUS="$POPUP_B"
    sleep 2
    scan_can_run || return 2
    POPUP_AFTER="$(popup_state)"
    if [ "$POPUP_AFTER" = "$POPUP_PREVIOUS" ]; then
      echo "[popup] recovery unconfirmed kind=$1 reason=screen-unchanged"
      return 0
    fi
    # Unknown includes the map, transitions and unsupported screens. It proves
    # neither a recovered map nor a completed scan; leave acceptance to object,
    # upload and ACK evidence. Never call a successful input a recovery success.
    echo "[popup] screen state changed kind=$1 next=$POPUP_AFTER"
  done
}

popup_tick_if_due() {
  [ "${POPUP_RECOVERY_ENABLED:-0}" = 1 ] || return 0
  [ "${POPUP_RECOVERY_ACTIVE:-0}" != 1 ] || return 0
  POPUP_INTERVAL="${POPUP_RECOVERY_INTERVAL_SECONDS:-30}"
  case "$POPUP_INTERVAL" in ''|*[!0-9]*) POPUP_INTERVAL=30;; esac
  [ "$POPUP_INTERVAL" -ge 15 ] && [ "$POPUP_INTERVAL" -le 120 ] || POPUP_INTERVAL=30
  read -r POPUP_UPTIME POPUP_UNUSED </proc/uptime || return 0
  POPUP_NOW="${POPUP_UPTIME%%.*}"
  [ $((POPUP_NOW - ${POPUP_LAST_AT:--120})) -ge "$POPUP_INTERVAL" ] || return 0
  POPUP_LAST_AT="$POPUP_NOW"
  POPUP_RECOVERY_ACTIVE=1
  POPUP_RESULT=0
  popup_recover || POPUP_RESULT=$?
  POPUP_RECOVERY_ACTIVE=0
  return "$POPUP_RESULT"
}

# When opted in, old visual checkpoints use this classifier too. Legacy blind
# key/tap/swipe calls are suppressed in agent.sh; only popup_recover may tap.
visual_recover() { popup_tick_if_due; }
