import {capacity, effortSql, cityScores, yieldSql} from "./adaptive.mjs";
import { latestPowerEpisode, sameRoster } from "./fleet-policy.mjs";
import { ensureSchema, runtime } from "./cloud";
import {
  buildScanPlan, COUNTRY_PACK_CATALOG, normalizeScanConfig, type ScanConfig,
} from "./scan-plans";
import { appendScanLog } from "./scans";
import { materializeTargets } from "./targets";
import { REGION_PLAN_REVISION, planDailyRotation, planManualRedeploy, rotationWindow, holdCurrentRegionAssignments } from "./rotation-plan.mjs";
import { rotationEligibleAgents } from "./fleet-policy.mjs";

const LOCK_STALE_MS = 5 * 60_000;
// A cross-country target can include a 120-second cooldown plus a cold game
// restart. Do not rebuild thousands of targets merely because an otherwise
// healthy phone spends more than five minutes between polls.
type RotationAgent = { id: string; enabled: number; paused: number; last_seen: number; capabilities_json: string };

async function eligibleAgents(now: number, automatic = false): Promise<RotationAgent[]> {
  // Ignore brief holds for routing. After five minutes move only the queued
  // preferences; wait two minutes after resume before another roster change.
  // The (agent_id, paused_at) index bounds both latest-episode lookups.
  const grace = 5 * 60_000;
  const rows = await runtime().DB.prepare(`SELECT id, enabled, paused, last_seen, capabilities_json,
    EXISTS (
      SELECT 1 FROM agent_power_pauses p WHERE ${latestPowerEpisode}
        AND ((p.resumed_at IS NULL AND p.paused_at<=?)
          OR (p.resumed_at>? AND p.resumed_at-p.paused_at>=?))
    ) AS cooling
    FROM scan_agents a WHERE enabled=1 AND paused=0 ORDER BY id`)
    .bind(now - grace, now - 120_000, grace).all<RotationAgent & { cooling: number }>();
  const eligible = rotationEligibleAgents(rows.results, rotationWindow(now).slot, now);
  if (!automatic) return eligible;
  const available = eligible.filter((agent: RotationAgent & { cooling: number }) => !agent.cooling);
  // Never replace a complete route with an empty one. New leases are still
  // gated by the live power hold; a resumed sole member can work immediately.
  return available.length ? available : eligible;
}

type RotationSettingRow = {
  enabled: number;
  timezone: string;
  switch_minute: number;
  config_json: string;
};

type RotationRunRow = {
  schedule_date: string;
  status: string;
  job_id: number | null;
  assignments_json: string;
  message: string;
  created_at: number;
  updated_at: number;
};

// Cache pure geometry work, not fleet membership/qualification or database
// state. Every claim still checks the live roster and verification guards.
const workloadCache = new Map<string, Record<string, number>>();
type BalancedRotation = {
  slot: string; localDate: string; scheduleDate: string; nextSwitchAt: number;
  assignments: Array<{agentId:string;id:string;label:string;packs:string[];cityCount:number;workload:number}>;
};

function coverageTrialFor(plan: BalancedRotation, manual = false): ScanConfig["rotationCoverageTrial"] {
  if (!manual && plan.slot === "asia" && plan.localDate === "2026-11-21") return "bangkok-outer-20261121";
  if (plan.slot === "americas" && runtime().FLEET_KANSAS_CITY_TRIAL_DATE === plan.localDate) return "kansas-city-4km";
}
async function allocationEvidence(now:number, slot:string, ids:string[]) {
  const fallback={mode:'shadow',scores:{} as Record<string,number>,weights:{} as Record<string,number>};
  const db=runtime().DB;
  try {
    await db.prepare("INSERT OR IGNORE INTO maintenance_state(name,last_run_at) VALUES ('allocation-history-v2',?)").bind(now).run();
    const epoch=await db.prepare("SELECT last_run_at FROM maintenance_state WHERE name='allocation-history-v2'").first<{last_run_at:number}>();
    if(!epoch?.last_run_at || now-epoch.last_run_at<86400000) return fallback;
    const history=await db.prepare(yieldSql).bind(Math.max(epoch.last_run_at,now-70*3600000),now).all();
    const scores=cityScores(history.results);
    if(!Object.keys(scores).length) return fallback;
    const previous=await db.prepare(`SELECT j.id,json_extract(j.config_json,'$.allocationMode') AS mode
      FROM scan_rotation_runs r JOIN scan_jobs j ON r.job_id=j.id
      WHERE r.schedule_date LIKE ? AND r.status='completed' AND j.created_at>=?
      ORDER BY j.id DESC LIMIT 1`).bind('%-'+slot,now-30*3600000).first<{id:number;mode:string}>();
    if(previous && ['canary','weighted'].includes(previous.mode)) {
      const proof=await db.prepare(`WITH regular AS (
        SELECT id,country,city,status,completed_agent_id FROM scan_targets
        WHERE job_id=?1 AND cycle=0 AND verification_kind=''
        UNION ALL SELECT h.id,h.country,h.city,h.status,h.completed_agent_id FROM scan_target_history h
        WHERE h.job_id=?1 AND h.cycle=0 AND h.verification_kind=''
          AND NOT EXISTS (SELECT 1 FROM scan_targets t WHERE t.id=h.id))
        SELECT COUNT(DISTINCT country||'/'||city) AS total,
          COUNT(DISTINCT CASE WHEN status='completed' THEN country||'/'||city END) covered,
          SUM(status='failed') failures,
          COUNT(DISTINCT CASE WHEN status='completed' AND completed_agent_id='agent-libra-a6ee0460'
            AND id IN (SELECT target_id FROM mushroom_observations WHERE agent_id='agent-libra-a6ee0460'
              AND received_at>=?2 AND level IN (3,4)) THEN id END) accepted FROM regular`)
        .bind(previous.id,Math.floor((now-30*3600000)/1000)).first<{total:number;covered:number;failures:number;accepted:number}>();
      if(proof && proof.total>0 && proof.covered>=.95*proof.total && !proof.failures && proof.accepted>=3)
        return {mode:'weighted',scores,weights:await speeds(ids,now)};
    }
    return {mode:'canary',scores,weights:{}};
  } catch { return fallback; }
}

async function speeds(ids:string[], now:number) {
  try {
    const data=await runtime().DB.prepare(effortSql).bind(now-24*3600000,now).all();
    return capacity(data.results,ids);
  } catch { return capacity([],ids); }
}

// Keep each country contiguous. Visit the nearest remaining country from
// the previous capital/first city, using angular distance across the dateline.
function orderPacks(plan:BalancedRotation) {
  const centers=new Map<string,readonly [string,number,number]>(COUNTRY_PACK_CATALOG.map(p=>[p.id,p.cities[0]]));
  for(const route of plan.assignments) {
    for(let i=1;i<route.packs.length;i++) {
      const [,lat,lng]=centers.get(route.packs[i-1])!;
      const rad=Math.PI/180;
      function distance(id:string) {
        const [,y,x]=centers.get(id)!;
        return Math.sin((lat-y)*rad/2)**2+Math.cos(lat*rad)*Math.cos(y*rad)*Math.sin((lng-x)*rad/2)**2;
      }
      const tail=route.packs.slice(i).sort((a,b)=>distance(a)-distance(b));
      route.packs.splice(i,tail.length,...tail);
    }
  }
  return plan;
}

async function balancedPlan(agentIds: string[], now: number, manual = false, weights:Record<string,number> = {}): Promise<BalancedRotation> {
  const planner = manual ? planManualRedeploy : planDailyRotation;
  const provisional = planner(agentIds, now) as BalancedRotation;
  const latest = await runtime().DB.prepare("SELECT config_json FROM scan_jobs ORDER BY id DESC LIMIT 1")
    .first<{config_json: string}>();
  let base: unknown = {};
  try { base = JSON.parse(latest?.config_json ?? "{}"); } catch { /* defaults */ }
  const packs = [...new Set(provisional.assignments.flatMap(a=>a.packs))] as string[];
  const config = scanConfig(base, packs, agentIds.length, provisional.slot, provisional.assignments,
    coverageTrialFor(provisional, manual));
  // Berlin redistributes its owner's fixed budget, so base per-pack valid
  // point counts are the balancing cost, before that intra-route transfer.
  const baseline = {...config, rotationCitySampling: undefined};
  const key = JSON.stringify(baseline);
  let workloads = workloadCache.get(key);
  if (!workloads) {
    const counts = new Map<string, number>();
    for (const target of buildScanPlan(baseline).targets)
      counts.set(target.country, (counts.get(target.country) ?? 0) + 1);
    workloads = Object.fromEntries(packs.map(id=>[id, counts.get(packNames([id])[0]) ?? 0]));
    if (workloadCache.size >= 8) workloadCache.clear();
    workloadCache.set(key, workloads);
  }
  if(manual) return planner(agentIds, now, workloads) as BalancedRotation;
  const result=planDailyRotation(agentIds,now,workloads,weights) as BalancedRotation;
  return Object.keys(weights).length ? orderPacks(result) : result;
}

function packNames(packIds: string[]) {
  return packIds.map((id) => {
    const pack = COUNTRY_PACK_CATALOG.find((item) => item.id === id);
    if (!pack) throw new Error(`輪替區域不存在：${id}`);
    return pack.name;
  });
}

function scanConfig(base: unknown, packs: string[], agentCount: number, slot: string,
  assignments: Array<{packs:string[]}>, coverageTrial?: ScanConfig["rotationCoverageTrial"]): ScanConfig {
  const previous = base && typeof base === "object" ? base as Record<string, unknown> : {};
  const cities = packs.reduce((count, id) => count +
    (COUNTRY_PACK_CATALOG.find((pack) => pack.id === id)?.cities.length ?? 0), 0);
  // Budget up to 600 points per eligible Agent in the first pass. Keep at
  // least one point per city even when only one Agent is available.
  // Noon limits each city to 21 so threefold Berlin fits the 4 km footprint
  // in every 1 km grid phase.
  const perCityLimit = slot === "emea" ? 21 : 32;
  const samplesPerCity = Math.max(1, Math.min(perCityLimit,
    Math.floor(600 * Math.max(1, agentCount) / Math.max(1, cities))));
  return normalizeScanConfig({
    ...previous,
    cityScores: undefined,
    mode: "auto",
    countryPacks: packs,
    // Scheduled fleet coverage always returns to the 1km global profile.
    // Do not inherit a one-off 500m precision run into a scheduled rotation
    // rotation, otherwise the queue can unexpectedly grow fourfold.
    scanProfile: "global",
    // Keep larger configured footprints and reserve enough space at noon
    // for Berlin's threefold weighting without exceeding its route budget.
    radiusKm: Math.max(slot === "emea" ? 4 : 3, Number(previous.radiusKm ?? 8)),
    rotationSamplesPerCity: samplesPerCity,
    rotationCoverageTrial: (
      (slot === "asia" && coverageTrial === "bangkok-outer-20261121") ||
      (slot === "americas" && coverageTrial === "kansas-city-4km")
    ) ? coverageTrial : undefined,
    // Explicitly clear inherited weighting outside noon's EMEA window.
    rotationCitySampling: slot==='emea' ? {policy:'berlin-3x-v1',
      donorCountries:packNames(assignments.find(route=>route.packs.includes('de'))?.packs??[])} : undefined,
    loop: true,
  });
}

async function stopActiveJobs(now: number, slotLabel: string) {
  const db = runtime().DB;
  const guard="NOT EXISTS(SELECT 1 FROM controller_dispatches WHERE state='active') AND " +
    "NOT EXISTS(SELECT 1 FROM scan_targets WHERE verification_kind<>'' AND status IN ('queued','leased'))";
  await db.batch([
    db.prepare(`UPDATE scan_targets SET status='cancelled', lease_agent_id='',
      lease_token='', lease_expires_at=0, updated_at=?
      WHERE ${guard} AND status IN ('queued','leased') AND job_id IN (
        SELECT id FROM scan_jobs WHERE status IN ('queued','running','paused')
      )`).bind(now),
    db.prepare(`UPDATE scan_jobs SET status='cancelled', finished_at=?, updated_at=?,
      message=? WHERE ${guard} AND status IN ('queued','running','paused')`)
      .bind(now, now, `${slotLabel} 自動換區，舊工作已結束`),
    db.prepare(`UPDATE scan_agents SET current_job_id=NULL, current_target_id=NULL,
      updated_at=? WHERE ${guard} AND current_job_id IS NOT NULL`).bind(now),
  ]);
  const active=await db.prepare("SELECT COUNT(*) AS count FROM controller_dispatches WHERE state='active'").first<{count:number}>();
  if(Number(active?.count??0)>0)throw new Error('正式複查回程驗收尚未完成，保留原工作並延後換區');
  const pending=await db.prepare("SELECT COUNT(*) AS count FROM scan_targets WHERE verification_kind<>'' AND status IN ('queued','leased')")
    .first<{count:number}>();
  if(Number(pending?.count??0)>0)throw new Error('正式複查目標尚未完成，保留原工作並延後換區');
}

export async function ensureDailyRotation(now = Date.now()) {
  await ensureSchema();
  const db = runtime().DB;
  const setting = await db.prepare("SELECT * FROM scan_rotation_settings WHERE id=1")
    .first<RotationSettingRow>();
  if (!setting?.enabled) return null;

  const agents = await eligibleAgents(now, true);
  if (!agents.length) return null;

  // Notification verification is time-sensitive and must finish before the
  // daily route rebuild cancels the scan job that owns those targets.
  // A return and post-return observation belong to the same durable dispatch.
  // Do not cancel them at the scheduled switch after the last candidate ACK.
  const activeDispatch = await db.prepare("SELECT COUNT(*) AS count FROM controller_dispatches WHERE state='active'")
    .first<{count:number}>();
  if(Number(activeDispatch?.count??0)>0)return null;
  const pendingVerification = await db.prepare(`SELECT COUNT(*) AS count
    FROM scan_targets
    WHERE verification_kind<>''
      AND status IN ('queued','leased')`)
    .first<{ count: number }>();
  if (Number(pendingVerification?.count ?? 0) > 0) return null;

  const window = rotationWindow(now);
  const existing = await db.prepare(
    "SELECT * FROM scan_rotation_runs WHERE schedule_date=?",
  ).bind(window.scheduleDate).first<RotationRunRow>();
  let lockAcquired = false;
  if (existing?.status === "completed") {
    // Preserve the in-flight window while Virgo rejoins. Apply the new packs
    // and roster at the operator-requested next scheduled switch, not on poll.
    if (holdCurrentRegionAssignments(now)) return existing;

    // A manual scan job deliberately replaces the automatic route for the
    // current time window.  Agent polls call this function before every task
    // claim; without this guard, a changed active-agent set can reacquire the
    // completed daily-rotation record, leave it "running", and make every
    // agent return idle until the stale-lock timeout.  Let the operator's
    // active job run until the next scheduled window instead.
    const operatorJob = await db.prepare(`SELECT id FROM scan_jobs
      WHERE status IN ('queued','running','paused') AND id<>?
      ORDER BY id DESC LIMIT 1`).bind(existing.job_id ?? 0).first<{ id: number }>();
    if (operatorJob) return existing;

    const existingPlan = JSON.parse(existing.assignments_json) as BalancedRotation["assignments"];
    if (existingPlan.some(route => route.id.endsWith(REGION_PLAN_REVISION + '-manual'))) return existing;
    if (existingPlan.length && existingPlan.every(route=>route.id.endsWith(REGION_PLAN_REVISION))) {
      const ids = agents.map(a=>a.id);
      if (sameRoster(existingPlan, ids) || !existing.job_id) return existing;
      // The live queue is authoritative. Change preferences only, never a lease,
      // cycle, completed point, or an operator job. Late joins can borrow work.
      const remaining = await db.prepare(`SELECT country, COUNT(*) AS n FROM scan_targets
        WHERE job_id=? AND cycle=(SELECT cycle FROM scan_jobs WHERE id=?)
          AND status='queued' AND verification_kind='' AND required_agent_id='' GROUP BY country`)
        .bind(existing.job_id, existing.job_id).all<{country:string;n:number}>();
      if (!remaining.results.length) return existing;
      const counts = new Map(remaining.results.map((row:{country:string;n:number})=>[row.country,row.n]));
      const loads = Object.fromEntries(COUNTRY_PACK_CATALOG.map(p=>[p.id,counts.get(p.name)??0.001]));
      const job=await db.prepare("SELECT json_extract(config_json,'$.allocationMode') AS mode FROM scan_jobs WHERE id=?")
        .bind(existing.job_id).first<{mode:string}>();
      const updated=planDailyRotation(ids,now,loads,job?.mode==='weighted'?await speeds(ids,now):{}) as BalancedRotation;
      const expectedPlan = (job?.mode==='weighted'?orderPacks(updated):updated).assignments.map(route=>({
        ...route, countries:packNames(route.packs),
      }));
      const guard = `EXISTS (SELECT 1 FROM scan_rotation_runs r JOIN scan_jobs j ON j.id=r.job_id
        WHERE r.schedule_date=? AND r.status='completed' AND r.job_id=? AND r.assignments_json=?
        AND j.status IN ('running','queued'))
        AND NOT EXISTS (SELECT 1 FROM controller_dispatches WHERE state='active')
        AND NOT EXISTS (SELECT 1 FROM scan_targets WHERE verification_kind<>'' AND status IN ('queued','leased'))`;
      const args = [window.scheduleDate,existing.job_id,existing.assignments_json];
      await db.batch([
        ...expectedPlan.map(route=>db.prepare(`UPDATE scan_agents SET region_tags_json=?,updated_at=?
          WHERE id=? AND enabled=1 AND paused=0 AND ${guard}`)
          .bind(JSON.stringify(route.countries),now,route.agentId,...args)),
        db.prepare(`UPDATE scan_rotation_runs SET assignments_json=?,updated_at=?,message='保留進度，重新分配剩餘路線'
          WHERE schedule_date=? AND ${guard}`).bind(JSON.stringify(expectedPlan),now,window.scheduleDate,...args),
      ]);
      return db.prepare("SELECT * FROM scan_rotation_runs WHERE schedule_date=?")
        .bind(window.scheduleDate).first<RotationRunRow>();
    }
    // Only an incompatible plan revision requires a new queue.
    const claim=await db.prepare(`UPDATE scan_rotation_runs SET status='running',updated_at=?
      WHERE schedule_date=? AND status='completed' AND assignments_json=?`)
      .bind(now,window.scheduleDate,existing.assignments_json).run();
    if (!claim.meta.changes) return existing;
    lockAcquired=true;
  }

  if (!lockAcquired) {
    const inserted = await db.prepare(`INSERT OR IGNORE INTO scan_rotation_runs (
        schedule_date, status, assignments_json, message, created_at, updated_at
      ) VALUES (?, 'running', '[]', '準備每日自動換區', ?, ?)`)
      .bind(window.scheduleDate, now, now).run();
    lockAcquired = Boolean(inserted.meta.changes);
  }
  if (!lockAcquired) {
    const acquired = await db.prepare(`UPDATE scan_rotation_runs SET
        status='running', message='重新執行未完成的每日換區', updated_at=?
      WHERE schedule_date=? AND status<>'completed'
        AND (status='failed' OR updated_at<?)`)
      .bind(now, window.scheduleDate, now - LOCK_STALE_MS).run();
    if (!acquired.meta.changes) {
      return db.prepare("SELECT * FROM scan_rotation_runs WHERE schedule_date=?")
        .bind(window.scheduleDate).first<RotationRunRow>();
    }
  }

  try {
    const ids=agents.map(a=>a.id);
    const evidence=await allocationEvidence(now,window.slot,ids);
    const planned=await balancedPlan(ids,now,false,evidence.weights);
    const latest = await db.prepare("SELECT config_json FROM scan_jobs ORDER BY id DESC LIMIT 1")
      .first<{ config_json: string }>();
    let previousConfig: unknown = {};
    try {
      previousConfig = JSON.parse(latest?.config_json ?? "{}");
    } catch {
      previousConfig = {};
    }
    const assignments = planned.assignments.map((assignment) => ({
      ...assignment,
      countries: packNames(assignment.packs),
    }));
    const selectedPacks = [...new Set(assignments.flatMap((item) => item.packs))];
    const config = scanConfig(previousConfig, selectedPacks, assignments.length, planned.slot, assignments,
      coverageTrialFor(planned));
    const trial=assignments.find(a=>a.agentId==='agent-libra-a6ee0460');
    const allowed=new Set(evidence.mode==='weighted'?assignments.flatMap(a=>a.countries):trial?.countries??[]);
    const candidates=Object.entries(evidence.scores).filter(([key])=>allowed.has(JSON.parse(key)[0]));
    const scores=Object.fromEntries(candidates);
    config.allocationMode=evidence.mode==='weighted'?'weighted':'shadow';
    if(!config.rotationCoverageTrial && Object.keys(scores).length>=2) {
      config.cityScores=scores;
      config.allocationMode=evidence.mode;
    }
    const { regions, targets } = buildScanPlan(config, null);
    if(config.allocationMode==='canary'){
      const baseline=buildScanPlan({...config,cityScores:undefined},null);
      const differs=baseline.targets.some((t,i)=>t.city!==targets[i]?.city || t.pointIndex!==targets[i]?.pointIndex);
      if(!differs) {
        config.allocationMode='shadow';
        delete config.cityScores;
      }
    }

    const slotLabel = planned.slot === "asia" ? "每日 04:00" :
      planned.slot === "emea" ? "每日 12:00" : "每日 20:00";
    await stopActiveJobs(now, slotLabel);
    const created = await db.prepare(`INSERT INTO scan_jobs (
        status, config_json, plan_json, total_points, loop, message,
        created_at, updated_at
      ) VALUES ('queued', ?, ?, ?, 1, ?, ?, ?) RETURNING id`)
      .bind(JSON.stringify(config), JSON.stringify(targets), targets.length,
        `${slotLabel} 輪替 ${planned.localDate}：等待 Agent 接手`, now, now)
      .first<{ id: number }>();
    const jobId = Number(created?.id ?? 0);
    if (!jobId) throw new Error("無法建立每日輪替工作");
    await materializeTargets(jobId, targets);

    const updates = assignments.map((assignment) =>
      db.prepare(`UPDATE scan_agents SET region_tags_json=?, current_job_id=NULL,
        current_target_id=NULL, updated_at=? WHERE id=? AND enabled=1`)
        .bind(JSON.stringify(assignment.countries), now, assignment.agentId));
    if (updates.length) await db.batch(updates);
    const summary = assignments.map((item) =>
      `${item.agentId}=${item.label}(${item.cityCount} 城)`).join("；");
    await db.prepare(`UPDATE scan_rotation_runs SET status='completed', job_id=?,
        assignments_json=?, message=?, updated_at=? WHERE schedule_date=?`)
      .bind(jobId, JSON.stringify(assignments), summary, Date.now(), planned.scheduleDate).run();
    await appendScanLog(jobId, "info",
      `${slotLabel} 自動換區：${summary}；共 ${regions.length} 城、${targets.length} 點`);
    return db.prepare("SELECT * FROM scan_rotation_runs WHERE schedule_date=?")
      .bind(planned.scheduleDate).first<RotationRunRow>();
  } catch (error) {
    const message = error instanceof Error ? error.message : "每日換區失敗";
    await db.prepare(`UPDATE scan_rotation_runs SET status='failed', message=?, updated_at=?
      WHERE schedule_date=?`).bind(message.slice(0, 800), Date.now(), window.scheduleDate).run();
    throw error;
  }
}

export async function rotationStatus(now = Date.now()) {
  await ensureDailyRotation(now);
  const db = runtime().DB;
  const window = rotationWindow(now);
  const [setting, run] = await Promise.all([
    db.prepare("SELECT * FROM scan_rotation_settings WHERE id=1").first<RotationSettingRow>(),
    db.prepare("SELECT * FROM scan_rotation_runs WHERE schedule_date=?")
      .bind(window.scheduleDate).first<RotationRunRow>(),
  ]);
  let assignments: unknown[] = [];
  try {
    const parsed = JSON.parse(run?.assignments_json ?? "[]");
    if (Array.isArray(parsed)) assignments = parsed;
  } catch {
    assignments = [];
  }
  return {
    enabled: Boolean(setting?.enabled),
    timezone: setting?.timezone ?? "Asia/Taipei",
    // The legacy DB field is retained for compatibility; the plan now owns
    // all three switch times, so do not report the old 07:30 value as active.
    switch_minute: 4 * 60,
    schedule_date: window.scheduleDate,
    next_switch_at: window.nextSwitchAt,
    status: run?.status ?? "pending",
    job_id: run?.job_id == null ? null : Number(run.job_id),
    assignments,
    message: run?.message ?? "等待 04:00 / 12:00 / 20:00 換區",
  };
}

export async function redeployDailyRotation(now = Date.now()) {
  await ensureSchema();
  const db = runtime().DB;
  const activeDispatch=await db.prepare("SELECT COUNT(*) AS count FROM controller_dispatches WHERE state='active'")
    .first<{count:number}>();
  if(Number(activeDispatch?.count??0)>0)throw new Error('正式複查尚未完成回程驗收，請先對帳結案');
  const setting = await db.prepare("SELECT * FROM scan_rotation_settings WHERE id=1")
    .first<RotationSettingRow>();
  if (!setting?.enabled) throw new Error("每日自動換區未啟用");

  const agents = await eligibleAgents(now);
  if (!agents.length) throw new Error("目前沒有可重新分配的在線 Agent");

  const pendingVerification = await db.prepare(`SELECT COUNT(*) AS count
    FROM scan_targets
    WHERE verification_kind<>''
      AND status IN ('queued','leased')`)
    .first<{ count: number }>();
  if (Number(pendingVerification?.count ?? 0) > 0) {
    throw new Error('正式複查目標仍在排隊或租用，保留原工作並延後重新分配');
  }

  const planned = await balancedPlan(agents.map((agent) => agent.id), now, true);
  const latest = await db.prepare("SELECT config_json FROM scan_jobs ORDER BY id DESC LIMIT 1")
    .first<{ config_json: string }>();
  let previousConfig: unknown = {};
  try {
    previousConfig = JSON.parse(latest?.config_json ?? "{}");
  } catch {
    previousConfig = {};
  }
  const assignments = planned.assignments.map((assignment) => ({
    ...assignment,
    countries: packNames(assignment.packs),
  }));
  const selectedPacks = [...new Set(assignments.flatMap((item) => item.packs))];
  const config = scanConfig(previousConfig, selectedPacks, assignments.length, planned.slot, assignments,
    coverageTrialFor(planned, true));
  const { regions, targets } = buildScanPlan(config, null);

  await stopActiveJobs(now, "手動重新分配");
  const created = await db.prepare(`INSERT INTO scan_jobs (
      status, config_json, plan_json, total_points, loop, message,
      created_at, updated_at
    ) VALUES ('queued', ?, ?, ?, 1, ?, ?, ?) RETURNING id`)
    .bind(JSON.stringify(config), JSON.stringify(targets), targets.length,
      "手動重新分配：等待 Agent 接手", now, now)
    .first<{ id: number }>();
  const jobId = Number(created?.id ?? 0);
  if (!jobId) throw new Error("無法建立手動重新分配工作");
  await materializeTargets(jobId, targets);

  const updates = assignments.map((assignment) =>
    db.prepare(`UPDATE scan_agents SET region_tags_json=?, current_job_id=NULL,
      current_target_id=NULL, updated_at=? WHERE id=? AND enabled=1`)
      .bind(JSON.stringify(assignment.countries), now, assignment.agentId));
  if (updates.length) await db.batch(updates);
  const summary = assignments.map((item) =>
    `${item.agentId}=${item.label}(${item.cityCount} 城)`).join("；");
  await appendScanLog(jobId, "info",
    `手動重新分配：${summary}；共 ${regions.length} 城、${targets.length} 點；下次仍依原排程換區`);
  return {
    job_id: jobId,
    assignments,
    regions: regions.length,
    points: targets.length,
    next_switch_at: planned.nextSwitchAt,
  };
}
