// Controller-only report contract. Membership uses immutable server discovery,
// not the mutable public-map first_seen or game challenge start timestamp.
export const REPORT_CANDIDATES_SQL = `WITH recent AS MATERIALIZED (
 SELECT key,location_id,start_ms,identity_confidence,first_recorded_at FROM mushroom_challenges
 WHERE first_recorded_at>=? AND first_recorded_at<? AND key>?
 ) SELECT c.key AS challenge_key,c.location_id AS id,
  c.start_ms,c.identity_confidence,c.first_recorded_at AS discovered_at,
  c.first_recorded_at AS first_seen,m.lat,m.lng,m.level,m.type,
  m.challenger_count,m.challenger_capacity,m.finish_ms,
  (SELECT CASE WHEN COUNT(*)<>1 OR COALESCE(t.completed_agent_id,h.completed_agent_id,'')<>o.agent_id
      OR o.received_at*1000 < COALESCE(t.leased_at,h.leased_at)
      OR o.received_at*1000 > COALESCE(t.completed_at,h.completed_at) THEN 'unknown'
    WHEN COALESCE(t.verification_kind,h.verification_kind)='' THEN 'ordinary'
    WHEN COALESCE(t.verification_mushroom_id,h.verification_mushroom_id)=c.location_id AND
         COALESCE(t.verification_kind,h.verification_kind) IN ('candidate','candidate-giant','giant-recheck')
      THEN 'verification' ELSE 'unknown' END
   FROM mushroom_observations o
   LEFT JOIN scan_targets t ON t.id=o.target_id
   LEFT JOIN scan_target_history h ON h.id=o.target_id AND t.id IS NULL
   WHERE o.challenge_key=c.key AND o.received_at=c.first_recorded_at) AS discovery_source
 FROM recent c JOIN mushrooms m ON m.id=c.location_id AND m.start_ms=c.start_ms
 WHERE m.level=? AND m.challenger_capacity>0 AND m.challenger_count>=0
   AND m.challenger_count<5 AND m.challenger_count<=m.challenger_capacity
   AND m.invalidated_at=0 AND m.giant_recheck_status<>'invalid'
   AND (m.finish_ms=0 OR m.finish_ms>?)
 ORDER BY c.key LIMIT 501`;

// A loop/region rotation can delete live targets. Archived leases and exact
// target-attributed observations still prove what was actually rechecked.
export const REPORT_EVIDENCE_SQL = `WITH targets AS (
 SELECT id,verification_mushroom_id,verification_kind,status,leased_at,completed_at,
        completed_agent_id,lat,lng,verification_result AS report_tag FROM scan_targets WHERE verification_batch=?
 UNION ALL
 SELECT h.id,h.verification_mushroom_id,h.verification_kind,h.status,h.leased_at,
        h.completed_at,h.completed_agent_id,h.lat,h.lng,
        (SELECT CASE WHEN json_valid(e.detail) THEN json_extract(e.detail,'$.report') END
         FROM scan_agent_events e WHERE e.agent_id=h.completed_agent_id AND e.at=h.completed_at
          AND e.target_id=h.id AND e.job_id=h.job_id AND e.event_type=CASE h.status
            WHEN 'completed' THEN 'target_completed' ELSE 'target_failed' END LIMIT 1)
 FROM scan_target_history h
 WHERE h.verification_batch=? AND NOT EXISTS(SELECT 1 FROM scan_targets t WHERE t.id=h.id)
 ) SELECT t.id AS target_id,t.verification_mushroom_id AS id,t.status,t.lat,t.lng,
 t.verification_kind,t.leased_at,t.completed_at,t.report_tag,m.last_seen AS current_seen,
 CASE WHEN o.key IS NOT NULL THEN EXISTS(
   SELECT 1 FROM mushroom_observations y JOIN mushroom_challenges yc ON yc.key=y.challenge_key
   WHERE y.target_id=t.id AND y.agent_id=t.completed_agent_id
     AND yc.location_id=t.verification_mushroom_id AND y.level<>o.level
     AND y.received_at>=CAST((t.leased_at+999)/1000 AS INTEGER)
     AND y.received_at<=CAST(t.completed_at/1000 AS INTEGER)) ELSE 0 END AS mixed_levels,
 c.key AS challenge_key,c.start_ms,c.first_recorded_at AS discovered_at,
 o.level,o.type,o.challenger_count,o.challenger_capacity,o.finish_ms,o.received_at,
 m.start_ms AS current_start_ms,m.level AS current_level,m.type AS current_type,
 m.challenger_count AS current_count,m.challenger_capacity AS current_capacity,m.invalidated_at,m.giant_recheck_status,
 m.finish_ms AS current_finish_ms
 FROM targets t LEFT JOIN mushroom_observations o ON o.key=(
   SELECT x.key FROM mushroom_observations x JOIN mushroom_challenges xc ON xc.key=x.challenge_key
   WHERE x.target_id=t.id AND x.agent_id=t.completed_agent_id
     AND xc.location_id=t.verification_mushroom_id
     AND x.received_at>=CAST((t.leased_at+999)/1000 AS INTEGER)
     AND x.received_at<=CAST(t.completed_at/1000 AS INTEGER)
   ORDER BY x.received_at DESC,x.key DESC LIMIT 1)
 LEFT JOIN mushroom_challenges c ON c.key=o.challenge_key
 LEFT JOIN mushrooms m ON m.id=t.verification_mushroom_id
 WHERE t.verification_kind IN ('candidate','candidate-giant') ORDER BY t.id`;

// Explicit controller-only census profile; ordinary reports keep their policy.
export const GIANT_CENSUS_CANDIDATES_SQL = `WITH recent AS MATERIALIZED (
 SELECT key,location_id,start_ms,identity_confidence,first_recorded_at
 FROM mushroom_challenges WHERE first_recorded_at>=? AND first_recorded_at<? AND key>?
 ) SELECT c.key AS challenge_key,c.location_id AS id,c.start_ms,c.identity_confidence,
 c.first_recorded_at AS discovered_at,c.first_recorded_at AS first_seen,l.lat,l.lng,
 4 AS level,o.type,o.challenger_count,o.challenger_capacity,o.finish_ms
 FROM recent c JOIN mushroom_locations l ON l.id=c.location_id
 JOIN mushroom_observations o ON o.key=(SELECT x.key FROM mushroom_observations x
   WHERE x.challenge_key=c.key AND x.level=4 AND x.received_at<? ORDER BY x.received_at DESC,x.key DESC LIMIT 1)
 ORDER BY c.key LIMIT 501`;

export function reportEvidence({report_tag, current_seen, mixed_levels, ...row}, now = Date.now(), profile = '') {
  const completed = row.status === 'completed' &&
    row.leased_at > 0 && row.completed_at >= row.leased_at;
  const raw = completed && /^poi1\/([1-4])\/(\d{10})$/.exec(report_tag ?? '');
  const level = raw ? Number(raw[1]) : null;
  const at = raw ? Number(raw[2]) : null;
  const hasUpload = completed && row.received_at != null;
  // A lower-level sighting may disqualify, never qualify. If anything disagrees,
  // neither a stale map entry nor a contradictory upload can decide the result.
  const conflict = mixed_levels === 1 || report_tag === 'evidence_conflict' ||
    (raw && (at < Math.floor(row.leased_at/1000) || at > Math.floor(row.completed_at/1000) ||
      (hasUpload && level !== row.level) || (level < 3 && current_seen >= at)));
  const refreshed = hasUpload && !conflict;
  const evidence_reason = conflict ? 'evidence_conflict' : refreshed ? 'observed' :
    raw ? (level < 3 ? 'observed_nonmatch' : 'receipt_missing') :
    ['query_only','refresh_timeout','upload_failed'].includes(report_tag) ? report_tag : 'unconfirmed';
  const count = Number(row.challenger_count ?? -1);
  const capacity = Number(row.challenger_capacity ?? 0);
  const changed = row.current_start_ms !== row.start_ms || row.current_type !== row.type ||
    row.current_level !== row.level;
  const expired = (row.finish_ms > 0 && row.finish_ms <= now) ||
    (row.current_finish_ms > 0 && row.current_finish_ms <= now) || row.invalidated_at > 0 ||
    row.giant_recheck_status === 'invalid';
  const participantsChanged = row.current_count !== count || row.current_capacity !== capacity;
  const census = profile === 'giant-census-v1' && row.verification_kind === 'candidate-giant';
  const maximum = census ? 5 : 4;
  const validCounts = !census || [count,capacity,row.current_count,row.current_capacity].every(Number.isSafeInteger);
  const full = census && capacity > 0 && row.current_capacity > 0 &&
    (count >= capacity || row.current_count >= row.current_capacity);
  return {...row, refreshed, evidence_reason,
    receipt_level: raw && !conflict ? level : null,
    receipt_at: raw && !conflict ? Math.max(at*1000,row.leased_at) : null,
    challenger_count: count, challenger_capacity: capacity,
    verified_at: refreshed ? Number(row.received_at) * 1000 : null,
    reason: !refreshed ? 'unconfirmed' : changed ? 'challenge_changed' : expired ? 'expired' :
      !validCounts ? 'invalid_participant_evidence' :
      census && participantsChanged ? 'updated_since_verification' :
      full ? 'participants_full' :
      count > maximum || row.current_count > maximum ? (census ? 'participants_over_limit' : 'participants_full') :
      participantsChanged ? 'updated_since_verification' : 'observed',
    eligible: refreshed && !changed && !expired && !participantsChanged && validCounts && !full && capacity > 0 && count >= 0 && count <= maximum &&
      count <= capacity && row.current_count >= 0 && row.current_count <= maximum &&
      row.level === (row.verification_kind === 'candidate' ? 3 : 4)};
}
