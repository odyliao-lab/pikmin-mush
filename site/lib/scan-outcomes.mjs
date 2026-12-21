// Zero appended TSV rows do not prove an empty map or even a successful hook.
const isReportTarget = t => ['candidate','candidate-giant'].includes(t.verification_kind);

// The extra column is opt-in. The same byte representation is checked on ACK.
export function reportPoiHex(target) {
  const id = target.verification_mushroom_id;
  if (!isReportTarget(target) || typeof id !== 'string' || !/^[!-~]{1,127}$/.test(id)) return '';
  return Array.from(id, ch => ch.charCodeAt(0).toString(16).padStart(2,'0')).join('');
}

// Called only after the authenticated owner and the active lease have matched.
// Keep raw query data, POI hex and refresh tokens out of logs and history.
export function reportOutcome(target, input, now) {
  if (!isReportTarget(target)) return '';
  const ev = input.evidence;
  const p = input.poiFields;
  if (p?.size) {
    const one = k => p.getAll(k).length === 1 ? p.get(k) : '';
    const token = one('poi_token'), level = one('poi_level'), at = one('poi_at');
    const start = Number(token.slice(0,10)), observed = Number(at);
    const hex = reportPoiHex(target);
    if (one('poi_receipt') !== '1' || !hex || one('poi_id_hex') !== hex ||
        !/^[1-4]$/.test(level) || !/^\d{10}$/.test(at) || !/^\d{18}$/.test(token) ||
        token.slice(10) !== String(target.id).padStart(8,'0') ||
        !(target.leased_at > 0 && now >= target.leased_at && now <= target.lease_expires_at &&
          start >= Math.floor(target.leased_at/1000) && observed >= start &&
          observed <= Math.floor(now/1000) && observed-start <= 180 && now-observed*1000 <= 181000) ||
        !input.ok || ev?.version !== 1 || ev.refresh_source !== 'object' || ev.restarts !== 0)
      return 'evidence_conflict';
    return 'poi1/' + level + '/' + at;
  }
  if (ev?.upload_failures > 0 || (!input.ok && input.outcome === 'upload_failed')) return 'upload_failed';
  if (ev?.refresh_source === 'query') return 'query_only';
  if (ev?.refresh_source === 'timeout' || (!input.ok && input.outcome === 'refresh_timeout')) return 'refresh_timeout';
  return '';
}

export function classifyScanOutcome({ok,rows,outcome=""}) {
  if (!ok) return ["refresh_timeout","extraction_failed","upload_failed"].includes(outcome)
    ? outcome : "failed_unclassified";
  if (Number(rows)>0) return "captured";
  if (outcome === "duplicate" || outcome === "empty") return outcome;
  return "zero_unclassified";
}
export const SCAN_OUTCOME_LABELS = {
  captured:"已擷取資料", duplicate:"重複資料", empty:"已確認空點",
  zero_unclassified:"無新增行；尚不能判定空點或重複",
  refresh_timeout:"地圖刷新逾時", extraction_failed:"擷取失敗",
  upload_failed:"上傳失敗", failed_unclassified:"失敗原因未分類",
};
