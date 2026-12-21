#!/system/bin/sh
MODDIR=${0%/*}
CONFIG="$MODDIR/config"
PKG="com.nianticlabs.pikmin"
GAME_ACTIVITY="com.nianticproject.ichigo.IchigoUnityPlayerActivity"
APP_FILES="/data/user/0/$PKG/files"
TSV="$APP_FILES/mushrooms.tsv"
TELEPORT="$APP_FILES/teleport.txt"
OFFSET_FILE="$MODDIR/upload.offset"
SEQ_FILE="$MODDIR/last.seq"
CHUNK="$MODDIR/upload.chunk"
RESPONSE="$MODDIR/curl.response"
SCAN_PENDING="$MODDIR/scan.pending"
DISPLAY_FILE="$MODDIR/game.display"
SCAN_READY="$APP_FILES/scan.ready"
QUERY_READY="$APP_FILES/map_query.ready"
PAUSE_FILE="$MODDIR/pause.until"
MAX_UPLOAD_CHUNK_BYTES=262144
CURL_BIN="${CURL_BIN:-/system/bin/curl}"
CURL_DNS_SERVERS="${CURL_DNS_SERVERS:-}"

if [ ! -f "$CONFIG" ]; then
  echo "[agent] missing $CONFIG"
  exit 1
fi
. "$CONFIG"

if [ ! -x "$CURL_BIN" ] && [ -x "$MODDIR/bin/curl" ]; then
  CURL_BIN="$MODDIR/bin/curl"
fi
if [ ! -x "$CURL_BIN" ]; then
  echo "[agent] missing HTTPS client: expected /system/bin/curl or $MODDIR/bin/curl"
  exit 1
fi

# Android system curl may have threaded DNS but not c-ares. In that case
# --dns-servers fails before any request, even when normal DNS works.
if [ -n "$CURL_DNS_SERVERS" ] &&
   ! "$CURL_BIN" --dns-servers "$CURL_DNS_SERVERS" --version >/dev/null 2>&1; then
  echo "[agent] custom DNS unsupported by curl; using system DNS"
  CURL_DNS_SERVERS=""
fi

POWER_GUARD_ENABLED="${POWER_GUARD_ENABLED:-0}"
if [ "$POWER_GUARD_ENABLED" = "1" ]; then
  if [ ! -r "$MODDIR/power-guard.sh" ]; then
    echo "[power] guard enabled but library missing; refusing to scan"
    exit 1
  fi
  . "$MODDIR/power-guard.sh"
  power_guard_init
fi

POLL_SECONDS="${POLL_SECONDS:-2}"
LEGACY_COMMAND_ENABLED="${LEGACY_COMMAND_ENABLED:-0}"
MAP_REFRESH_EXPERIMENT="${MAP_REFRESH_EXPERIMENT:-0}"
MAP_REFRESH_TIMEOUT_SECONDS="${MAP_REFRESH_TIMEOUT_SECONDS:-18}"
MAP_REFRESH_SETTLE_SECONDS="${MAP_REFRESH_SETTLE_SECONDS:-3}"
MAP_REFRESH_FALLBACK_TIMEOUT_SECONDS="${MAP_REFRESH_FALLBACK_TIMEOUT_SECONDS:-60}"
# Pikmin 153 resolves its dynamic MapManager registration hook only after the
# managed domain is safe to inspect.  A device that repeatedly cold-restarts
# before that point can never reach object readiness.  Keep the default off;
# use this only for a verified affected device while preserving control polling.
MAP_HOOK_WARMUP_SECONDS="${MAP_HOOK_WARMUP_SECONDS:-0}"
QUERY_ONLY_RESTART_STREAK="${QUERY_ONLY_RESTART_STREAK:-12}"
DISPLAY_QUERY_TIMEOUT_SECONDS="${DISPLAY_QUERY_TIMEOUT_SECONDS:-5}"
DISPLAY_READY_TIMEOUT_SECONDS="${DISPLAY_READY_TIMEOUT_SECONDS:-20}"
STARTUP_TAP_X="${STARTUP_TAP_X:-0}"
STARTUP_WARNING_Y="${STARTUP_WARNING_Y:-0}"
STARTUP_CONTINUE_Y="${STARTUP_CONTINUE_Y:-0}"
STARTUP_LOGIN_CONTINUE_Y="${STARTUP_LOGIN_CONTINUE_Y:-0}"
# 一般重啟（非跨日第一次）預設會停在首頁儀表板，不是即時地圖畫面——
# RegisterMapObject 在儀表板/任何彈窗下都不會觸發，即使 GPS 覆寫與地圖查詢
# 仍正常運作。MAP_VIEW_TAP 是儀表板上的羅盤／探索圖示，點下去才會進地圖，
# 已於實機驗證多次可靠。
MAP_VIEW_TAP_X="${MAP_VIEW_TAP_X:-0}"
MAP_VIEW_TAP_Y="${MAP_VIEW_TAP_Y:-0}"
# Some physical-display layouts open the Life Log after MAP_VIEW_TAP.  A
# calibrated, optional second tap selects Explore, where map objects load.
MAP_EXPLORE_TAP_X="${MAP_EXPLORE_TAP_X:-0}"
MAP_EXPLORE_TAP_Y="${MAP_EXPLORE_TAP_Y:-0}"
# Startup-card coordinates are only safe on devices which have been
# deliberately calibrated for them.  On a normal in-app restart they can
# overlap dashboard controls and divert the game into Life Log/activities.
# Keep them opt-in; the map-entry sequence below remains the default.
MAP_STARTUP_TAPS_ENABLED="${MAP_STARTUP_TAPS_ENABLED:-0}"
# Newer game builds can preserve the Life Log bottom sheet across app restarts.
# Map objects are not delivered while that sheet covers the map.  A calibrated
# downward swipe collapses it before the normal map-entry tap.
MAP_SHEET_COLLAPSE_START_X="${MAP_SHEET_COLLAPSE_START_X:-0}"
MAP_SHEET_COLLAPSE_START_Y="${MAP_SHEET_COLLAPSE_START_Y:-0}"
MAP_SHEET_COLLAPSE_END_X="${MAP_SHEET_COLLAPSE_END_X:-0}"
MAP_SHEET_COLLAPSE_END_Y="${MAP_SHEET_COLLAPSE_END_Y:-0}"
# Niantic 的移動過快偵測（「由於移動速度太快，一部分的遊玩將被限制」／
# 「我不是司機」）在長時間高速瞬移後可能出現，觸控關閉，不吃 ENTER/DPAD_CENTER。
SPEED_WARNING_TAP_X="${SPEED_WARNING_TAP_X:-0}"
SPEED_WARNING_TAP_Y="${SPEED_WARNING_TAP_Y:-0}"
# 以下三組座標目前「不會」被自動點擊（2026-08-20 實測發現它們的按鈕 Y 座標
# 常跟其他畫面的真實功能鍵重疊，誤觸風險高於效益，只在跨日第一次啟動這個
# 罕見情境才用得到）。保留設定供未來手動調整或重新設計更安全的偵測方式之後
# 再啟用；目前跨日第一次啟動就交給既有的 QUERY_ONLY_RESTART_STREAK 冷重啟
# 迴圈多試幾次頂過去。
RECAP_CONFIRM_TAP_X="${RECAP_CONFIRM_TAP_X:-0}"
RECAP_CONFIRM_TAP_Y="${RECAP_CONFIRM_TAP_Y:-0}"
MOOD_TAP_X="${MOOD_TAP_X:-0}"
MOOD_TAP_Y="${MOOD_TAP_Y:-0}"
SHARE_CLOSE_TAP_X="${SHARE_CLOSE_TAP_X:-0}"
SHARE_CLOSE_TAP_Y="${SHARE_CLOSE_TAP_Y:-0}"
SYSTEM_GPS_OVERRIDE="${SYSTEM_GPS_OVERRIDE:-0}"
# Android 9 does not expose the newer `cmd location providers` shell command.
# When configured, a local explicit-only bridge App owns the mock-location
# AppOp and writes the GPS test provider for this Agent.
GPS_BRIDGE_PACKAGE="${GPS_BRIDGE_PACKAGE:-}"
MAGISK_SU="${MAGISK_SU:-/sbin/su}"
SHELL_SU_MODE="${SHELL_SU_MODE:-magisk}"
if [ ! -x "$MAGISK_SU" ]; then
  MAGISK_SU="$(command -v su 2>/dev/null)"
fi
AGENT_ID="${AGENT_ID:-primary}"
AGENT_VERSION="${AGENT_VERSION:-2.2.18}"
[ -r "$MODDIR/runtime-version.sh" ] || { echo '[version] runtime probe missing'; exit 1; }
. "$MODDIR/runtime-version.sh"
refresh_game_version
MODULE_VERSION="${MODULE_VERSION:-151.0}"
QUERY_ONLY_STREAK=0
REFRESH_FAILURE_STREAK=0
VISUAL_RECOVERY_ENABLED="${VISUAL_RECOVERY_ENABLED:-0}"
if [ "$VISUAL_RECOVERY_ENABLED" = "1" ]; then
  if [ ! -r "$MODDIR/visual-recovery.sh" ] || [ ! -x "$MODDIR/bin/ui-probe" ]; then
    echo "[ui] visual recovery dependencies missing; refusing blind recovery"
    exit 1
  fi
  . "$MODDIR/visual-recovery.sh"
fi
POPUP_RECOVERY_ENABLED="${POPUP_RECOVERY_ENABLED:-0}"
if [ "$POPUP_RECOVERY_ENABLED" = 1 ]; then
  if [ ! -r "$MODDIR/popup-recovery.sh" ] || [ ! -x "$MODDIR/bin/popup-probe" ]; then
    echo "[popup] recovery dependencies missing; refusing blind recovery"
    exit 1
  fi
  . "$MODDIR/popup-recovery.sh"
fi
SCAN_RECOVERY_ENABLED="${SCAN_RECOVERY_ENABLED:-0}"
if [ "$SCAN_RECOVERY_ENABLED" = 1 ]; then
  [ -r "$MODDIR/scan-recovery.sh" ] || { echo '[recovery] dependencies missing'; exit 1; }
  . "$MODDIR/scan-recovery.sh"
fi
[ -n "$TOKEN" ] || TOKEN="$(cat "$MODDIR/token" 2>/dev/null)"
if [ -z "$TOKEN" ]; then
  echo "[agent] missing token"
  exit 1
fi
OFFSET="$(cat "$OFFSET_FILE" 2>/dev/null)"
LAST_SEQ="$(cat "$SEQ_FILE" 2>/dev/null)"
case "$OFFSET" in ''|*[!0-9]*) OFFSET=0 ;; esac
case "$LAST_SEQ" in ''|*[!0-9]*) LAST_SEQ=0 ;; esac

pending_upload_bytes() {
  case "$OFFSET" in ''|*[!0-9]*|0?*) return 0 ;; esac
  [ -f "$TSV" ] && [ -r "$TSV" ] || return 0
  PENDING_SIZE="$(stat -c %s "$TSV" 2>/dev/null)" || return 0
  case "$PENDING_SIZE" in ''|*[!0-9]*|0?*) return 0 ;; esac
  [ "${#PENDING_SIZE}" -le 15 ] && [ "${#OFFSET}" -le 15 ] || return 0
  [ "$PENDING_SIZE" -ge "$OFFSET" ] || return 0
  # Startup historically normalizes an unreadable/invalid cursor to zero.
  # Keep that uploader behavior, but never advertise the normalized value as
  # reliable telemetry when the durable cursor is missing or disagrees.
  if [ -n "${OFFSET_FILE:-}" ]; then
    PENDING_DISK_OFFSET="$(cat "$OFFSET_FILE" 2>/dev/null)" || return 0
    [ "$PENDING_DISK_OFFSET" = "$OFFSET" ] || return 0
  fi
  if [ "$PENDING_SIZE" -gt 0 ]; then
    # Even offset==size is unknown if the last record is incomplete.
    PENDING_TAIL="$(tail -c 1 "$TSV" 2>/dev/null && printf x)" || return 0
    [ "$PENDING_TAIL" = "$(printf '\nx')" ] || return 0
  fi
  [ "$(stat -c %s "$TSV" 2>/dev/null)" = "$PENDING_SIZE" ] || return 0
  printf '%s' "$((PENDING_SIZE - OFFSET))"
}

auth_curl() {
  TELEMETRY_PENDING="$(pending_upload_bytes)"
  if [ -n "$CURL_DNS_SERVERS" ]; then
    printf 'Authorization: Bearer %s\n' "$TOKEN" |
    "$CURL_BIN" -fsS --dns-servers "$CURL_DNS_SERVERS" --connect-timeout 10 --max-time 45 \
      -H @- \
      -H "X-Agent-Id: $AGENT_ID" -H "X-Agent-Pending-Bytes: $TELEMETRY_PENDING" \
      -H "X-Agent-Version: $AGENT_VERSION" \
      -H "X-Game-Version: $GAME_VERSION" \
      -H "X-Module-Version: $MODULE_VERSION" "$@"
    return
  fi
  printf 'Authorization: Bearer %s\n' "$TOKEN" |
  "$CURL_BIN" -fsS --connect-timeout 10 --max-time 45 \
    -H @- \
    -H "X-Agent-Id: $AGENT_ID" -H "X-Agent-Pending-Bytes: $TELEMETRY_PENDING" \
    -H "X-Agent-Version: $AGENT_VERSION" \
    -H "X-Game-Version: $GAME_VERSION" \
    -H "X-Module-Version: $MODULE_VERSION" "$@"
}

# Magisk service scripts run as root but often inherit a minimal PATH.  Every
# UI/location command must still execute as Android's shell UID, with the
# platform command path restored.  Without this helper Android 9 accepts the
# Agent loop but silently leaves Pikmin on its startup overlay.
shell_su_command() {
  SHELL_COMMAND="PATH=/system/bin:/system/xbin:/vendor/bin:/sbin; export PATH; $1"
  case "$SHELL_SU_MODE" in
    magisk) return 0 ;;
    ksu-runcon)
      # KernelSU su has no Magisk -Z option. Change UID first, then use
      # Android runcon for the same shell SELinux domain. Never fall back
      # to a root-domain UI/location command if that transition fails.
      [ -x /system/bin/runcon ] || return 127
      SHELL_COMMAND="exec /system/bin/runcon u:r:shell:s0 /system/bin/sh -c '$(printf '%s' "$SHELL_COMMAND" | sed "s/'/'\\\\''/g")'"
      ;;
    *) return 64 ;;
  esac
}

run_as_shell() {
  [ -n "$MAGISK_SU" ] && [ -x "$MAGISK_SU" ] || return 127
  shell_su_command "$1" || return $?
  if [ "$SHELL_SU_MODE" = ksu-runcon ]; then
    "$MAGISK_SU" 2000 -c "$SHELL_COMMAND"
    return $?
  fi
  "$MAGISK_SU" -Z u:r:shell:s0 2000 -c \
    "$SHELL_COMMAND"
}

# `timeout <n> run_as_shell "..."` does not work: run_as_shell is a shell
# function, not something timeout(1) can exec (it fails with "No such file
# or directory", exit 127, on every call). This wraps the timeout around
# the actual su binary instead, which timeout(1) can exec. Use this any
# place that previously combined `timeout ... run_as_shell ...`.
run_as_shell_timeout() {
  RUN_TIMEOUT_SECONDS="$1"
  shift
  [ -n "$MAGISK_SU" ] && [ -x "$MAGISK_SU" ] || return 127
  shell_su_command "$1" || return $?
  if [ "$SHELL_SU_MODE" = ksu-runcon ]; then
    timeout -k 2 "$RUN_TIMEOUT_SECONDS" "$MAGISK_SU" 2000 -c "$SHELL_COMMAND"
    return $?
  fi
  timeout -k 2 "$RUN_TIMEOUT_SECONDS" "$MAGISK_SU" -Z u:r:shell:s0 2000 -c \
    "$SHELL_COMMAND"
}

ensure_system_gps_provider() {
  [ "$SYSTEM_GPS_OVERRIDE" = "1" ] || return 0
  # MuMu may publish boot_completed before LocationManager has registered its
  # real GPS manager. Creating a mock manager first can crash system_server
  # when the framework later tries to register that same provider name.
  if ! timeout -k 1 5 dumpsys location 2>/dev/null |
      grep -Eq '^ *gps provider([ :\[]|$)'; then
    # MuMu registers its real provider lazily when a location client starts.
    # Start the calibrated game first, then recheck; never create a competing
    # mock manager while the real manager is still absent.
    [ "${MUMU_CODE_CACHE_REFRESH:-0}" = 1 ] || return 1
    BOOTSTRAP_CONTROL="$(scan_control)"
    case "$BOOTSTRAP_CONTROL" in
      pause) return 1;;
      stop) [ -z "${SCAN_LEASE:-}" ] || return 1;;
    esac
    ensure_game_running || return 1
    timeout -k 1 5 dumpsys location 2>/dev/null |
      grep -Eq '^ *gps provider([ :\[]|$)' || return 1
  fi
  appops set 2000 android:mock_location allow >/dev/null 2>&1 || return 1
  run_as_shell \
    "cmd location providers add-test-provider gps --requiresSatellite --supportsAltitude --supportsSpeed --supportsBearing --powerRequirement 3" \
    >/dev/null 2>&1 || true
  run_as_shell \
    "cmd location providers set-test-provider-enabled gps true" \
    >/dev/null 2>&1
}

set_system_gps() {
  SYSTEM_LAT="$1"
  SYSTEM_LNG="$2"
  case "$SYSTEM_LAT,$SYSTEM_LNG" in
    *[!0-9+.,-]*) return 1 ;;
  esac
  if [ "$SYSTEM_GPS_OVERRIDE" = "1" ]; then
    if ! run_as_shell \
      "cmd location providers set-test-provider-location gps --location $SYSTEM_LAT,$SYSTEM_LNG --accuracy 3" \
      >/dev/null 2>&1; then
      # MuMu can remove its GPS manager when the last location client exits.
      # Reuse the guarded bootstrap before retrying this same target once;
      # otherwise every claim fails before ensure_game_running can run.
      [ "${MUMU_CODE_CACHE_REFRESH:-0}" = 1 ] || return 1
      ensure_system_gps_provider || return 1
      run_as_shell \
        "cmd location providers set-test-provider-location gps --location $SYSTEM_LAT,$SYSTEM_LNG --accuracy 3" \
        >/dev/null 2>&1 || return 1
    fi
  fi
  [ -n "$GPS_BRIDGE_PACKAGE" ] || return 0
  BRIDGE_TOKEN="$(date +%s)$$"
  # The bridge is explicit-only and has no network permission. Its package
  # owns the Android mock-location AppOp, so Android 9 can receive the same
  # system GPS updates as newer Agents without relying on `cmd location`.
  BRIDGE_OUTPUT="$(run_as_shell \
    "am broadcast --user 0 -n $GPS_BRIDGE_PACKAGE/.GpsCommandReceiver \
      -a $GPS_BRIDGE_PACKAGE.SET_LOCATION --es lat $SYSTEM_LAT --es lng $SYSTEM_LNG \
      --es token $BRIDGE_TOKEN" 2>&1)" || return 1
  # Android 9's ActivityManager reports -1 only when the receiver completed
  # successfully. Do not ACK a phantom move when the bridge rejected a write.
  echo "$BRIDGE_OUTPUT" | grep -q 'result=-1' || {
    echo "[scan] GPS bridge rejected location: $BRIDGE_OUTPUT"
    return 1
  }
}

refresh_local_pause() {
  LOCAL_PAUSE_KIND=""
  LOCAL_PAUSE_REMAINING=0
  [ -s "$PAUSE_FILE" ] || return 1
  LOCAL_PAUSE_VALUE="$(tr -d '\r\n ' <"$PAUSE_FILE" 2>/dev/null)"
  if [ "$LOCAL_PAUSE_VALUE" = "manual" ]; then
    LOCAL_PAUSE_KIND="manual"
    return 0
  fi
  case "$LOCAL_PAUSE_VALUE" in
    ''|*[!0-9]*) rm -f "$PAUSE_FILE"; return 1 ;;
  esac
  LOCAL_PAUSE_NOW="$(date +%s)"
  if [ "$LOCAL_PAUSE_VALUE" -le "$LOCAL_PAUSE_NOW" ]; then
    rm -f "$PAUSE_FILE"
    return 1
  fi
  LOCAL_PAUSE_KIND="timed"
  LOCAL_PAUSE_REMAINING=$((LOCAL_PAUSE_VALUE - LOCAL_PAUSE_NOW))
  return 0
}

# Manual pause always wins and is never cleared by automatic cooling recovery.
scan_can_run() {
  if refresh_local_pause; then
    PG_STABLE_AT=-1
    return 1
  fi
  if [ "$POWER_GUARD_ENABLED" = "1" ]; then
    power_guard_check || return 1
  fi
  if [ "${POPUP_RECOVERY_ENABLED:-0}" = 1 ] && [ "${POPUP_RECOVERY_ACTIVE:-0}" != 1 ]; then
    popup_tick_if_due || return 1
  fi
  return 0
}

guarded_startup_wait() {
  STARTUP_WAIT_LEFT="$1"
  while [ "$STARTUP_WAIT_LEFT" -gt 0 ]; do
    scan_can_run || return 2
    STARTUP_WAIT_STEP=5
    [ "$STARTUP_WAIT_LEFT" -ge 5 ] || STARTUP_WAIT_STEP="$STARTUP_WAIT_LEFT"
    sleep "$STARTUP_WAIT_STEP"
    STARTUP_WAIT_LEFT=$((STARTUP_WAIT_LEFT - STARTUP_WAIT_STEP))
  done
  scan_can_run || return 2
}

save_offset() {
  printf '%s\n' "$1" >"$OFFSET_FILE.new" && mv "$OFFSET_FILE.new" "$OFFSET_FILE" || return 1
  OFFSET="$1"
}

save_seq() {
  LAST_SEQ="$1"
  echo "$LAST_SEQ" >"$SEQ_FILE"
}

# Newly provisioned Agents may inherit root's private umask. Native code runs
# as the game UID and must be able to read its own control file after creation.
write_game_teleport() {
  [ -d "$APP_FILES" ] && [ ! -L "$TELEPORT" ] || return 1
  TELEPORT_OWNER="$(stat -c %u "$APP_FILES" 2>/dev/null)" || return 1
  TELEPORT_GROUP="$(stat -c %g "$APP_FILES" 2>/dev/null)" || return 1
  case "$TELEPORT_OWNER:$TELEPORT_GROUP" in *[!0-9:]*|:*|*:) return 1;; esac
  [ "$TELEPORT_OWNER" -ge 10000 ] || return 1
  (umask 077; printf '%s\n' "$1" >"$TELEPORT") || return 1
  chown "$TELEPORT_OWNER:$TELEPORT_GROUP" "$TELEPORT" || return 1
  chmod 600 "$TELEPORT" || return 1
}

# MuMu's persistent ARM translation cache can break subsequent game logins.
# Opt-in only: preserve the exact observed cache file, never app/account data.
prepare_mumu_code_cache() {
  [ "${MUMU_CODE_CACHE_REFRESH:-0}" = 1 ] || return 0
  # MuMu's uname is spoofed as aarch64; use Android's actual primary ABI.
  [ "$(getprop ro.product.cpu.abi)" = x86_64 ] &&
    [ "$(getprop ro.dalvik.vm.native.bridge)" = libnb.so ] || return 1
  ! pidof "$PKG" >/dev/null 2>&1 || return 1
  MUMU_CACHE_DIR="${APP_FILES%/files}/code_cache"
  MUMU_CACHE_FILE="$MUMU_CACHE_DIR/.hptc_kache_nticlabs.pikmin"
  [ -d "$MUMU_CACHE_DIR" ] && [ ! -L "$MUMU_CACHE_DIR" ] || return 1
  [ ! -L "$MUMU_CACHE_FILE" ] || return 1
  MUMU_BACKUP_DIR="$MODDIR/mumu-code-cache"
  MUMU_NEXT="$MUMU_BACKUP_DIR/cache.next"
  [ ! -L "$MUMU_BACKUP_DIR" ] &&
    [ ! -e "$MUMU_NEXT" ] && [ ! -L "$MUMU_NEXT" ] || return 1
  if [ ! -e "$MUMU_CACHE_FILE" ]; then
    echo '[recovery] no existing MuMu translation cache before cold launch'
    return 0
  fi
  [ -f "$MUMU_CACHE_FILE" ] || return 1
  (umask 077; mkdir -p "$MUMU_BACKUP_DIR") || return 1
  chmod 700 "$MUMU_BACKUP_DIR" || return 1
  MUMU_PREVIOUS="$MUMU_BACKUP_DIR/cache.previous"
  # A partial prior move needs inspection, not an automatic overwrite/retry.
  [ ! -e "$MUMU_NEXT" ] && [ ! -L "$MUMU_NEXT" ] &&
    [ ! -L "$MUMU_PREVIOUS" ] || return 1
  [ ! -e "$MUMU_PREVIOUS" ] || [ -f "$MUMU_PREVIOUS" ] || return 1
  MUMU_CACHE_HASH="$(sha256sum "$MUMU_CACHE_FILE")" || return 1
  MUMU_CACHE_HASH="${MUMU_CACHE_HASH%% *}"
  mv "$MUMU_CACHE_FILE" "$MUMU_NEXT" || return 1
  chmod 600 "$MUMU_NEXT" && chown 0:0 "$MUMU_NEXT" || return 1
  MUMU_MOVED_HASH="$(sha256sum "$MUMU_NEXT")" || return 1
  [ "$MUMU_CACHE_HASH" = "${MUMU_MOVED_HASH%% *}" ] || return 1
  # Keep one latest compiled-cache backup; initial operator backups are separate.
  mv "$MUMU_NEXT" "$MUMU_PREVIOUS" || return 1
  echo '[recovery] refreshed MuMu translation cache before cold launch; backup retained'
}

ack() {
  seq="$1"
  ok="$2"
  lat="$3"
  lng="$4"
  url="$SERVER_URL/api/agent/ack?seq=$seq&ok=$ok"
  [ -n "$lat" ] && url="$url&lat=$lat&lng=$lng"
  auth_curl -X POST --data-binary '' "$url" >/dev/null 2>&1
}

upload_new() {
  if [ "${UPLOAD_RECEIPTS_ENABLED:-0}" = 1 ] || [ -d "$MODDIR/upload.pending" ]; then
    [ -f "$MODDIR/upload-receipts.sh" ] || { echo '[agent] missing receipt uploader'; return 1; }
    . "$MODDIR/upload-receipts.sh"
    upload_receipt_new
    return $?
  fi
  [ -f "$TSV" ] || return 0
  SIZE="$(stat -c %s "$TSV" 2>/dev/null)"
  case "$SIZE" in ''|*[!0-9]*) return 0 ;; esac
  if [ "$SIZE" -lt "$OFFSET" ]; then
    save_offset 0
  fi
  [ "$SIZE" -le "$OFFSET" ] && return 0
  COUNT=$((SIZE - OFFSET))
  [ "$COUNT" -gt "$MAX_UPLOAD_CHUNK_BYTES" ] && COUNT="$MAX_UPLOAD_CHUNK_BYTES"
  dd if="$TSV" of="$CHUNK" bs=1 skip="$OFFSET" count="$COUNT" 2>/dev/null || return 1
  # Respect both API row and byte limits; never split a UTF-8 record.
  # head -n may include an unterminated final line, so trim it first.
  COMPLETE_LINES="$(wc -l <"$CHUNK" | tr -d ' ')"
  [ "$COMPLETE_LINES" -gt 2000 ] && COMPLETE_LINES=2000
  [ "$COMPLETE_LINES" -gt 0 ] || return 1
  head -n "$COMPLETE_LINES" "$CHUNK" >"$CHUNK.complete" || return 1
  mv "$CHUNK.complete" "$CHUNK" || return 1
  COUNT="$(stat -c %s "$CHUNK")"
  CODE="$(auth_curl -o "$RESPONSE" -w '%{http_code}' -X POST \
    -H 'Content-Type: application/octet-stream' \
    --data-binary "@$CHUNK" "$SERVER_URL/api/agent/upload" 2>/dev/null)"
  if [ "$CODE" = "200" ]; then
    NEXT_OFFSET=$((OFFSET + COUNT))
    save_offset "$NEXT_OFFSET"
    echo "[agent] uploaded $COUNT bytes, offset=$NEXT_OFFSET"
    return 0
  fi
  echo "[agent] upload failed http=$CODE"
  DIAG_UPLOAD_FAILURES=$(( ${DIAG_UPLOAD_FAILURES:-0} + 1 ))
  return 1
}

game_display_id() {
  DISPLAY_ID="$(cat "$DISPLAY_FILE" 2>/dev/null)"
  case "$DISPLAY_ID" in ''|*[!0-9]*) return 1 ;; esac
  DISPLAY_LIST="$(run_as_shell_timeout "$DISPLAY_QUERY_TIMEOUT_SECONDS" \
    "cmd display get-displays" 2>/dev/null)" || DISPLAY_LIST=""
  if ! echo "$DISPLAY_LIST" | grep -q "Display id $DISPLAY_ID:"; then
    # Android 12 does not implement `cmd display get-displays`. Fall back to
    # DisplayManagerService so a valid virtual display is not mistaken for a
    # missing one and the game is never launched on the physical screen.
    DISPLAY_LIST="$(run_as_shell_timeout "$DISPLAY_QUERY_TIMEOUT_SECONDS" \
      "dumpsys display" 2>/dev/null)" || return 1
    echo "$DISPLAY_LIST" | grep -q "mDisplayId=$DISPLAY_ID" || return 1
  fi
  echo "$DISPLAY_ID"
}

wait_for_game_display() {
  DISPLAY_WAITED=0
  while [ "$DISPLAY_WAITED" -lt "$DISPLAY_READY_TIMEOUT_SECONDS" ]; do
    DISPLAY_ID="$(game_display_id)"
    if [ -n "$DISPLAY_ID" ]; then
      echo "$DISPLAY_ID"
      return 0
    fi
    sleep 1
    DISPLAY_WAITED=$((DISPLAY_WAITED + 1))
  done
  return 1
}

launch_game() {
  scan_can_run || return 2
  if ! pidof "$PKG" >/dev/null 2>&1; then
    prepare_mumu_code_cache || {
      echo '[recovery] MuMu translation cache preparation failed; refusing cold launch'
      return 1
    }
  fi
  if [ "$LOCAL_DISPLAY" = "1" ]; then
    DISPLAY_ID="$(wait_for_game_display)" || {
      echo "[display] virtual display unavailable; refusing physical launch"
      return 1
    }
  else
    DISPLAY_ID="$(game_display_id)"
  fi
  if [ -n "$DISPLAY_ID" ]; then
    run_as_shell \
      "am start --display $DISPLAY_ID -n $PKG/$GAME_ACTIVITY" >/dev/null 2>&1
  else
    run_as_shell \
      "am start -n $PKG/$GAME_ACTIVITY" >/dev/null 2>&1
  fi
}

game_keyevent() {
  [ "${POPUP_RECOVERY_ENABLED:-0}" != 1 ] || return 0
  scan_can_run || return 2
  # ENTER/DPAD on a healthy Unity scene can activate a focused quest control.
  [ "${VISUAL_RECOVERY_ENABLED:-0}" != "1" ] || return 0
  KEY_NAME="$1"
  DISPLAY_ID="$(game_display_id)"
  if [ "$LOCAL_DISPLAY" = "1" ] && [ -z "$DISPLAY_ID" ]; then
    echo "[display] virtual display unavailable; refusing physical keyevent"
    return 1
  fi
  if [ -n "$DISPLAY_ID" ]; then
    run_as_shell \
      "input -d $DISPLAY_ID keyevent $KEY_NAME" >/dev/null 2>&1
  else
    run_as_shell \
      "input keyevent $KEY_NAME" >/dev/null 2>&1
  fi
}

game_tap() {
  if [ "${POPUP_RECOVERY_ENABLED:-0}" = 1 ] && [ "${POPUP_INPUT_ALLOWED:-0}" != 1 ]; then return 0; fi
  scan_can_run || return 2
  TAP_X="$1"
  TAP_Y="$2"
  [ "$TAP_X" -gt 0 ] 2>/dev/null || return 1
  [ "$TAP_Y" -gt 0 ] 2>/dev/null || return 1
  DISPLAY_ID="$(game_display_id)"
  if [ "$LOCAL_DISPLAY" = "1" ] && [ -z "$DISPLAY_ID" ]; then
    echo "[display] virtual display unavailable; refusing physical tap"
    return 1
  fi
  if [ -n "$DISPLAY_ID" ]; then
    run_as_shell "input -d $DISPLAY_ID tap $TAP_X $TAP_Y" \
      >/dev/null 2>&1
  else
    run_as_shell "input tap $TAP_X $TAP_Y" >/dev/null 2>&1
  fi
}

game_swipe() {
  if [ "${POPUP_RECOVERY_ENABLED:-0}" = 1 ] && [ "${POPUP_INPUT_ALLOWED:-0}" != 1 ]; then return 0; fi
  scan_can_run || return 2
  SWIPE_X1="$1"
  SWIPE_Y1="$2"
  SWIPE_X2="$3"
  SWIPE_Y2="$4"
  case "$SWIPE_X1,$SWIPE_Y1,$SWIPE_X2,$SWIPE_Y2" in
    *[!0-9,]*|0,*|*,0,*) return 1 ;;
  esac
  if [ "$LOCAL_DISPLAY" = "1" ]; then
    DISPLAY_ID="$(game_display_id)" || {
      echo "[display] virtual display unavailable; refusing physical swipe"
      return 1
    }
  else
    DISPLAY_ID=""
  fi
  if [ -n "$DISPLAY_ID" ]; then
    run_as_shell "input -d $DISPLAY_ID swipe $SWIPE_X1 $SWIPE_Y1 $SWIPE_X2 $SWIPE_Y2 450" >/dev/null 2>&1
  else
    run_as_shell "input swipe $SWIPE_X1 $SWIPE_Y1 $SWIPE_X2 $SWIPE_Y2 450" >/dev/null 2>&1
  fi
}

# Opt-in physical-dashboard navigation, calibrated on the device.  In 153,
# the map page is reached by moving the finger from right to left.
enter_map_view() {
  if [ "${MAP_ENTRY_MODE:-tap}" = "swipe" ]; then
    game_swipe "${MAP_ENTRY_START_X:-0}" "${MAP_ENTRY_Y:-0}" \
      "${MAP_ENTRY_END_X:-0}" "${MAP_ENTRY_Y:-0}"
  else
    game_tap "$MAP_VIEW_TAP_X" "$MAP_VIEW_TAP_Y"
  fi
}

# 2026-08-20 現場測試教訓，記在這裡因為它決定了下面 wait_for_map_refresh
# fallback 分支的寫法，不是只是背景知識：
# 1) 固定座標點擊「不是」無害的 no-op——這款遊戲不同畫面的底部/中段功能列
#    常常共用相近的 Y 座標（地圖畫面右側捷徑欄、事件頁籤列、首頁儀表板的
#    「完成N場探險」進度條都落在同一段 Y 範圍），畫面跟預期不同時點擊會
#    誤觸別的畫面上真實存在的功能鍵，而不是點在空白處——包括既有、已在
#    正式機隊沿用的 STARTUP_WARNING_Y/STARTUP_CONTINUE_Y 座標，實測也曾誤
#    觸「完成N場探險」進度條、被帶去活動頁面。
# 2) KEYCODE_BACK 不是通用安全牌：從地圖畫面按 BACK 會回到首頁儀表板，但
#    從儀表板（沒有更上層畫面可退）按 BACK 會把遊戲整個切到背景、跳出到
#    桌面或其他 App——比任何誤觸都更糟（掃描完全停擺，需要人工切回遊戲），
#    因此完全不用 KEYCODE_BACK。
# 3) 因為每次點擊都有誤觸風險，「重複掃描、期待某輪會對」的設計是在放大
#    風險而不是收斂——所以下面沿用原本的寫法：每個座標只在固定的一個時間
#    點各點一次，不是每 20 秒重複整輪。這跟既有 STARTUP_* 三個座標的風險
#    profile 一致，沒有讓情況變得更糟，只是多涵蓋了新發現的兩種畫面。
#
# 每日跨零點第一次啟動才會出現的步數回顧（計數動畫可長達 60-90 秒）、心情
# 打卡、分享卡，目前**刻意不**自動點擊收斂——這三個畫面的按鈕座標跟地圖/
# 儀表板真實功能鍵重疊的風險最高，且只影響「跨日後第一個掃描點」，讓
# QUERY_ONLY_RESTART_STREAK 用既有的冷重啟迴圈多重試幾次去等它自然過去，
# 比冒著誤觸或跳出遊戲的風險更安全。座標留在 config.example 供手動調整或
# 未來設計出更安全的偵測方式後再啟用。

game_is_resumed() {
  run_as_shell "dumpsys activity activities" 2>/dev/null |
    grep -E 'topResumedActivity|ResumedActivity:' |
    grep -q "$PKG"
}

game_is_on_display() {
  EXPECTED_DISPLAY_ID="$1"
  case "$EXPECTED_DISPLAY_ID" in ''|*[!0-9]*) return 1 ;; esac
  run_as_shell "am stack list" 2>/dev/null |
    awk -v wanted="$EXPECTED_DISPLAY_ID" -v package="$PKG" '
      /RootTask id=/ {
        on_display = index($0, "displayId=" wanted " ") > 0 ||
          $0 ~ ("displayId=" wanted "$")
      }
      on_display && index($0, package) > 0 { found = 1 }
      END { exit(found ? 0 : 1) }
    '
}

ensure_game_running() {
  scan_can_run || return 2
  GUARD_COLD_START=0
  if [ "$LOCAL_DISPLAY" = "1" ]; then
    EXPECTED_DISPLAY_ID="$(wait_for_game_display)" || {
      echo "[display] virtual display unavailable; game cannot be verified"
      return 1
    }
    if pidof "$PKG" >/dev/null 2>&1 &&
        ! game_is_on_display "$EXPECTED_DISPLAY_ID"; then
      echo "[display] game is on the wrong display; recreating on id=$EXPECTED_DISPLAY_ID"
      run_as_shell "am force-stop $PKG" >/dev/null 2>&1
      sleep 2
    fi
  fi
  if ! pidof "$PKG" >/dev/null 2>&1; then
    launch_game || return 1
    if [ "${SCAN_RECOVERY_ENABLED:-0}" = 1 ]; then
      scan_recovery_started || return 1
      scan_recovery_wait_native || return $?
    else
      guarded_startup_wait 25 || return 2
    fi
    if [ "$POWER_GUARD_ENABLED" = "1" ]; then
      GUARD_COLD_START=1
      QUERY_ONLY_STREAK=0
    fi
  elif ! game_is_resumed; then
    launch_game || return 1
    guarded_startup_wait 8 || return 2
  fi
  # Android 9 can report the Unity activity as resumed while the game still
  # displays a touch-only startup or speed-warning overlay. These are harmless
  # no-ops on the live map and make every scan point self-healing after a
  # reboot/session restart.
  game_keyevent KEYCODE_ENTER || true
  game_keyevent KEYCODE_DPAD_CENTER || true
  if [ "$GUARD_COLD_START" = "1" ]; then
    # Cooling force-stops Unity. A new game starts on the dashboard, where map
    # queries succeed but mushroom object hooks do not. Re-enter the map once
    # using this device's already configured compass; do not inherit the old
    # query-only streak and wait up to twelve points before attempting recovery.
    echo "[power] cold-start recovery: open map using configured compass"
    if [ "${VISUAL_RECOVERY_ENABLED:-0}" = "1" ]; then visual_recover; else enter_map_view || true; fi
    guarded_startup_wait 3 || return 2
  fi
}

number_or_zero() {
  case "$1" in ''|*[!0-9]*) echo 0 ;; *) echo "$1" ;; esac
}

file_size() {
  SIZE_NOW="$(stat -c %s "$TSV" 2>/dev/null)"
  number_or_zero "$SIZE_NOW"
}

scan_snapshot() {
  # One fixed byte prefix for both counters. Never count a later append in rows
  # while reporting an earlier byte size, or include an unterminated record.
  SNAPSHOT_LIMIT="$(stat -c %s "$TSV" 2>/dev/null)"
  case "$SNAPSHOT_LIMIT" in ''|*[!0-9]*) return 1 ;; esac
  SNAPSHOT_FILE="$MODDIR/scan.snapshot.$$"
  (umask 077; head -c "$SNAPSHOT_LIMIT" "$TSV" >"$SNAPSHOT_FILE") || return 1
  SNAPSHOT_COPIED="$(wc -c <"$SNAPSHOT_FILE" | tr -d ' ')"
  if [ "$SNAPSHOT_COPIED" != "$SNAPSHOT_LIMIT" ]; then rm -f "$SNAPSHOT_FILE"; return 1; fi
  SNAPSHOT_LINES="$(wc -l <"$SNAPSHOT_FILE" | tr -d ' ')"
  LC_ALL=C awk -v complete="$SNAPSHOT_LINES" -F '\t' 'NR<=complete { bytes+=length($0)+1; if (($7+0==3 || $7+0==4)) rows++ } END { print bytes+0,rows+0 }' "$SNAPSHOT_FILE"
  SNAPSHOT_RESULT=$?
  rm -f "$SNAPSHOT_FILE"
  return "$SNAPSHOT_RESULT"
}

useful_line_count() {
  # TSV 第 7 欄是蘑菇等級；Fleet 只統計大菇3與巨菇4，避免小菇／一般菇
  # 觸發「有擷取」判定或灌入每個 target 的 captured rows。
  LINES_NOW="$(awk -F '\t' '($7 + 0 == 3 || $7 + 0 == 4) { count++ } END { print count + 0 }' "$TSV" 2>/dev/null)"
  LINES_NOW="$(echo "$LINES_NOW" | tr -d ' ')"
  number_or_zero "$LINES_NOW"
}

scan_control() {
  # Control polling is advisory during dwell/refresh waits. Keep its timeout
  # short so a slow control endpoint cannot stretch a bounded map refresh into
  # several minutes. Empty/error responses fail open; lease validation still
  # happens on the normal task and ACK requests.
  TELEMETRY_PENDING="$(pending_upload_bytes)"
  if [ -n "$CURL_DNS_SERVERS" ]; then
    printf 'Authorization: Bearer %s\n' "$TOKEN" |
    "$CURL_BIN" -fsS --dns-servers "$CURL_DNS_SERVERS" --connect-timeout 3 --max-time 5 \
      -H @- \
      -H "X-Agent-Id: $AGENT_ID" -H "X-Agent-Pending-Bytes: $TELEMETRY_PENDING" \
      -H "X-Agent-Version: $AGENT_VERSION" \
      -H "X-Game-Version: $GAME_VERSION" \
      -H "X-Module-Version: $MODULE_VERSION" \
      -H "X-Agent-Cooling-Handoff: ${1:-}" \
      "$SERVER_URL/api/agent/v2/control?job_id=$SCAN_JOB_ID&target_id=$SCAN_TARGET_ID&lease=$SCAN_LEASE" \
      2>/dev/null
    return
  fi
  printf 'Authorization: Bearer %s\n' "$TOKEN" |
  "$CURL_BIN" -fsS --connect-timeout 3 --max-time 5 \
    -H @- \
    -H "X-Agent-Id: $AGENT_ID" -H "X-Agent-Pending-Bytes: $TELEMETRY_PENDING" \
    -H "X-Agent-Version: $AGENT_VERSION" \
    -H "X-Game-Version: $GAME_VERSION" \
    -H "X-Module-Version: $MODULE_VERSION" \
    -H "X-Agent-Cooling-Handoff: ${1:-}" \
    "$SERVER_URL/api/agent/v2/control?job_id=$SCAN_JOB_ID&target_id=$SCAN_TARGET_ID&lease=$SCAN_LEASE" \
    2>/dev/null
}

interruptible_wait() {
  WAIT_LEFT="$(number_or_zero "$1")"
  WAIT_JOB="$2"
  while [ "$WAIT_LEFT" -gt 0 ]; do
    scan_can_run || return 2
    WAIT_STEP=5
    [ "$WAIT_LEFT" -lt 5 ] && WAIT_STEP="$WAIT_LEFT"
    sleep "$WAIT_STEP"
    WAIT_LEFT=$((WAIT_LEFT - WAIT_STEP))
    CONTROL="$(scan_control)"
    case "$CONTROL" in
      pause|stop) return 2 ;;
    esac
  done
  scan_can_run || return 2
  return 0
}

refresh_marker_matches() {
  MARKER_FILE="$1"
  EXPECTED_TOKEN="$2"
  [ -s "$MARKER_FILE" ] || return 1
  MARKER_TOKEN="$(cut -f1 "$MARKER_FILE" 2>/dev/null)"
  [ "$MARKER_TOKEN" = "$EXPECTED_TOKEN" ]
}

reapply_active_target() {
  # Keep the coordinate exactly unchanged; only a fresh, shell-safe token asks
  # the native LocationController to perform a new map fetch.
  CURRENT_TARGET="$(cat "$TELEPORT" 2>/dev/null)"
  IFS=, read -r REAPPLY_LAT REAPPLY_LNG REAPPLY_OLD_TOKEN <<EOF
$CURRENT_TARGET
EOF
  [ -n "$REAPPLY_LAT" ] && [ -n "$REAPPLY_LNG" ] || return 1
  REAPPLY_TOKEN="$(date +%s)"
  REAPPLY_VALUE="$REAPPLY_LAT,$REAPPLY_LNG,$REAPPLY_TOKEN"
  write_game_teleport "$REAPPLY_VALUE" || return 1
  [ "$(cat "$TELEPORT" 2>/dev/null)" = "$REAPPLY_VALUE" ] || return 1
  printf '%s\n' "$REAPPLY_TOKEN"
}

wait_for_map_refresh() {
  REFRESH_TOKEN="$1"
  REFRESH_JOB="$2"
  REFRESH_LEFT="$(number_or_zero "${3:-$MAP_REFRESH_TIMEOUT_SECONDS}")"
  REFRESH_PHASE="${4:-direct}"
  REFRESH_SOURCE=""
  REFRESH_TOTAL="$REFRESH_LEFT"
  QUERY_SEEN_AT=0
  while [ "$REFRESH_LEFT" -gt 0 ]; do
    scan_can_run || return 2
    if refresh_marker_matches "$SCAN_READY" "$REFRESH_TOKEN"; then
      REFRESH_SOURCE="object"
      echo "[scan] $REFRESH_PHASE refresh ready target=$REFRESH_TOKEN source=object"
      return 0
    fi
    if refresh_marker_matches "$QUERY_READY" "$REFRESH_TOKEN"; then
      [ "$QUERY_SEEN_AT" -eq 0 ] && QUERY_SEEN_AT="$REFRESH_LEFT"
      QUERY_AGE=$((QUERY_SEEN_AT - REFRESH_LEFT))
      if [ "$QUERY_AGE" -ge "$(number_or_zero "$MAP_REFRESH_SETTLE_SECONDS")" ]; then
        REFRESH_SOURCE="query"
        echo "[scan] $REFRESH_PHASE refresh ready target=$REFRESH_TOKEN source=query"
        return 0
      fi
    fi
    sleep 1
    REFRESH_LEFT=$((REFRESH_LEFT - 1))
    REFRESH_ELAPSED=$((REFRESH_TOTAL - REFRESH_LEFT))
    # Ordering matters here, and is not arbitrary — this loop exits the
    # instant a marker appears, so whichever action fires FIRST and actually
    # works is the only one that ends up mattering; anything scheduled later
    # never gets a chance to run. 2026-08-20 testing found:
    #  - A plain app-level restart (restart_game_for_scan, i.e. the common
    #    case here — not a full device reboot) reliably lands on the home
    #    dashboard directly, not on any dialog. MAP_VIEW_TAP alone from a
    #    freshly-landed dashboard reliably opens the live map — verified
    #    repeatedly on-device.
    #  - STARTUP_WARNING_Y/STARTUP_CONTINUE_Y were designed for the two
    #    touch-only screens that follow an actual device reboot (see
    #    service.sh); firing them against a plain dashboard with no dialog
    #    present can instead land on the dashboard's own quest-progress bar
    #    and wander into an unrelated challenges/events menu — a real,
    #    previously-undiagnosed risk that predates this file's changes
    #    tonight, not something introduced by MAP_VIEW_TAP.
    #  - KEYCODE_BACK is not used anywhere here: from the dashboard root
    #    (no parent screen left to pop) it can send the whole app to the
    #    background instead of closing anything, which is worse than any
    #    mis-tap and would stall scanning until a human switches back.
    # So: try the cheap, high-confidence recovery (MAP_VIEW_TAP) first. Only
    # once that has had a fair chance and still no marker showed up do we
    # fall through to the reboot-specific taps, on the chance this really is
    # a post-reboot dialog rather than a plain dashboard. Each coordinate
    # fires exactly once per fallback attempt (not on a repeating timer) —
    # repeating the same blind guess would only compound whichever mistake
    # it made the first time.
    if [ "${VISUAL_RECOVERY_ENABLED:-0}" = "1" ]; then
      if [ "$REFRESH_PHASE" = "fallback" ]; then
        case "$REFRESH_ELAPSED" in 8|20|30|42) visual_recover || true;; esac
      fi
    else
    if [ "$REFRESH_PHASE" = "fallback" ] && [ "$REFRESH_ELAPSED" -eq 8 ]; then
      if [ "${MAP_ENTRY_MODE:-tap}" = "swipe" ]; then
        # Do not acknowledge via keys first and then tap the same screen:
        # after dismissal the warning coordinate overlaps a dashboard quest.
        game_tap "$SPEED_WARNING_TAP_X" "$SPEED_WARNING_TAP_Y" || true
      else
      game_keyevent KEYCODE_ENTER
      game_keyevent KEYCODE_DPAD_CENTER
      if [ "${MAP_ENTRY_MODE:-tap}" != "swipe" ]; then
        game_swipe "$MAP_SHEET_COLLAPSE_START_X" "$MAP_SHEET_COLLAPSE_START_Y" \
          "$MAP_SHEET_COLLAPSE_END_X" "$MAP_SHEET_COLLAPSE_END_Y" || true
      fi
      enter_map_view || true
      fi
    fi
    if [ "$REFRESH_PHASE" = "fallback" ] && [ "$REFRESH_ELAPSED" -eq 12 ]; then
      if [ "${MAP_ENTRY_MODE:-tap}" = "swipe" ]; then
        enter_map_view || true
      else
        game_tap "$MAP_EXPLORE_TAP_X" "$MAP_EXPLORE_TAP_Y" || true
      fi
    fi
    if [ "$REFRESH_PHASE" = "fallback" ] && [ "$REFRESH_ELAPSED" -eq 20 ]; then
      [ "${MAP_ENTRY_MODE:-tap}" = "swipe" ] || game_tap "$SPEED_WARNING_TAP_X" "$SPEED_WARNING_TAP_Y" || true
      if [ "$MAP_STARTUP_TAPS_ENABLED" = "1" ]; then
        game_tap "$STARTUP_TAP_X" "$STARTUP_WARNING_Y" || true
        game_tap "$STARTUP_TAP_X" "$STARTUP_CONTINUE_Y" || true
      fi
    fi
    if [ "$REFRESH_PHASE" = "fallback" ] && [ "$REFRESH_ELAPSED" -eq 30 ]; then
      if [ "$MAP_STARTUP_TAPS_ENABLED" = "1" ]; then
        game_tap "$STARTUP_TAP_X" "$STARTUP_LOGIN_CONTINUE_Y" || true
      fi
      enter_map_view || true
    fi
    # A warning acknowledgement at 20s can reveal the dashboard only after the
    # earlier map-mode tap was blocked.  Open the actual map mode once more,
    # but only after the dashboard compass has had time to switch views.
    if [ "$REFRESH_PHASE" = "fallback" ] && [ "$REFRESH_ELAPSED" -eq 42 ]; then
      [ "${MAP_ENTRY_MODE:-tap}" = "swipe" ] || game_tap "$MAP_EXPLORE_TAP_X" "$MAP_EXPLORE_TAP_Y" || true
    fi
    fi
    # The 153 callback fires when a populated map consumes a fresh location.
    # Reapply only after the warning/dashboard/map sequence has completed;
    # doing it during startup can populate the map before its hook exists.
    if [ "$REFRESH_PHASE" = "fallback" ] && [ "$REFRESH_ELAPSED" -eq 48 ]; then
      REAPPLIED_TOKEN="$(reapply_active_target 2>/dev/null || true)"
      case "$REAPPLIED_TOKEN" in
        ''|*[!0-9]*) ;;
        *) REFRESH_TOKEN="$REAPPLIED_TOKEN"; echo "[scan] reapplied target after map recovery" ;;
      esac
    fi
    if [ $((REFRESH_LEFT % 10)) -eq 0 ]; then
      CONTROL="$(scan_control)"
      case "$CONTROL" in
        pause|stop) return 2 ;;
      esac
    fi
  done
  echo "[scan] $REFRESH_PHASE refresh timeout target=$REFRESH_TOKEN"
  return 1
}

restart_game_for_scan() {
  scan_can_run || return 2
  if [ "${SCAN_RECOVERY_ENABLED:-0}" = 1 ]; then
    scan_recovery_restart_allowed || return 1
  fi
  DIAG_RESTARTS=$(( ${DIAG_RESTARTS:-0} + 1 ))
  RESTART_JOB="$1"
  RESTART_TOKEN="$2"
  echo "[scan] no new rows, restarting game session at current GPS"
  run_as_shell "am force-stop $PKG" >/dev/null 2>&1
  sleep 2
  COLD_STOP_LEFT=15
  while pidof "$PKG" >/dev/null 2>&1 && [ "$COLD_STOP_LEFT" -gt 0 ]; do
    sleep 1
    COLD_STOP_LEFT=$((COLD_STOP_LEFT - 1))
  done
  if pidof "$PKG" >/dev/null 2>&1; then
    echo '[recovery] game did not stop; refusing to reuse process for cold restart'
    return 1
  fi
  prepare_mumu_code_cache || return 1
  if [ "$MAP_REFRESH_EXPERIMENT" = "1" ]; then
    rm -f "$SCAN_READY" "$QUERY_READY"
  fi
  launch_game || return 1
  if [ "${SCAN_RECOVERY_ENABLED:-0}" = 1 ]; then
    scan_recovery_started || return 1
    scan_recovery_wait_native || return $?
  fi
  if [ "$MAP_REFRESH_EXPERIMENT" = "1" ]; then
    WARMUP_SECONDS="$(number_or_zero "$MAP_HOOK_WARMUP_SECONDS")"
    if [ "$WARMUP_SECONDS" -gt 0 ] && [ "${SCAN_RECOVERY_ENABLED:-0}" != 1 ]; then
      echo "[scan] hook warmup ${WARMUP_SECONDS}s before fallback refresh"
      interruptible_wait "$WARMUP_SECONDS" "$RESTART_JOB" || return 2
    fi
    wait_for_map_refresh "$RESTART_TOKEN" "$RESTART_JOB" \
      "$MAP_REFRESH_FALLBACK_TIMEOUT_SECONDS" fallback || return $?
    sleep 1
  else
    interruptible_wait 25 "$RESTART_JOB" || return 2
    game_keyevent KEYCODE_ENTER
    game_keyevent KEYCODE_DPAD_CENTER
    interruptible_wait 5 "$RESTART_JOB" || return 2
  fi
  [ -n "$(pidof "$PKG" 2>/dev/null)" ]
}

send_scan_ack() {
  ACK_JOB="$1"
  ACK_TARGET="$2"
  ACK_LEASE="$3"
  ACK_ROWS="$4"
  ACK_BYTES="$5"
  ACK_OK="$6"
  ACK_EVIDENCE="${7:-}"
  auth_curl -X POST --data-binary '' \
    "$SERVER_URL/api/agent/v2/ack?job_id=$ACK_JOB&target_id=$ACK_TARGET&lease=$ACK_LEASE&ok=$ACK_OK&rows=$ACK_ROWS&bytes=$ACK_BYTES$ACK_EVIDENCE" \
    >/dev/null 2>&1
}

retry_scan_ack() {
  [ -s "$SCAN_PENDING" ] || return 0
  PENDING="$(cat "$SCAN_PENDING" 2>/dev/null)"
  OLD_IFS="$IFS"
  IFS="$(printf '\t')"
  set -- $PENDING
  IFS="$OLD_IFS"
  # Older six-column pending ACKs remain readable. New records also bind
  # the exact complete TSV end offset that must have an accepted upload first.
  PENDING_END="${7:-0}"
  case "$PENDING_END" in ''|*[!0-9]*) return 1 ;; esac
  if [ "$OFFSET" -lt "$PENDING_END" ]; then upload_new || true; fi
  # Frozen ACK accounting is still authoritative, but its optional empty-point
  # witness belongs to the original process sample. Never replay that witness
  # after a network failure/restart; a subsequent ordinary point can prove recovery.
  # Do not rewrite the durable pending record, prefix, lease, rows or bytes.
  RETRY_EVIDENCE="$(printf '%s' "${6:-}" | sed 's/&recovery_version=.*$//')"
  if [ "$OFFSET" -ge "$PENDING_END" ] && send_scan_ack "$1" "$2" "$3" "$4" "$5" 1 "$RETRY_EVIDENCE"; then
    rm -f "$SCAN_PENDING"
    echo "[scan] pending ACK completed job=$1 target=$2"
    return 0
  fi
  SCAN_JOB_ID="$1"
  SCAN_TARGET_ID="$2"
  SCAN_LEASE="$3"
  if [ "$(scan_control)" = "stop" ]; then
    rm -f "$SCAN_PENDING"
    echo "[scan] discarded pending ACK for stopped job=$1"
    return 0
  fi
  return 1
}

game_process_identity() {
  PROOF_PID="$(pidof "$PKG" 2>/dev/null)"
  case "$PROOF_PID" in ''|*[!0-9]*) return 1 ;; esac
  PROOF_START="$(sed 's/.*) //' "/proc/$PROOF_PID/stat" 2>/dev/null | awk '{print $20}')"
  case "$PROOF_START" in ''|*[!0-9]*) return 1 ;; esac
  printf '%s %s\n' "$PROOF_PID" "$PROOF_START"
}

empty_recovery_query() {
  # Only direct, stable-process object refreshes can attest an empty point.
  # A restart or any race/partial/pending evidence simply omits the extension.
  [ "$DIAG_SOURCE" = object ] && [ "$NEW_ROWS" = 0 ] && [ "$NEW_BYTES" = 0 ] || return 1
  [ ! -e "$SCAN_PENDING" ] && [ -n "$RECOVERY_BEFORE" ] || return 1
  RECOVERY_AFTER="$(game_process_identity)" || return 1
  [ "$RECOVERY_BEFORE" = "$RECOVERY_AFTER" ] || return 1
  set -- $RECOVERY_AFTER
  RECOVERY_PID=$1; RECOVERY_START=$2
  NATIVE_PROOF="$(cat "$APP_FILES/native.ready" 2>/dev/null)"
  [ "$NATIVE_PROOF" = "$RECOVERY_NATIVE_BEFORE" ] || return 1
  [ "$(printf '%s' "$NATIVE_PROOF" | cut -f1)" = "$RECOVERY_PID" ] || return 1
  MARKER_PROOF="$(cat "$SCAN_READY" 2>/dev/null)"
  [ "$(printf '%s' "$MARKER_PROOF" | cut -f1)" = "$REFRESH_TOKEN" ] || return 1
  [ "$(printf '%s' "$MARKER_PROOF" | cut -f2)" = object ] || return 1
  OBJECT_AT="$(printf '%s' "$MARKER_PROOF" | cut -f5)"
  case "$OBJECT_AT" in ''|*[!0-9]*) return 1 ;; esac
  [ "$OBJECT_AT" -ge "$TASK_STARTED_AT" ] || return 1
  [ "$BEFORE_SIZE" = "$AFTER_SIZE" ] && [ "$OFFSET" = "$AFTER_SIZE" ] || return 1
  [ "$(pending_upload_bytes)" = 0 ] || return 1
  FINAL_SNAPSHOT="$(scan_snapshot)" || return 1
  set -- $FINAL_SNAPSHOT
  [ "$1" = "$AFTER_SIZE" ] || return 1
  [ "$NATIVE_PROOF" = "$(cat "$APP_FILES/native.ready" 2>/dev/null)" ] || return 1
  [ "$MARKER_PROOF" = "$(cat "$SCAN_READY" 2>/dev/null)" ] || return 1
  [ "$RECOVERY_AFTER" = "$(game_process_identity)" ] || return 1
  [ "$(pending_upload_bytes)" = 0 ] || return 1
  printf '&recovery_version=1&game_pid=%s&native_pid=%s&pid_before=%s&process_start=%s&start_before=%s&scan_started_s=%s&object_at_s=%s&sampled_at_s=%s&object_token=%s&prefix_start=%s&prefix_end=%s&accepted_offset=%s&pending_bytes=0&pending_acks=0' \
    "$RECOVERY_PID" "$RECOVERY_PID" "$RECOVERY_PID" "$RECOVERY_START" "$RECOVERY_START" \
    "$TASK_STARTED_AT" "$OBJECT_AT" "$(date +%s)" "$REFRESH_TOKEN" "$BEFORE_SIZE" "$AFTER_SIZE" "$OFFSET"
}

# POI receipt v1. Only opted-in rechecks supply a fifteenth column.
# Publish before teleporting, without exposing the lease or auth material.
prepare_poi_target() {
  case "$TASK_POI_HEX" in ''|*[!0-9a-f]*) return 1 ;; esac
  [ "${#TASK_POI_HEX}" -le 254 ] && [ "$((${#TASK_POI_HEX} % 2))" = 0 ] || return 1
  [ "$TASK_TARGET_ID" -gt 0 ] && [ "$TASK_TARGET_ID" -le 99999999 ] || return 1
  [ "${#REFRESH_TOKEN}" = 18 ] && [ -n "$RECOVERY_BEFORE" ] || return 1
  [ -d "$APP_FILES" ] && [ ! -L "$APP_FILES" ] || return 1
  POI_OWNER="$(stat -c %u "$APP_FILES" 2>/dev/null)" || return 1
  case "$POI_OWNER" in ''|*[!0-9]*) return 1 ;; esac
  [ "$POI_OWNER" -ge 10000 ] || return 1
  rm -f "$APP_FILES/poi.ready" "$APP_FILES/poi.target" || return 1
  (umask 077; set -C; printf '%s\t%s\n' "$REFRESH_TOKEN" "$TASK_POI_HEX" >"$APP_FILES/poi.target") || return 1
  chown "$POI_OWNER" "$APP_FILES/poi.target" || return 1
  [ -f "$APP_FILES/poi.target" ] && [ ! -L "$APP_FILES/poi.target" ]
}

poi_receipt_query() {
  [ "$DIAG_SOURCE" = object ] && [ "$REFRESH_OK" = 1 ] && [ "$DIAG_RESTARTS" = 0 ] || return 1
  [ ! -e "$SCAN_PENDING" ] && [ -n "$RECOVERY_BEFORE" ] || return 1
  [ "$RECOVERY_BEFORE" = "$(game_process_identity)" ] || return 1
  POI_PID="${RECOVERY_BEFORE%% *}"
  [ "$RECOVERY_NATIVE_BEFORE" = "$(printf '%s\t159.5' "$POI_PID")" ] || return 1
  POI_READY="$APP_FILES/poi.ready"
  for POI_FILE in "$POI_READY" "$SCAN_READY" "$APP_FILES/poi.target" "$APP_FILES/native.ready"; do
    [ -f "$POI_FILE" ] && [ ! -L "$POI_FILE" ] || return 1
  done
  [ "$(cat "$APP_FILES/poi.target")" = "$(printf '%s\t%s' "$REFRESH_TOKEN" "$TASK_POI_HEX")" ] || return 1
  # String prefixes avoid loss of precision on 18-digit tokens and numeric IDs.
  POI_SAMPLE="$(awk -F '\t' -v token="$REFRESH_TOKEN" -v target="$TASK_TARGET_ID" \
    -v hex="$TASK_POI_HEX" -v pid="$POI_PID" -v started="$TASK_STARTED_AT" -v now="$(date +%s)" '
    BEGIN {
      stamp = substr(token,1,10)
      if (length(token)!=18 || token !~ /^[0-9]+$/ || target<1 || target>99999999 ||
          "x" substr(token,11) != "x" sprintf("%08d",target) || stamp+0<started || stamp+0>now ||
          now-stamp>180 || hex !~ /^[0-9a-f]+$/ || length(hex)>254 || length(hex)%2) exit 1
    }
    FNR!=1 {exit 1}
    NF!=5 || "x" $1 != "x" token {exit 1}
    NR==1 {if ($2!="object" || $5 !~ /^[0-9]+$/ || $5+0<stamp || $5+0>now) exit 1; object=$5}
    NR==2 {
      if ("x" $2 != "x" hex || $3 !~ /^[01234]$/ || $4 !~ /^[0-9]+$/ ||
          $4+0<object || $4+0>now || "x" $5 != "x" pid) exit 1
      print $3, $4
    }
    END {if (NR!=2) exit 1}
  ' "$SCAN_READY" "$POI_READY" 2>/dev/null)" || return 1
  set -- $POI_SAMPLE
  [ "$#" = 2 ] || return 1
  case "$1" in 3|4) [ "$NEW_ROWS" -gt 0 ] && [ "$NEW_BYTES" -gt 0 ] || return 1 ;; esac
  [ "$RECOVERY_NATIVE_BEFORE" = "$(cat "$APP_FILES/native.ready")" ] || return 1
  [ "$RECOVERY_BEFORE" = "$(game_process_identity)" ] || return 1
  [ "$(cat "$POI_READY" 2>/dev/null)" = "$(printf '%s\t%s\t%s\t%s\t%s' "$REFRESH_TOKEN" "$TASK_POI_HEX" "$1" "$2" "$POI_PID")" ] || return 1
  if [ "$1" = 0 ]; then
    # Conflicting valid levels. This can only veto a confirmation.
    printf '&poi_receipt=1&poi_level=0'
    return
  fi
  [ "$OFFSET" = "$AFTER_SIZE" ] && [ "$(pending_upload_bytes)" = 0 ] || return 1
  printf '&poi_receipt=1&poi_id_hex=%s&poi_level=%s&poi_at=%s&poi_token=%s' \
    "$TASK_POI_HEX" "$1" "$2" "$REFRESH_TOKEN"
}

execute_scan_task() {
  JOB_ID="$1"
  TASK_TARGET_ID="$2"
  TASK_INDEX="$3"
  TASK_TOTAL="$4"
  TASK_LAT="$5"
  TASK_LNG="$6"
  TASK_DWELL="$7"
  TASK_DELAY="$8"
  TASK_COOLDOWN="$9"
  shift 9
  TASK_CYCLE="$1"
  TASK_LEASE="$2"
  TASK_COUNTRY="$3"
  TASK_CITY="$4"
  TASK_POI_HEX="${5:-}"
  [ "$TASK_COUNTRY" = "-" ] && TASK_COUNTRY=""
  SCAN_JOB_ID="$JOB_ID"
  SCAN_TARGET_ID="$TASK_TARGET_ID"
  SCAN_LEASE="$TASK_LEASE"
  PG_CLAIM_BASE=""
  if [ "${POWER_GUARD_ENABLED:-0}" = 1 ] && [ "$(pending_upload_bytes)" = 0 ]; then
    PG_CLAIM_BASE="$OFFSET"
  fi
  TASK_STARTED_AT="$(date +%s)"
  DIAG_UPLOAD_FAILURES=0
  DIAG_RESTARTS=0
  REFRESH_SOURCE=unknown

  if refresh_local_pause; then
    echo "[scan] local pause requested before point=$TASK_INDEX"
    return
  fi
  scan_can_run || return
  if ! set_system_gps "$TASK_LAT" "$TASK_LNG"; then
    echo "[scan] system GPS write failed job=$JOB_ID point=$TASK_INDEX"
    send_scan_ack "$JOB_ID" "$TASK_TARGET_ID" "$TASK_LEASE" 0 0 0
    return
  fi
  if ! ensure_game_running; then
    # Cooling/manual interruption is neither a completed point nor a failure
    # attempt. Keep the lease so the cloud can return this point after recovery.
    scan_can_run || return
    echo "[scan] game unavailable on configured display job=$JOB_ID point=$TASK_INDEX"
    send_scan_ack "$JOB_ID" "$TASK_TARGET_ID" "$TASK_LEASE" 0 0 0
    return
  fi
  scan_can_run || return
  SAMPLE="$(scan_snapshot)" || return
  set -- $SAMPLE
  BEFORE_SIZE="$1"; BEFORE_LINES="$2"
  RECOVERY_BEFORE="$(game_process_identity)" || RECOVERY_BEFORE=""
  RECOVERY_NATIVE_BEFORE="$(cat "$APP_FILES/native.ready" 2>/dev/null)" || RECOVERY_NATIVE_BEFORE=""
  if [ "$MAP_REFRESH_EXPERIMENT" = "1" ] && [ "$TASK_COOLDOWN" -gt 0 ]; then
    echo "[scan] cross-city cooldown ${TASK_COOLDOWN}s before direct refresh"
    interruptible_wait "$TASK_COOLDOWN" "$JOB_ID" || return
    TASK_COOLDOWN=0
  fi
  TELEPORT_VALUE="$TASK_LAT,$TASK_LNG"
  if [ "$MAP_REFRESH_EXPERIMENT" = "1" ]; then
    # A lease retry may receive the same target and coordinates. Use a fresh
    # per-attempt token so the native watcher reapplies GPS and emits new markers.
    if [ "$TASK_TARGET_ID" -le 99999999 ]; then
      REFRESH_TOKEN="$(date +%s)$(printf '%08d' "$TASK_TARGET_ID")"
    else
      # Preserve the existing numeric native-token range for larger future IDs.
      # Such IDs omit empty-recovery proof until a wider contract is reviewed.
      REFRESH_TOKEN="$(date +%s)$(printf '%05d' $((TASK_TARGET_ID % 100000)))"
    fi
    TELEPORT_VALUE="$TASK_LAT,$TASK_LNG,$REFRESH_TOKEN"
    if [ -n "$TASK_POI_HEX" ]; then
      prepare_poi_target || TASK_POI_HEX=""
    fi
  fi
  if [ "$MAP_REFRESH_EXPERIMENT" = "1" ]; then
    rm -f "$SCAN_READY" "$QUERY_READY"
  fi
  scan_can_run || return
  if ! write_game_teleport "$TELEPORT_VALUE" ||
     [ "$(cat "$TELEPORT" 2>/dev/null)" != "$TELEPORT_VALUE" ]; then
    echo "[scan] GPS write failed job=$JOB_ID point=$TASK_INDEX"
    send_scan_ack "$JOB_ID" "$TASK_TARGET_ID" "$TASK_LEASE" 0 0 0
    return
  fi
  echo "[scan] $TASK_COUNTRY-$TASK_CITY $((TASK_INDEX + 1))/$TASK_TOTAL GPS=$TASK_LAT,$TASK_LNG"
  sleep 1
  game_keyevent KEYCODE_ENTER
  game_keyevent KEYCODE_DPAD_CENTER
  if [ "$TASK_COOLDOWN" -gt 0 ]; then
    echo "[scan] cross-city cooldown ${TASK_COOLDOWN}s"
    interruptible_wait "$TASK_COOLDOWN" "$JOB_ID" || return
  fi
  REFRESH_OK=0
  DIAG_REFRESH_START="$(date +%s)"
  if [ "$MAP_REFRESH_EXPERIMENT" = "1" ]; then
    wait_for_map_refresh "$REFRESH_TOKEN" "$JOB_ID" \
      "$MAP_REFRESH_TIMEOUT_SECONDS" direct
    REFRESH_RESULT=$?
    [ "$REFRESH_RESULT" -eq 2 ] && return
    [ "$REFRESH_RESULT" -eq 0 ] && REFRESH_OK=1
  else
    interruptible_wait "$TASK_DWELL" "$JOB_ID" || return
  fi
  DIAG_REFRESH_MS=$(( ($(date +%s) - DIAG_REFRESH_START) * 1000 ))
  upload_new
  SAMPLE="$(scan_snapshot)" || return
  set -- $SAMPLE
  AFTER_SIZE="$1"; AFTER_LINES="$2"
  NEW_BYTES=$((AFTER_SIZE - BEFORE_SIZE))
  NEW_ROWS=$((AFTER_LINES - BEFORE_LINES))
  [ "$NEW_BYTES" -lt 0 ] && NEW_BYTES=0
  [ "$NEW_ROWS" -lt 0 ] && NEW_ROWS=0
  if [ "$MAP_REFRESH_EXPERIMENT" = "1" ] && [ "$REFRESH_OK" -eq 1 ]; then
    if [ "$REFRESH_SOURCE" = "query" ] && [ "$NEW_ROWS" -eq 0 ]; then
      QUERY_ONLY_STREAK=$((QUERY_ONLY_STREAK + 1))
      echo "[scan] query-only empty streak=$QUERY_ONLY_STREAK/$QUERY_ONLY_RESTART_STREAK"
      # A map-query response proves that the GPS override and backend round trip
      # worked, but it does *not* prove that the live map is visible.  In 151.0
      # the speed/restricted-area acknowledgement can sit above the dashboard:
      # query callbacks still arrive there, while RegisterMapObject cannot run.
      # Do this bounded recovery on the first empty response instead of waiting
      # for twelve query-only points (which previously left an Agent idle for
      # several minutes behind one acknowledgement dialog).  The first tap
      # dismisses the known warning; the second opens the dashboard map.  Each
      # is made at most once per query-only streak, so it cannot become a blind
      # repeating tap loop on a different screen.
      if [ "${VISUAL_RECOVERY_ENABLED:-0}" = "1" ]; then
        [ "$QUERY_ONLY_STREAK" -lt 2 ] || visual_recover || true
      elif [ "$QUERY_ONLY_STREAK" -eq 1 ]; then
        echo "[scan] query-only recovery: dismiss warning and open map"
        game_tap "$SPEED_WARNING_TAP_X" "$SPEED_WARNING_TAP_Y" || true
        interruptible_wait 1 "$JOB_ID" || return
        enter_map_view || true
      fi
      if [ "$QUERY_ONLY_STREAK" -ge "$(number_or_zero "$QUERY_ONLY_RESTART_STREAK")" ]; then
        echo "[scan] query-only streak reached; cold restarting game at current GPS"
        if restart_game_for_scan "$JOB_ID" "$REFRESH_TOKEN"; then
          upload_new
          SAMPLE="$(scan_snapshot)" || return
          set -- $SAMPLE
          AFTER_SIZE="$1"; AFTER_LINES="$2"
          NEW_BYTES=$((AFTER_SIZE - BEFORE_SIZE))
          NEW_ROWS=$((AFTER_LINES - BEFORE_LINES))
          [ "$NEW_BYTES" -lt 0 ] && NEW_BYTES=0
          [ "$NEW_ROWS" -lt 0 ] && NEW_ROWS=0
          echo "[scan] query-only recovery captured rows=+$NEW_ROWS bytes=+$NEW_BYTES"
        else
          echo "[scan] query-only recovery restart failed or was interrupted"
        fi
        QUERY_ONLY_STREAK=0
      fi
    else
      QUERY_ONLY_STREAK=0
    fi
  fi
  if [ "$REFRESH_OK" -eq 1 ] || [ "$NEW_ROWS" -gt 0 ]; then
    REFRESH_FAILURE_STREAK=0
  else
    REFRESH_FAILURE_STREAK=$(( ${REFRESH_FAILURE_STREAK:-0} + 1 ))
  fi
  if [ "${VISUAL_RECOVERY_ENABLED:-0}" = "1" ] && [ "$REFRESH_FAILURE_STREAK" -eq 2 ]; then
    visual_recover || true
  fi
  # A marker timeout alone is not a dead game: empty/revisited areas can have
  # no new MapPoiBlocker registration. Require consecutive empty failures even
  # when visual recovery is disabled, and never restart after useful new rows.
  if [ "$MAP_REFRESH_EXPERIMENT" = "1" ] && [ "$REFRESH_OK" -eq 0 ] &&
     [ "$NEW_ROWS" -eq 0 ] && [ "$REFRESH_FAILURE_STREAK" -ge 3 ]; then
    REFRESH_FAILURE_STREAK=0
    echo "[scan] direct refresh unavailable; using cold restart fallback"
    if restart_game_for_scan "$JOB_ID" "$REFRESH_TOKEN"; then
      upload_new
      SAMPLE="$(scan_snapshot)" || return
      set -- $SAMPLE
      AFTER_SIZE="$1"; AFTER_LINES="$2"
      NEW_BYTES=$((AFTER_SIZE - BEFORE_SIZE))
      NEW_ROWS=$((AFTER_LINES - BEFORE_LINES))
      [ "$NEW_BYTES" -lt 0 ] && NEW_BYTES=0
      [ "$NEW_ROWS" -lt 0 ] && NEW_ROWS=0
      echo "[scan] fallback captured rows=+$NEW_ROWS bytes=+$NEW_BYTES"
      QUERY_ONLY_STREAK=0
    else
      echo "[scan] fallback restart failed or was interrupted"
    fi
  elif [ "$MAP_REFRESH_EXPERIMENT" != "1" ] && [ "$NEW_ROWS" -eq 0 ]; then
    if restart_game_for_scan "$JOB_ID" ""; then
      upload_new
      SAMPLE="$(scan_snapshot)" || return
      set -- $SAMPLE
      AFTER_SIZE="$1"; AFTER_LINES="$2"
      NEW_BYTES=$((AFTER_SIZE - BEFORE_SIZE))
      NEW_ROWS=$((AFTER_LINES - BEFORE_LINES))
      [ "$NEW_BYTES" -lt 0 ] && NEW_BYTES=0
      [ "$NEW_ROWS" -lt 0 ] && NEW_ROWS=0
      echo "[scan] recovery captured rows=+$NEW_ROWS bytes=+$NEW_BYTES"
    else
      echo "[scan] recovery restart failed or was interrupted"
    fi
  fi
  interruptible_wait "$TASK_DELAY" "$JOB_ID" || return
  scan_can_run || return
  # Map-object readiness can precede large/giant registrations. Include the
  # complete TSV prefix after the existing dwell, before freezing pending ACK.
  SAMPLE="$(scan_snapshot)" || return
  set -- $SAMPLE
  AFTER_SIZE="$1"; AFTER_LINES="$2"
  NEW_BYTES=$((AFTER_SIZE - BEFORE_SIZE))
  NEW_ROWS=$((AFTER_LINES - BEFORE_LINES))
  [ "$NEW_BYTES" -lt 0 ] && NEW_BYTES=0
  [ "$NEW_ROWS" -lt 0 ] && NEW_ROWS=0
  case "$REFRESH_SOURCE" in object|query) DIAG_SOURCE="$REFRESH_SOURCE" ;; *) DIAG_SOURCE=timeout ;; esac
  [ "$MAP_REFRESH_EXPERIMENT" = "1" ] || DIAG_SOURCE=legacy
  DIAG_SCAN_MS=$(( ($(date +%s) - TASK_STARTED_AT) * 1000 ))
  DIAG_QUERY="&evidence_version=1&refresh_source=$DIAG_SOURCE&scan_ms=$DIAG_SCAN_MS&refresh_ms=$DIAG_REFRESH_MS&restarts=$DIAG_RESTARTS&upload_failures=$DIAG_UPLOAD_FAILURES"
  upload_new || true
  RECOVERY_QUERY="$(empty_recovery_query)" || RECOVERY_QUERY=""
  DIAG_QUERY="$DIAG_QUERY$RECOVERY_QUERY"
  # Never replay a POI witness on pending ACK retry or after a restart.
  POI_QUERY=""
  if [ "$MAP_REFRESH_EXPERIMENT" = 1 ] && [ -n "$TASK_POI_HEX" ]; then
    POI_QUERY="$(poi_receipt_query)" || POI_QUERY=""
    if [ "$POI_QUERY" = '&poi_receipt=1&poi_level=0' ]; then
      # Preserve only the conflict veto, never an ID, positive or empty proof.
      DIAG_QUERY="${DIAG_QUERY%%&recovery_version=*}$POI_QUERY"
      POI_QUERY=""
    fi
  fi
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
    "$JOB_ID" "$TASK_TARGET_ID" "$TASK_LEASE" "$NEW_ROWS" "$NEW_BYTES" "$DIAG_QUERY" "$AFTER_SIZE" >"$SCAN_PENDING"
  if [ "$OFFSET" -ge "$AFTER_SIZE" ] && send_scan_ack "$JOB_ID" "$TASK_TARGET_ID" "$TASK_LEASE" "$NEW_ROWS" "$NEW_BYTES" 1 "$DIAG_QUERY$POI_QUERY"; then
    rm -f "$SCAN_PENDING"
    TASK_FINISHED_AT="$(date +%s)"
    TASK_ELAPSED=$((TASK_FINISHED_AT - TASK_STARTED_AT))
    if [ "$MAP_REFRESH_EXPERIMENT" = "1" ]; then
      [ "$REFRESH_OK" -eq 1 ] && TASK_MODE="direct" || TASK_MODE="fallback"
    else
      TASK_MODE="legacy"
    fi
    echo "[scan] completed point=$((TASK_INDEX + 1)) rows=+$NEW_ROWS bytes=+$NEW_BYTES mode=$TASK_MODE elapsed=${TASK_ELAPSED}s job=$JOB_ID target=$TASK_TARGET_ID source=$DIAG_SOURCE"
  else
    echo "[scan] ACK pending job=$JOB_ID point=$TASK_INDEX"
  fi
}

execute_command() {
  scan_can_run || return
  seq="$1"
  op="$2"
  a="$3"
  b="$4"
  case "$op" in
    wait|'')
      return 0
      ;;
    reset)
      save_seq 0
      return 0
      ;;
    teleport)
      if write_game_teleport "$a,$b" && [ "$(cat "$TELEPORT" 2>/dev/null)" = "$a,$b" ]; then
        if ensure_game_running; then
          ack "$seq" 1 "$a" "$b"
        else
          ack "$seq" 0 "" ""
        fi
      else
        ack "$seq" 0 "" ""
      fi
      ;;
    confirm)
      if game_keyevent KEYCODE_ENTER && game_keyevent KEYCODE_DPAD_CENTER; then
        ack "$seq" 1 "" ""
      else
        ack "$seq" 0 "" ""
      fi
      ;;
    restart)
      OLD_PID="$(pidof "$PKG" 2>/dev/null)"
      run_as_shell "am force-stop $PKG"
      sleep 2
      if ! launch_game; then
        ack "$seq" 0 "" ""
        return 0
      fi
      guarded_startup_wait 25 || return
      game_keyevent KEYCODE_ENTER
      game_keyevent KEYCODE_DPAD_CENTER
      guarded_startup_wait 5 || return
      NEW_PID="$(pidof "$PKG" 2>/dev/null)"
      if [ -n "$NEW_PID" ] && [ "$NEW_PID" != "$OLD_PID" ]; then
        ack "$seq" 1 "" ""
      else
        echo "[agent] restart verification failed old=$OLD_PID new=$NEW_PID"
        ack "$seq" 0 "" ""
      fi
      ;;
    sync)
      save_offset 0
      if upload_new; then ack "$seq" 1 "" ""; else ack "$seq" 0 "" ""; fi
      ;;
    status)
      LOC="$(cat "$TELEPORT" 2>/dev/null)"
      LAT="${LOC%%,*}"
      LNG="${LOC#*,}"
      if [ -n "$LAT" ] && [ "$LNG" != "$LOC" ]; then
        ack "$seq" 1 "$LAT" "$LNG"
      else
        ack "$seq" 0 "" ""
      fi
      ;;
    *)
      echo "[agent] unknown command: $op"
      ack "$seq" 0 "" ""
      ;;
  esac
  save_seq "$seq"
}

SYSTEM_GPS_READY=0
LOCAL_PAUSE_LOGGED=0
echo "[agent] started id=$AGENT_ID agent=$AGENT_VERSION game=${GAME_VERSION:-unknown} module=$MODULE_VERSION server=$SERVER_URL"
while true; do
  refresh_game_version
  if refresh_local_pause; then
    PG_STABLE_AT=-1
    upload_new
    if [ "$LOCAL_PAUSE_LOGGED" -eq 0 ]; then
      if [ "$LOCAL_PAUSE_KIND" = "manual" ]; then
        echo "[agent] locally paused until manual resume"
      else
        echo "[agent] locally paused remaining=${LOCAL_PAUSE_REMAINING}s"
      fi
      LOCAL_PAUSE_LOGGED=1
    fi
    sleep "$POLL_SECONDS"
    continue
  fi
  if [ "$LOCAL_PAUSE_LOGGED" -eq 1 ]; then
    echo "[agent] local pause ended; resuming"
    LOCAL_PAUSE_LOGGED=0
  fi
  if ! scan_can_run; then
    [ "$POWER_GUARD_ENABLED" != "1" ] || power_guard_heartbeat
    sleep "$POLL_SECONDS"
    continue
  fi
  if [ "$SYSTEM_GPS_READY" != 1 ]; then
    if ! ensure_system_gps_provider; then
      echo '[gps] waiting for initialized GPS provider before claiming work'
      sleep "$POLL_SECONDS"
      continue
    fi
    SYSTEM_GPS_READY=1
  fi
  upload_new
  if [ "$AGENT_ID" = "primary" ] && [ "$LEGACY_COMMAND_ENABLED" = "1" ]; then
    COMMAND="$(auth_curl "$SERVER_URL/api/agent/command?since=$LAST_SEQ" 2>/dev/null)"
    if [ -n "$COMMAND" ]; then
      OLD_IFS="$IFS"
      IFS="$(printf '\t')"
      set -- $COMMAND
      IFS="$OLD_IFS"
      execute_command "$1" "$2" "$3" "$4"
    fi
  fi
  if retry_scan_ack; then
    TASK="$(auth_curl "$SERVER_URL/api/agent/v2/task?poi_receipt=1" 2>/dev/null)"
    if [ -n "$TASK" ]; then
      OLD_IFS="$IFS"
      IFS="$(printf '\t')"
      set -- $TASK
      IFS="$OLD_IFS"
      case "$2" in
        target)
          execute_scan_task "$1" "$3" "$4" "$5" "$6" "$7" "$8" "$9" \
            "${10}" "${11}" "${12}" "${13}" "${14}" "${15:-}"
          ;;
        pause|wait|'') ;;
        version-mismatch) echo "[scan] version mismatch: $3" ;;
        error) echo "[scan] cloud scan plan error job=$1" ;;
      esac
    fi
  fi
  sleep "$POLL_SECONDS"
done
