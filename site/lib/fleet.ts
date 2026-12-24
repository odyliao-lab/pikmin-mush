import { ensureSchema, runtime, safeEqual } from "./cloud";
import { activeJob, appendScanLog, parseJobConfig, parseJobPlan, type ScanJobRow } from "./scans";
import { ensureDailyRotation } from "./rotation";
import { materializeTargets } from "./targets";
import { canRollScanCycle, rollScanCycle } from "./target-history.mjs";
import { buildScanPlan, normalizeScanConfig, COUNTRY_PACK_CATALOG } from "./scan-plans";
import { currentPowerHold, deferRegularClaim, rotationSlots, ROTATION_SLOTS, qualifiedForSlot } from "./fleet-policy.mjs";
import { ROTATION_DAYS, rotationWindow } from "./rotation-plan.mjs";
import { classifyScanOutcome, reportOutcome, SCAN_OUTCOME_LABELS } from "./scan-outcomes.mjs";
import {
  HEARTBEAT_SAMPLE_MS, agentHealth, recordAgentEvent, versionCompatibility,
} from "./metrics";

export const PRIMARY_AGENT_ID = "primary";
export const AGENT_ONLINE_MS = 15_000;
// A slow phone can spend 120s cooling down and up to 180s in the cold-restart
// fallback. Twelve minutes leaves room for transient control-endpoint failures
// without allowing another Agent to reclaim a target that is still scanning.
const LEASE_MS = 12 * 60_000;

export type ScanAgentRow = {
  id: string;
  display_name: string;
  token_hash: string;
  enabled: number;
  paused: number;
  region_tags_json: string;
  capabilities_json: string;
  agent_version: string;
  game_version: string;
  module_version: string;
  last_seen: number;
  last_data_at: number;
  last_target_at: number;
  no_data_streak: number;
  current_lat: number | null;
  current_lng: number | null;
  current_job_id: number | null;
  current_target_id: number | null;
  uploaded_rows: number;
  uploaded_bytes: number;
  partial_text: string;
  previous_token_hash: string;
  previous_token_expires_at: number;
  token_rotated_at: number;
  created_at: number;
  updated_at: number;
};

export type ScanTargetRow = {
  id: number;
  job_id: number;
  sequence: number;
  cycle: number;
  country: string;
  city: string;
  lat: number;
  lng: number;
  region_index: number;
  point_index: number;
  base_cooldown_s: number;
  status: string;
  lease_agent_id: string;
  lease_token: string;
  leased_at: number;
  lease_expires_at: number;
  attempts: number;
  captured_rows: number;
  captured_bytes: number;
  error: string;
  created_at: number;
  updated_at: number;
  completed_at: number;
  completed_agent_id: string;
  priority: number;
  required_agent_id: string;
  verification_batch: string;
  verification_mushroom_id: string;
  verification_kind: string;
};

function bearer(request: Request) {
  const value = request.headers.get("authorization") ?? "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}

function normalizeAgentId(value: string | null) {
  const id = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{0,63}$/.test(id) ? id : "";
}

function bytesToHex(bytes: Uint8Array) {
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

export async function hashAgentToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return bytesToHex(new Uint8Array(digest));
}

function randomHex(bytes = 18) {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return bytesToHex(value);
}

export function issueAgentCredential(name: string) {
  const slug = name.normalize("NFKD").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28) || "agent";
  return {
    id: `${slug}-${randomHex(4)}`,
    token: randomHex(32),
  };
}

export async function authorizeFleetAgent(request: Request) {
  await ensureSchema();
  const id = normalizeAgentId(request.headers.get("x-agent-id")) || PRIMARY_AGENT_ID;
  const token = bearer(request);
  if (!token) return null;
  const row = await runtime().DB.prepare(
    "SELECT * FROM scan_agents WHERE id=? AND enabled=1",
  ).bind(id).first<ScanAgentRow>();
  if (!row) return null;
  const legacy = runtime().AGENT_TOKEN ?? "";
  if (id === PRIMARY_AGENT_ID && !row.token_hash && legacy.length >= 32 &&
      safeEqual(token, legacy)) {
    return row;
  }
  if (!row?.token_hash) return null;
  const actual = await hashAgentToken(token);
  const current = safeEqual(actual, row.token_hash);
  const previous = Number(row.previous_token_expires_at) > Date.now() &&
    Boolean(row.previous_token_hash) && safeEqual(actual, row.previous_token_hash);
  return current || previous ? row : null;
}

export function issueAgentToken() {
  return randomHex(32);
}

export function agentRequestVersions(request: Request) {
  const clean = (name: string) => String(request.headers.get(name) ?? "")
    .trim().replace(/[^a-zA-Z0-9._+-]/g, "").slice(0, 40);
  const pending = request.headers.get("x-agent-pending-bytes") ?? "";
  const pendingBytes = /^\d{1,15}$/.test(pending) && Number.isSafeInteger(Number(pending)) ? Number(pending) : undefined;
  const episode = request.headers.get("x-agent-cooling-handoff") ?? "";
  return {
    version: clean("x-agent-version"),
    gameVersion: clean("x-game-version"),
    moduleVersion: clean("x-module-version"),
    pendingBytes,
    coolingHandoff: pendingBytes === 0 && /^pause-\d{10}$/.test(episode) ? episode : undefined,
  };
}

export async function touchAgent(
  agentId: string,
  values: {
    lat?: number | null;
    lng?: number | null;
    jobId?: number | null;
    targetId?: number | null;
    version?: string;
    gameVersion?: string;
    moduleVersion?: string;
    pendingBytes?: number;
  } = {},
) {
  const db = runtime().DB;
  const now = Date.now();
  // A renewal may be in flight while the owner returns a drained lease. Do
  // not resurrect its upload attribution after the assignment was cleared.
  const renewing = values.jobId != null && values.targetId != null;
  await db.prepare(`UPDATE scan_agents SET
      last_seen=?,
      current_lat=COALESCE(?, current_lat),
      current_lng=COALESCE(?, current_lng),
      current_job_id=CASE WHEN ?=1 THEN ? ELSE current_job_id END,
      current_target_id=CASE WHEN ?=1 THEN ? ELSE current_target_id END,
      agent_version=CASE WHEN ?='' THEN agent_version ELSE ? END,
      game_version=CASE WHEN ?='' THEN game_version ELSE ? END,
      module_version=CASE WHEN ?='' THEN module_version ELSE ? END,
      updated_at=?
    WHERE id=? AND (last_seen<? OR ?=1 OR ?=1
      OR (?<>'' AND agent_version<>?)
      OR (?<>'' AND game_version<>?)
      OR (?<>'' AND module_version<>?))
      ${renewing ? "AND current_job_id=? AND current_target_id=?" : ""}`)
    .bind(now, values.lat ?? null, values.lng ?? null,
      values.jobId !== undefined ? 1 : 0, values.jobId ?? null,
      values.targetId !== undefined ? 1 : 0, values.targetId ?? null,
      values.version ?? "", values.version ?? "",
      values.gameVersion ?? "", values.gameVersion ?? "",
      values.moduleVersion ?? "", values.moduleVersion ?? "", now, agentId,
      now - 5_000, values.jobId !== undefined ? 1 : 0,
      values.targetId !== undefined ? 1 : 0,
      values.version ?? "", values.version ?? "",
      values.gameVersion ?? "", values.gameVersion ?? "",
      values.moduleVersion ?? "", values.moduleVersion ?? "",
      ...(renewing ? [values.jobId, values.targetId] : []))
    .run();
  await recordAgentEvent({
    agentId, type: "heartbeat", at: now, throttleMs: HEARTBEAT_SAMPLE_MS,
    jobId: values.jobId, targetId: values.targetId,
    detail: values.pendingBytes === undefined ? "" : JSON.stringify({pendingBytes:values.pendingBytes}),
  });
}

function parseTags(row: ScanAgentRow) {
  try {
    const tags = JSON.parse(row.region_tags_json);
    return Array.isArray(tags) ? tags.map(String).filter(Boolean).slice(0, 40) : [];
  } catch {
    return [];
  }
}

function prepareScannerStatus(
  job: ScanJobRow,
  target: ScanTargetRow,
  message: string,
  running: boolean,
  newRows = 0,
  guard: {sql: string, params: (string | number)[]} = {sql: "", params: []},
) {
  const now = Date.now();
  const status = {
    running,
    point: Number(job.current_index),
    total: Number(job.total_points),
    at: [Number(target.lat), Number(target.lng)],
    added_total: 0,
    captured_total: Number(job.captured_rows),
    new_at_point: newRows,
    empty_capture_streak: newRows ? 0 : 1,
    softban_warn: 0,
    last_msg: message,
    city: target.city,
    country: target.country,
    cycle: Number(job.cycle) + 1,
    source: "agent-fleet-v2",
  };
  return runtime().DB.prepare(
    `UPDATE scanner_status SET status_json=?, updated_at=? WHERE id=1 ${guard.sql}`,
  ).bind(JSON.stringify(status), Math.floor(now / 1000), ...guard.params);
}

async function ensureJobTargets(job: ScanJobRow) {
  // Loop rollover commits its plan and targets together. Legacy progress
  // reconstruction applies only to the first cycle, never to an in-flight loop.
  if (Number(job.cycle) !== 0) return;
  const db = runtime().DB;
  const count = await db.prepare(
    "SELECT COUNT(*) AS count FROM scan_targets WHERE job_id=? AND cycle=0 AND verification_kind=''",
  ).bind(job.id).first<{ count: number }>();
  if (Number(count?.count ?? 0) >= Number(job.total_points)) return;
  const hasTargets = Number(count?.count ?? 0) > 0;
  let completedBefore = hasTargets ? 0 : Math.max(0, Number(job.current_index));
  if (!hasTargets && !completedBefore) {
    const scanner = await db.prepare(
      "SELECT status_json FROM scanner_status WHERE id=1",
    ).first();
    try {
      const status = JSON.parse(String(scanner?.status_json ?? "{}"));
      const point = Number(status.point ?? 0);
      const total = Number(status.total ?? 0);
      if (status.source !== 'agent-fleet-v2' &&
          total === Number(job.total_points) && point > 0 && point < total) {
        completedBefore = point;
      }
    } catch {
      completedBefore = 0;
    }
  }
  await materializeTargets(job.id, parseJobPlan(job), {
    cycle: Number(job.cycle),
    completedBefore,
  });
  if (completedBefore > Number(job.current_index)) {
    const restored = await db.prepare(`UPDATE scan_jobs SET current_index=?, updated_at=?
      WHERE id=? AND cycle=0 AND current_index=?`)
      .bind(completedBefore, Date.now(), job.id, job.current_index).run();
    if (restored.meta.changes) job.current_index = completedBefore;
  }
  await appendScanLog(job.id, "info",
    `既有工作已轉換為多 Agent 佇列，從 ${completedBefore}/${job.total_points} 續跑`);
}

async function releaseExpiredLeases(jobId: number, now: number) {
  const db = runtime().DB;
  type ExpiredLease = Pick<ScanTargetRow, "id" | "lease_agent_id" | "lease_token" | "lease_expires_at">;
  const expired = await db.prepare(`SELECT id, lease_agent_id, lease_token, lease_expires_at FROM scan_targets
    WHERE job_id=? AND status='leased' AND lease_expires_at<? LIMIT 50`)
    .bind(jobId, now).all<ExpiredLease>();
  const candidates: ExpiredLease[] = expired.results;
  if (!candidates.length) return;
  // An ACK, renewal or a different claim can win between SELECT and batch.
  // Clear the original upload pointer and release only that exact lease.
  const match = `id=? AND job_id=? AND status='leased' AND lease_agent_id=?
    AND lease_token=? AND lease_expires_at=? AND lease_expires_at<?`;
  const updates = await db.batch(candidates.flatMap(target => {
    const args = [target.id, jobId, target.lease_agent_id, target.lease_token, target.lease_expires_at, now];
    return [
      db.prepare(`UPDATE scan_agents SET current_job_id=NULL, current_target_id=NULL, updated_at=?
        WHERE id=? AND current_job_id=? AND current_target_id=?
          AND EXISTS (SELECT 1 FROM scan_targets WHERE ${match})`)
        .bind(now, target.lease_agent_id, jobId, target.id, ...args),
      db.prepare(`UPDATE scan_targets SET status='queued', lease_agent_id='',
        lease_token='', lease_expires_at=0, updated_at=? WHERE ${match}`)
        .bind(now, ...args),
    ];
  }));
  const released = candidates.filter((_, i) => updates[2 * i + 1].meta.changes);
  for (const target of released) {
    if (target.lease_agent_id) {
      await recordAgentEvent({
        agentId: target.lease_agent_id, type: "lease_expired", at: now,
        jobId, targetId: target.id,
      });
    }
  }
  for (const target of released.slice(0, 8)) {
    await appendScanLog(jobId, "warn",
      `Agent ${target.lease_agent_id || "unknown"} 租約逾時，掃描點已重新排隊`);
  }
}

async function resetLoop(job: ScanJobRow) {
  const db = runtime().DB;
  const cycle = Number(job.cycle);
  if (!await canRollScanCycle(db, job.id, cycle)) return false;
  const nextCycle = cycle + 1;
  const config = normalizeScanConfig(parseJobConfig(job));
  const { targets } = buildScanPlan(config, null, { cycle: nextCycle });
  if (!await rollScanCycle(db, job.id, cycle, targets, Date.now())) return false;
  const profile = config.scanProfile === "precision" ? "500m 精細固定網格" : "1km 偏移網格";
  await appendScanLog(job.id, "info", `第 ${nextCycle} 輪開始：${profile}，${targets.length} 點`);
  return true;
}

async function finishJobIfDone(job: ScanJobRow) {
  const db = runtime().DB;
  const now = Date.now();
  if (job.loop) return resetLoop(job);
  const result = await db.prepare(`UPDATE scan_jobs SET status='completed',
      finished_at=?, updated_at=?, message='所有掃描點已由 Agent 叢集完成'
    WHERE id=? AND status IN ('queued','running')
      AND EXISTS (SELECT 1 FROM scan_targets WHERE job_id=?)
      AND NOT EXISTS (
        SELECT 1 FROM scan_targets WHERE job_id=? AND status IN ('queued','leased')
      )`).bind(now, now, job.id, job.id, job.id).run();
  if (result.meta.changes) {
    await appendScanLog(job.id, "info", "所有掃描點已完成");
    return true;
  }
  return false;
}

async function candidateTarget(
  job: ScanJobRow,
  agent: ScanAgentRow,
  ignoreRegion = false,
) {
  const db = runtime().DB;
  const tags = ignoreRegion ? [] : parseTags(agent);
  const slots = rotationSlots(agent.capabilities_json);
  const qualifiedPacks = slots === null ? null : new Set(ROTATION_DAYS
    .filter((_, index) => slots.includes(ROTATION_SLOTS[index]))
    .flatMap(routes => routes.flatMap(route => route.packs)));
  const countries = qualifiedPacks === null ? null : COUNTRY_PACK_CATALOG
    .filter(pack => qualifiedPacks.has(pack.id)).map(pack => pack.name);
  if (countries?.length === 0) return null;
  const qualificationFilter = countries === null ? "" :
    "AND country IN (SELECT value FROM json_each(?))";
  const location = agent.current_lat == null ? null :
    { lat: Number(agent.current_lat), lng: Number(agent.current_lng) };
  // A rotation can change preferred tags after a directed batch is admitted.
  // Keep that Agent's reserved points ahead of ordinary preferred-route work;
  // the independent qualification filter and ownership guard still apply.
  const tagFilter = tags.length
    ? `AND (required_agent_id=? OR country IN (${tags.map(() => "?").join(",")}))`
    : "";
  const whereTags = tags.length
    ? `CASE country ${tags.map((_, index) => `WHEN ? THEN ${index}`).join(" ")} ELSE ${tags.length} END,`
    : "";
  const distanceOrder = location
    ? `((lat-?)*(lat-?) + (lng-?)*(lng-?)),`
    : "";
  const params: unknown[] = [
    job.id, Number(job.cycle), agent.id, ...(countries === null ? [] : [JSON.stringify(countries)]),
    ...(tags.length ? [agent.id] : []), ...tags, ...tags,
  ];
  if (location) params.push(location.lat, location.lat, location.lng, location.lng);
  return db.prepare(`SELECT * FROM scan_targets
    WHERE job_id=? AND cycle=? AND status='queued'
      AND (required_agent_id='' OR required_agent_id=?) ${qualificationFilter} ${tagFilter}
    ORDER BY priority DESC, ${whereTags} ${distanceOrder} sequence ASC LIMIT 1`)
    .bind(...params).first<ScanTargetRow>();
}

export type ClaimedTask = {
  job: ScanJobRow;
  target: ScanTargetRow;
  leaseToken: string;
  dwellS: number;
  hopDelayS: number;
  cooldownS: number;
};

export async function claimTask(agent: ScanAgentRow): Promise<ClaimedTask | null> {
  await ensureSchema();
  const rotation = await ensureDailyRotation();
  const db = runtime().DB;
  if (rotation && rotation.status !== "completed") {
    await touchAgent(agent.id);
    return null;
  }
  const fresh = await db.prepare(`SELECT a.*, ${currentPowerHold} AS power_hold
    FROM scan_agents a WHERE a.id=? AND a.enabled=1`)
    .bind(agent.id).first<ScanAgentRow & { power_hold: number }>();
  if (!fresh) return null;
  agent = fresh;
  if (!agent.enabled || agent.paused ||
      !qualifiedForSlot(agent.capabilities_json, rotationWindow().slot)) {
    // 此 Agent 被後台暫停：保持在線（touch）但不派工。
    await touchAgent(agent.id);
    return null;
  }
  if (!versionCompatibility(agent).compatible) {
    await touchAgent(agent.id);
    return null;
  }
  const job = await activeJob();
  if (!job || job.status === "paused") {
    await touchAgent(agent.id);
    return null;
  }
  await ensureJobTargets(job);
  const now = Date.now();
  await releaseExpiredLeases(job.id, now);
  const existing = await db.prepare(`SELECT * FROM scan_targets
    WHERE job_id=? AND status='leased' AND lease_agent_id=?
      AND lease_expires_at>? ORDER BY id LIMIT 1`)
    .bind(job.id, agent.id, now).first<ScanTargetRow>();
  let target = existing ?? null;
  let leaseToken = target?.lease_token ?? "";
  if (!target) {
    if (fresh.power_hold) {
      await touchAgent(agent.id);
      return null;
    }
    for (let attempt = 0; attempt < 4 && !target; attempt += 1) {
      // Prefer the Agent's assigned country packs.  If a route/tag drift
      // leaves it with no matching point, fall back to any unleased regular
      // target so a healthy phone never idles behind a full queue.  The
      // conditional lease update below remains the single ownership guard.
      const candidate = await candidateTarget(job, agent) ??
        await candidateTarget(job, agent, true);
      if (!candidate) break;
      if (await deferRegularClaim(db, agent, job, rotation, candidate, now)) {
        await touchAgent(agent.id);
        return null;
      }
      leaseToken = randomHex(18);
      const claimed = await db.prepare(`UPDATE scan_targets SET
          status='leased', lease_agent_id=?, lease_token=?, leased_at=?, lease_expires_at=?,
          attempts=attempts+1, updated_at=?
        WHERE id=? AND status='queued'
          AND EXISTS (SELECT 1 FROM scan_agents a WHERE a.id=? AND a.enabled=1 AND a.paused=0
            AND a.capabilities_json=? AND NOT ${currentPowerHold})
          AND NOT EXISTS (SELECT 1 FROM scan_targets other WHERE other.lease_agent_id=?
            AND other.status='leased' AND other.job_id=? AND other.lease_expires_at>?)`)
        .bind(agent.id, leaseToken, now, now + LEASE_MS, now, candidate.id,
          agent.id, agent.capabilities_json, agent.id, job.id, now).run();
      if (claimed.meta.changes) {
        target = { ...candidate, status: "leased", lease_agent_id: agent.id,
          lease_token: leaseToken, leased_at: now, lease_expires_at: now + LEASE_MS };
        await recordAgentEvent({
          agentId: agent.id, type: "target_claimed", at: now,
          jobId: job.id, targetId: candidate.id,
        });
      }
    }
  }
  if (!target) {
    await finishJobIfDone(job);
    await touchAgent(agent.id);
    return null;
  }

  const config = parseJobConfig(job);
  // The scan plan owns cooldown policy.  Do not reintroduce a distance-based
  // delay while leasing: it silently overrides the admin's selected value and
  // makes inter-city/continental assignments wait up to 120 seconds again.
  const cooldownS = Number(target.base_cooldown_s);
  // Reading an existing lease is not ownership. A concurrent handoff, expiry,
  // pause or rotation must win over this poll, including its scanner status.
  const claimAt = Date.now();
  const message = `${agent.display_name} 前往 ${target.country ? `${target.country}-` : ""}${target.city}`;
  const guard = {
    sql: `AND EXISTS (SELECT 1 FROM scan_targets t
      JOIN scan_jobs j ON j.id=t.job_id JOIN scan_agents a ON a.id=t.lease_agent_id
      WHERE t.id=? AND t.job_id=? AND t.lease_agent_id=? AND t.lease_token=?
        AND t.status='leased' AND t.lease_expires_at>? AND t.cycle=? AND j.cycle=t.cycle
        AND j.status IN ('queued','running') AND a.enabled=1 AND a.paused=0
        AND a.capabilities_json=?)`,
    params: [target.id, job.id, agent.id, leaseToken, claimAt, job.cycle, agent.capabilities_json],
  };
  const [assignedJob, assignedAgent] = await db.batch([
    db.prepare(`UPDATE scan_jobs SET status='running',
      started_at=CASE WHEN started_at=0 THEN ? ELSE started_at END,
      current_country=?, current_city=?, current_lat=?, current_lng=?,
      message=?, updated_at=? WHERE id=? ${guard.sql}`)
      .bind(claimAt, target.country, target.city, target.lat, target.lng,
        message, claimAt, job.id, ...guard.params),
    db.prepare(`UPDATE scan_agents SET last_seen=?, current_job_id=?,
      current_target_id=?, updated_at=? WHERE id=? ${guard.sql}`)
      .bind(claimAt, job.id, target.id, claimAt, agent.id, ...guard.params),
    prepareScannerStatus(job, target, message, true, 0, guard),
  ]);
  if (!assignedJob.meta.changes || !assignedAgent.meta.changes) return null;
  return {
    job,
    target,
    leaseToken,
    dwellS: Math.round(config.dwellS),
    hopDelayS: Math.round(config.hopDelayS),
    cooldownS,
  };
}

// This is a voluntary return from the sole writer, never a timeout inferred
// from an old heartbeat. Only the running scheduled loop's last ordinary
// point can move. Normal assignment still enforces capability and health.
async function returnCoolingTail(
  agentId: string, jobId: number, targetId: number, leaseToken: string,
  episode: string, now: number,
) {
  const db = runtime().DB;
  const [released] = await db.batch([
    db.prepare(`UPDATE scan_targets SET status='queued', lease_agent_id='',
        lease_token='', lease_expires_at=0, updated_at=?1
      WHERE id=?2 AND job_id=?3 AND lease_agent_id=?4 AND lease_token=?5
        AND status='leased' AND lease_expires_at>?1 AND leased_at>0
        AND priority=0 AND required_agent_id='' AND verification_kind=''
        AND verification_batch='' AND verification_mushroom_id=''
        AND captured_rows=0 AND captured_bytes=0
        AND EXISTS (SELECT 1 FROM scan_jobs j JOIN scan_rotation_runs r ON r.job_id=j.id
          WHERE j.id=?3 AND j.status='running' AND j.loop=1 AND j.cycle=scan_targets.cycle
            AND j.current_index=j.total_points-1 AND r.status='completed'
            AND r.schedule_date=?6 AND r.assignments_json NOT LIKE '%-manual"%')
        AND EXISTS (SELECT 1 FROM scan_rotation_settings WHERE id=1 AND enabled=1)
        AND EXISTS (SELECT 1 FROM scan_agents a WHERE a.id=?4
          AND a.enabled=1 AND a.paused=0 AND a.partial_text=''
          AND a.current_job_id=?3 AND a.current_target_id=?2)
        AND EXISTS (SELECT 1 FROM agent_power_pauses p
          WHERE p.key=?7 AND p.agent_id=?4 AND p.resumed_at IS NULL
            AND p.reason IN ('thermal-severe','battery-hot')
            AND p.paused_at=?8 AND p.paused_at BETWEEN scan_targets.leased_at-1000 AND ?1-300000
            AND p.received_at BETWEEN ?1-90000 AND ?1
            AND NOT EXISTS (SELECT 1 FROM agent_power_pauses later
              WHERE later.agent_id=p.agent_id AND later.paused_at>p.paused_at))
        AND NOT EXISTS (SELECT 1 FROM scan_agent_events e WHERE e.agent_id=?4
          AND e.event_type='upload' AND e.at>=scan_targets.leased_at)
        AND NOT EXISTS (SELECT 1 FROM scan_targets t WHERE t.job_id=?3 AND t.id<>?2
          AND (t.status='leased' OR (t.status='queued'
            AND (t.cycle>=scan_targets.cycle OR t.verification_kind<>''))))
        AND NOT EXISTS (SELECT 1 FROM controller_dispatches WHERE state='active')
        AND NOT EXISTS (SELECT 1 FROM scan_targets t WHERE t.verification_kind<>''
          AND t.status IN ('queued','leased'))`)
      .bind(now, targetId, jobId, agentId, leaseToken, rotationWindow(now).scheduleDate,
        `${agentId}:${episode}`, Number(episode.slice(6)) * 1000),
    // Clear the legacy upload pointer in the same transaction as the token.
    db.prepare(`UPDATE scan_agents SET current_job_id=NULL, current_target_id=NULL, updated_at=?
      WHERE id=? AND current_job_id=? AND current_target_id=?
        AND EXISTS (SELECT 1 FROM scan_targets WHERE id=? AND job_id=? AND status='queued' AND updated_at=?)`)
      .bind(now, agentId, jobId, targetId, targetId, jobId, now),
  ]);
  if (!released.meta.changes) return false;
  await appendScanLog(jobId, "info", `Agent ${agentId} 降溫中，最後一個普通掃描點 #${targetId} 已交回佇列`);
  return true;
}

export async function renewLease(
  agentId: string,
  jobId: number,
  targetId: number,
  leaseToken: string,
  versions: ReturnType<typeof agentRequestVersions> = {
    version: "", gameVersion: "", moduleVersion: "", pendingBytes: undefined, coolingHandoff: undefined,
  },
) {
  const db = runtime().DB;
  const now = Date.now();
  if (versions.coolingHandoff && versions.pendingBytes === 0 &&
      await returnCoolingTail(agentId, jobId, targetId, leaseToken, versions.coolingHandoff, now)) {
    await touchAgent(agentId, versions);
    return false; // /control returns "stop" for this lease; no ACK or progress increment.
  }
  const result = await db.prepare(`UPDATE scan_targets SET lease_expires_at=?, updated_at=?
    WHERE id=? AND job_id=? AND status='leased' AND lease_agent_id=? AND lease_token=?`)
    .bind(now + LEASE_MS, now, targetId, jobId, agentId, leaseToken).run();
  const renewed = Boolean(result.meta.changes);
  // Invalid/stale leases must not overwrite the Agent's current assignment.
  await touchAgent(agentId, { ...versions, ...(renewed ? { jobId, targetId } : {}) });
  return renewed;
}

async function finalizeGiantRecheck(
  target: ScanTargetRow,
  status: string,
  now: number,
) {
  if (target.verification_kind !== "giant-recheck") return "";
  const db = runtime().DB;
  let result = status === "failed" ? "failed" : "unconfirmed";
  if (status === "completed") {
    const mushroom = await db.prepare(`SELECT level, challenger_count,
        challenger_capacity, last_seen FROM mushrooms WHERE id=?`)
      .bind(target.verification_mushroom_id).first<{
        level: number;
        challenger_count: number;
        challenger_capacity: number;
        last_seen: number;
      }>();
    const refreshed = mushroom != null &&
      Number(mushroom.last_seen) * 1000 >= Number(target.leased_at) - 1_000;
    if (refreshed) {
      const valid = Number(mushroom.level) === 4 &&
        Number(mushroom.challenger_capacity) > 0 &&
        Number(mushroom.challenger_count) >= 0 &&
        Number(mushroom.challenger_count) < 5;
      result = valid ? "valid" : "invalid";
      await db.prepare(`UPDATE mushrooms SET giant_recheck_status=?,
          giant_rechecked_at=?
        WHERE id=?`)
        .bind(result, now, target.verification_mushroom_id)
        .run();
    }
  }
  await db.prepare("UPDATE scan_targets SET verification_result=? WHERE id=?")
    .bind(result, target.id).run();
  return result;
}

export async function completeTask(
  agent: ScanAgentRow,
  input: {
    jobId: number;
    targetId: number;
    leaseToken: string;
    ok: boolean;
    rows: number;
    bytes: number;
    message: string;
    outcome?: string;
    evidence?: Record<string, unknown> | null;
    poiFields?: URLSearchParams;
  },
) {
  const db = runtime().DB;
  const target = await db.prepare(`SELECT * FROM scan_targets WHERE
    id=? AND job_id=?`).bind(input.targetId, input.jobId).first<ScanTargetRow>();
  if (!target) return "missing" as const;
  if (target.status === "completed")
    return target.completed_agent_id === agent.id ? "duplicate" as const : "stale" as const;
  if (target.status !== "leased" || target.lease_agent_id !== agent.id ||
      !safeEqual(target.lease_token, input.leaseToken)) return "stale" as const;
  const job = await db.prepare("SELECT * FROM scan_jobs WHERE id=?")
    .bind(input.jobId).first<ScanJobRow>();
  if (!job || !["queued", "running"].includes(job.status)) return "stop" as const;
  const now = Date.now();
  const status = input.ok ? "completed" : target.attempts >= 3 ? "failed" : "queued";
  const completedDelta = target.verification_kind ? 0 :
    status === "completed" || status === "failed" ? 1 : 0;
  const outcome = classifyScanOutcome(input);
  const report = reportOutcome(target, input, now);
  const message = input.ok
    ? `${agent.display_name} 完成 ${target.city}，新增 ${input.rows} 行（${SCAN_OUTCOME_LABELS[outcome]}）`
    : status === "failed"
      ? `${agent.display_name} 執行 ${target.city} 失敗，已達重試上限`
      : `${agent.display_name} 執行 ${target.city} 失敗，重新排隊`;
  const targetUpdate = await db.prepare(`UPDATE scan_targets SET status=?,
      lease_agent_id='', lease_token='', lease_expires_at=0,
      captured_rows=captured_rows+?, captured_bytes=captured_bytes+?,
      error=?, updated_at=?, completed_at=CASE WHEN ? IN ('completed','failed') THEN ? ELSE 0 END,
      completed_agent_id=CASE WHEN ? IN ('completed','failed') THEN ? ELSE completed_agent_id END,
      verification_result=CASE WHEN verification_kind IN ('candidate','candidate-giant')
        THEN ? ELSE verification_result END
    WHERE id=? AND status='leased' AND lease_agent_id=? AND lease_token=?`)
    .bind(status, input.rows, input.bytes, input.message, now, status, now,
      status, agent.id, report,
      target.id, agent.id, input.leaseToken).run();
  if (!targetUpdate.meta.changes) return "stale" as const;
  await db.batch([
    db.prepare(`UPDATE scan_jobs SET current_index=current_index+CASE WHEN cycle=? THEN ? ELSE 0 END,
      captured_rows=captured_rows+?, captured_bytes=captured_bytes+?,
      current_country=?, current_city=?, current_lat=?, current_lng=?,
      message=?, updated_at=? WHERE id=?`)
      .bind(Number(target.cycle), completedDelta, input.rows, input.bytes, target.country, target.city,
        target.lat, target.lng, message, now, job.id),
    db.prepare(`UPDATE scan_agents SET last_seen=?, current_lat=?, current_lng=?,
      current_job_id=NULL, current_target_id=NULL,
      last_target_at=CASE WHEN ?='completed' THEN ? ELSE last_target_at END,
      last_data_at=CASE WHEN ?='completed' AND ?>0 THEN ? ELSE last_data_at END,
      no_data_streak=CASE WHEN ?='completed' AND ?>0 THEN 0
        WHEN ?='completed' THEN no_data_streak+1 ELSE no_data_streak END,
      updated_at=? WHERE id=?`)
      .bind(now, target.lat, target.lng, status, now, status, input.rows, now,
        status, input.rows, status, now, agent.id),
  ]);
  const giantRecheckResult = await finalizeGiantRecheck(target, status, now);
  if (status === 'completed' && target.verification_kind && target.verification_mushroom_id &&
      report !== 'evidence_conflict' && !/^poi1\/[12]\//.test(report)) {
    const start = Math.ceil(Number(target.leased_at)/1000), end = Math.floor(now/1000);
    const observed = report.startsWith('poi1/') ? report.slice(0,6) : '';
    // Require ingestion attributable to this exact verification lease and the
    // current challenge, not merely a newer heartbeat or a different nearby POI.
    await db.prepare(`UPDATE mushrooms SET participants_verified_at=COALESCE((
      SELECT MAX(o.received_at) FROM mushroom_observations o
      JOIN mushroom_challenges c ON c.key=o.challenge_key
      WHERE o.target_id=? AND o.agent_id=? AND c.location_id=mushrooms.id AND c.start_ms=mushrooms.start_ms
        AND o.level=mushrooms.level AND o.type=mushrooms.type
        AND o.received_at>=? AND o.received_at<=?
        AND (?='' OR ?='poi1/'||o.level)
        AND NOT EXISTS (SELECT 1 FROM mushroom_observations x
          JOIN mushroom_challenges xc ON xc.key=x.challenge_key
          WHERE x.target_id=o.target_id AND x.agent_id=o.agent_id AND xc.location_id=mushrooms.id
            AND x.received_at BETWEEN ? AND ? AND x.level<>o.level)
    ),participants_verified_at) WHERE id=?`)
      .bind(target.id,agent.id,start,end,observed,observed,start,end,target.verification_mushroom_id).run();
  }
  const durationMs = target.leased_at ? Math.max(0, now - Number(target.leased_at)) : 0;
  await recordAgentEvent({
    agentId: agent.id,
    type: input.ok ? "target_completed" : "target_failed",
    at: now, jobId: job.id, targetId: target.id, rows: input.rows,
    bytes: input.bytes, durationMs, detail: JSON.stringify({outcome, ...(report ? {report} : {}),
      evidence:input.evidence ?? null, message:input.message.slice(0,160)}),
  });
  if (input.ok && input.rows === 0) {
    await recordAgentEvent({
      agentId: agent.id, type: "target_no_data", at: now,
      jobId: job.id, targetId: target.id, durationMs,
    });
  }
  const recheckSuffix = giantRecheckResult === "valid"
    ? "・巨菇複查有效，已更新發現時間"
    : giantRecheckResult === "invalid"
      ? "・巨菇複查失效"
      : giantRecheckResult === "unconfirmed"
        ? "・巨菇複查未取得新資料"
        : giantRecheckResult === "failed"
          ? "・巨菇複查失敗"
          : "";
  await appendScanLog(job.id, input.ok && input.rows ? "info" : input.ok ? "warn" : "error",
    `${agent.display_name}・${target.country ? `${target.country}-` : ""}${target.city} ` +
    `${target.sequence + 1}/${job.total_points}・擷取 +${input.rows} 行${recheckSuffix}`);
  const refreshed = await db.prepare("SELECT * FROM scan_jobs WHERE id=?")
    .bind(job.id).first<ScanJobRow>();
  if (refreshed) {
    await finishJobIfDone(refreshed);
    const latest = await db.prepare("SELECT * FROM scan_jobs WHERE id=?")
      .bind(job.id).first<ScanJobRow>() ?? refreshed;
    await prepareScannerStatus(latest, target, message,
      ["queued", "running"].includes(latest.status), input.rows).run();
  }
  return status === "queued" ? "retry" as const : "ok" as const;
}

export function publicAgent(row: ScanAgentRow, now = Date.now()) {
  let regionTags: string[] = [];
  try {
    const parsed = JSON.parse(row.region_tags_json);
    if (Array.isArray(parsed)) regionTags = parsed.map(String);
  } catch {
    regionTags = [];
  }
  return {
    id: row.id,
    name: row.display_name,
    enabled: Boolean(row.enabled),
    paused: Boolean(row.paused),
    online: Boolean(row.enabled) && now - Number(row.last_seen) < AGENT_ONLINE_MS,
    last_seen: Number(row.last_seen),
    current_location: row.current_lat == null ? null :
      [Number(row.current_lat), Number(row.current_lng)],
    current_job_id: row.current_job_id == null ? null : Number(row.current_job_id),
    current_target_id: row.current_target_id == null ? null : Number(row.current_target_id),
    uploaded_rows: Number(row.uploaded_rows),
    uploaded_bytes: Number(row.uploaded_bytes),
    region_tags: regionTags,
    rotation_slots: rotationSlots(row.capabilities_json),
    version: row.agent_version,
    game_version: row.game_version,
    module_version: row.module_version,
    token_rotated_at: Number(row.token_rotated_at),
    previous_token_expires_at: Number(row.previous_token_expires_at),
    health: agentHealth(row, now),
  };
}
