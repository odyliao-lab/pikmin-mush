export const MAX_ENABLED_AGENTS = 12;
export const ROTATION_SLOTS = ["asia", "emea", "americas"];
export const ROTATION_SLOT_LABELS = {
  asia: "04:00 亞洲／大洋洲", emea: "12:00 歐洲／中東／北非", americas: "20:00 美洲",
};

// Absent policy preserves established nodes. Explicit [] means not qualified;
// malformed policy must never promote a new device to global eligibility.
export function rotationSlots(capabilitiesJson = "{}") {
  try {
    const value = JSON.parse(capabilitiesJson);
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    if (!Object.hasOwn(value, "rotation_slots")) return null;
    const slots = value.rotation_slots;
    return Array.isArray(slots) && slots.every(slot => ROTATION_SLOTS.includes(slot))
      ? [...new Set(slots)] : [];
  } catch { return []; }
}

export function qualifiedForSlot(capabilitiesJson, slot) {
  const slots = rotationSlots(capabilitiesJson);
  return slots === null || slots.includes(slot);
}

export function rotationEligibleAgents(agents, slot, now) {
  return agents.filter(agent => agent.enabled && !agent.paused &&
    Number(agent.last_seen) > now - 30 * 60_000 &&
    qualifiedForSlot(agent.capabilities_json, slot));
}

export function sameRoster(routes, ids) {
  const previous = new Set(routes.map(route=>route.agentId));
  return previous.size === ids.length && ids.every(id=>previous.has(id));
}

// All consumers alias scan_agents as a. Select the most recent episode by
// start time, not delivery time: replay of an older packet is harmless. A tie
// with any open interval stays protected. No wall-clock expiry can clear it.
export const latestPowerEpisode = `p.agent_id=a.id AND p.paused_at=(
    SELECT MAX(next.paused_at) FROM agent_power_pauses next WHERE next.agent_id=a.id
  )`;
export const currentPowerHold = `EXISTS(SELECT 1 FROM agent_power_pauses p
  WHERE ${latestPowerEpisode} AND (p.resumed_at IS NULL OR p.resumed_at<p.paused_at))`;

// Bound the event lookup *before* filtering event types or joining targets.
// Most agents need only the events since their last completed point. The
// agent/time index and target primary keys keep this independent of queue size.
export const recentRegularAttempts = `SELECT e.at, e.event_type FROM (
    SELECT id,at,event_type,job_id,target_id FROM scan_agent_events
    WHERE agent_id=? AND at>=? AND at<=?
    ORDER BY at DESC,id DESC LIMIT 48
  ) e JOIN scan_targets t ON t.id=e.target_id AND t.job_id=e.job_id
  WHERE e.job_id=? AND t.cycle=? AND t.priority=0 AND t.verification_kind='' AND t.required_agent_id=''
    AND e.event_type IN ('target_failed','target_completed')
  ORDER BY e.at DESC,e.id DESC LIMIT 4`;

// Failed ordinary ACKs only. Never infer failure from low yield, empty points,
// an old data timestamp or a slow cold start. A poll cannot extend the backoff.
export async function deferRegularClaim(db, agent, job, rotation, candidate, now) {
  if (rotation?.job_id !== job.id || rotation.assignments_json?.includes('-manual"') ||
      candidate.priority !== 0 || candidate.verification_kind !== '' || candidate.required_agent_id !== '') return false;
  const start = Math.max(now - 15 * 60_000, Number(agent.last_target_at) || 0);
  const { results } = await db.prepare(recentRegularAttempts)
    .bind(agent.id, start, now, job.id, job.cycle).all();
  let failures = 0;
  for (const row of results) {
    if (row.event_type !== 'target_failed') break;
    failures++;
  }
  // One failure gets a normal retry. Subsequent failures yield for one, two,
  // then at most three minutes. A successful probe resets the streak.
  return failures >= 2 && now - results[0].at < (failures - 1) * 60_000;
}
