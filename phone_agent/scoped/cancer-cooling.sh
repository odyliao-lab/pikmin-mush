#!/system/bin/sh
# Only the Cancer agent loads this adjunct. No charging, thermal or lock settings.
CC_MARK="$MODDIR/cancer.screen-owned"
CC_ALERT="$MODDIR/cancer.alerted"
CC_WAKE=pms_cancer_cooling
CC_LAST_BEAT=-60
CC_LAST_SCREEN=-60
CC_LAST_NOTICE=-60
CC_LAST_WAKETRY=-60
CC_POLICY=""
cc_log() { echo "[cancer] $(date '+%Y-%m-%dT%H:%M:%S%z') $*"; }
cc_safe_display() {
  [ "$(getprop ro.serialno)" = 8ADX0QS09 ] || return 1
  [ "$(am get-current-user 2>/dev/null)" = 0 ] || return 1
  CC_KG="$(timeout 3 dumpsys window policy 2>/dev/null)" || return 1
  echo "$CC_KG" | grep -Eq '^[[:space:]]+secure=false[[:space:]]*$' &&
    echo "$CC_KG" | grep -Eq '^[[:space:]]+mSimSecure=false[[:space:]]*$'
}
cc_cpu() {
  # Renewable bounded CPU timer for guard sampling while the display sleeps.
  [ "$PG_PLUGGED" = 1 ] && [ "$PG_VALID" = 1 ] && [ "$PG_THERMAL" -le 2 ] &&
    [ "$PG_TEMP" -lt 430 ] && [ "$PG_LEVEL" -gt 20 ] || return 1
  echo "$CC_WAKE 60000000000" > /sys/power/wake_lock 2>/dev/null &&
    grep -qw "$CC_WAKE" /sys/power/wake_lock
}
cc_screen_off() {
  [ "$PG_STATE" = cooling ] && [ ! -s "$PAUSE_FILE" ] || return 0
  [ -z "$(pidof "$PKG" 2>/dev/null)" ] || return 0
  if [ -f "$CC_MARK" ]; then cc_cpu || true; return 0; fi
  [ $((PG_NOW - CC_LAST_SCREEN)) -ge 30 ] || return 0
  CC_LAST_SCREEN=$PG_NOW
  cc_safe_display || return 0
  echo "$CC_KG" | grep -q 'showing=false' || return 0
  timeout 3 dumpsys power | grep 'mWakefulness=Awake' >/dev/null || return 0
  timeout 3 dumpsys activity activities | grep -E 'mResumedActivity:.* u0 com.google.android.apps.nexuslauncher/' >/dev/null || return 0
  [ ! -s "$PAUSE_FILE" ] && cc_cpu || return 0
  (umask 077; printf '%s\n' "$PG_BOOT" > "$CC_MARK") || return 0
  if run_as_shell_timeout 5 'input keyevent 223' >/dev/null 2>&1; then
    sleep 1
    if timeout 3 dumpsys power | grep -E 'mWakefulness=(Asleep|Dozing)' >/dev/null; then
      cc_log 'cooling display off'
      return 0
    fi
  fi
  # Keep ownership on ambiguous display status. Do not toggle it repeatedly.
  cc_log 'display sleep unconfirmed, recheck before scanning'
}
cc_ordinary_clean() {
  [ -n "$CC_CLAIM_BASE" ] && [ "$OFFSET" = "$CC_CLAIM_BASE" ] || return 1
  [ "$SCAN_JOB_ID" = "$JOB_ID" ] && [ "$SCAN_TARGET_ID" = "$TASK_TARGET_ID" ] &&
    [ "$SCAN_LEASE" = "$TASK_LEASE" ] && [ -n "$SCAN_LEASE" ] || return 1
  for CC_NUM in "$JOB_ID" "$TASK_TARGET_ID" "$TASK_INDEX" "$TASK_TOTAL"; do
    case "$CC_NUM" in ''|*[!0-9]*|0?*|??????????*) return 1;; esac
  done
  [ "$JOB_ID" -gt 0 ] && [ "$TASK_TARGET_ID" -gt 0 ] && [ "$TASK_INDEX" -lt "$TASK_TOTAL" ] &&
    [ ! -e "$SCAN_PENDING" ] && [ ! -L "$SCAN_PENDING" ] &&
    [ -z "$(pidof "$PKG" 2>/dev/null)" ] && [ "$(pending_upload_bytes)" = 0 ]
}
cc_presence() {
  # Empty control is a heartbeat only. A stop here does not cancel any lease.
  ( SCAN_JOB_ID=""; SCAN_TARGET_ID=""; SCAN_LEASE=""; scan_control )
}
cc_notice() {
  [ $((PG_NOW - CC_LAST_NOTICE)) -ge 30 ] || return 0
  CC_LAST_NOTICE=$PG_NOW
  [ -f "$PG_EVENT_ACTIVE" ] || return 0
  read -r CC_SINCE CC_CAUSE < "$PG_EVENT_ACTIVE" || return 0
  case "$CC_SINCE" in ''|*[!0-9]*|???????????*) return 0;; esac
  CC_AGE=$(( $(date +%s) - CC_SINCE ))
  [ "$CC_AGE" -ge 900 ] && [ "$CC_SINCE" != "$(cat "$CC_ALERT" 2>/dev/null)" ] || return 0
  if run_as_shell_timeout 6 "cmd notification post -t 'Cancer 掃描冷卻超過 15 分鐘' cancer_cooling '已等待 $((CC_AGE / 60)) 分鐘，請檢查通風及散熱。保護條件達標後會自動恢復。'" >/dev/null 2>&1; then
    (umask 077; echo "$CC_SINCE" > "$CC_ALERT")
    cc_log 'posted local 15-minute cooling alert'
  fi
}
cc_heartbeat() {
  [ "$PG_STATE" = cooling ] || return 0
  [ $((PG_NOW - CC_LAST_BEAT)) -ge 8 ] || return 0
  CC_LAST_BEAT=$PG_NOW
  if [ -z "$SCAN_LEASE" ] && [ ! -e "$SCAN_PENDING" ]; then
    CC_NEXT=presence
  elif cc_ordinary_clean; then
    CC_NEXT=allow-expiry
  else
    CC_NEXT=retain
  fi
  if [ "$CC_NEXT" != "$CC_POLICY" ]; then cc_log "cooling heartbeat=$CC_NEXT"; CC_POLICY=$CC_NEXT; fi
  if [ "$CC_NEXT" = retain ]; then
    # Never construct an ACK. Preserve the original pending receipt and lease.
    if [ -s "$SCAN_PENDING" ]; then
      CC_CTL="$(IFS="$(printf '\t')" read -r SCAN_JOB_ID SCAN_TARGET_ID SCAN_LEASE CC_MORE < "$SCAN_PENDING" || exit 1
        case "$SCAN_JOB_ID$SCAN_TARGET_ID" in ''|*[!0-9]*) exit 1;; esac
        case "$SCAN_LEASE" in ''|*[!0-9a-fA-F-]*) exit 1;; esac
        scan_control)"
    else
      CC_CTL="$(scan_control)"
    fi
  else
    CC_CTL="$(cc_presence)"
  fi
  CC_STABLE=0
  if [ "$PG_STABLE_AT" -ge 0 ]; then CC_STABLE=$((PG_NOW - PG_STABLE_AT)); fi
  (umask 077; echo "$(date +%s) thermal=$PG_THERMAL temp=$PG_TEMP gauge=${PG_FG_TEMP:-na} safe=${PG_DEFENDER_SAFE:-0} stable=$CC_STABLE policy=$CC_POLICY" > "$MODDIR/cancer.wait")
  cc_notice
  [ "$CC_CTL" = pause ] || [ -z "$CC_CTL" ] || cc_screen_off
  return 0
}
cc_display_ready() {
  [ -e "$CC_MARK" ] || return 0
  [ "$PG_STATE" = running ] && [ ! -s "$PAUSE_FILE" ] || return 1
  [ $((PG_NOW - CC_LAST_WAKETRY)) -ge 8 ] || return 1
  CC_LAST_WAKETRY=$PG_NOW
  [ "$(cc_presence)" = stop ] || return 1
  cc_safe_display || return 1
  [ ! -s "$PAUSE_FILE" ] || return 1
  run_as_shell_timeout 5 'input keyevent 224' >/dev/null 2>&1 || return 1
  sleep 1
  cc_safe_display || return 1
  if echo "$CC_KG" | grep -q 'showing=true'; then
    run_as_shell_timeout 5 'wm dismiss-keyguard' >/dev/null 2>&1 || return 1
    sleep 1
  fi
  cc_safe_display && echo "$CC_KG" | grep -q 'showing=false' || return 1
  timeout 3 dumpsys power | grep 'mWakefulness=Awake' >/dev/null || return 1
  timeout 3 dumpsys display | grep 'mScreenState=ON' >/dev/null || return 1
  if grep -qw "$CC_WAKE" /sys/power/wake_lock; then echo "$CC_WAKE" > /sys/power/wake_unlock || true; fi
  rm -f "$CC_MARK"
  CC_POLICY=""
  cc_log 'automatic wake verified after recovery'
  [ ! -s "$PAUSE_FILE" ]
}
cc_before_claim() {
  [ "$PG_STATE" = running ] && [ ! -s "$PAUSE_FILE" ] || return 1
  case "$PG_THERMAL" in
    0|1) CC_L2_WAIT_AT=-1; return 0 ;;
    2) ;;
    *) return 1 ;; # Original power guard owns severe/unknown handling.
  esac
  # Wait at a completed-point boundary. Never delay upload or pending ACK.
  [ ! -e "$SCAN_PENDING" ] && [ ! -L "$SCAN_PENDING" ] &&
    [ "$(pending_upload_bytes)" = 0 ] || return 1
  if [ "${CC_L2_WAIT_AT:--1}" -lt 0 ] || [ "$PG_NOW" -lt "$CC_L2_WAIT_AT" ]; then
    CC_L2_WAIT_AT=$PG_NOW
    cc_log 'thermal=2 load reduction; waiting 30s before next claim'
  fi
  [ $((PG_NOW - CC_L2_WAIT_AT)) -ge 30 ] || return 1
  CC_L2_WAIT_AT=-1
  return 0
}
