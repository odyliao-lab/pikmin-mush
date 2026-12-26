import {
  controllerAuthorized, ensureSchema, maintenanceAuthorized,
  noStoreJson, readMushroomRetentionStatus, runMushroomRetention, runtime,
  checkMaintenanceHealth,
} from "../../../../lib/cloud";
import {readHistoryRetention,runHistoryRetention} from '../../../../lib/history-retention.mjs';
import {pendingUploadState} from '../../../../lib/upload-pending.mjs';
import {currentPowerHold} from '../../../../lib/fleet-policy.mjs';

const UPLOAD_STALE_MS = 2 * 60 * 60 * 1000;
const MAINTENANCE_STALE_SECONDS = 30 * 60;

const diagnosticNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

async function snapshot() {
  const now = Date.now();
  const retention = await readMushroomRetentionStatus();
  const agents = await runtime().DB.prepare(`SELECT id, display_name, enabled, paused,
      last_seen, last_data_at, current_job_id, current_target_id, created_at,
      COALESCE((SELECT verification_kind FROM scan_targets t WHERE t.id=a.current_target_id),'') AS verification_kind,
      ${currentPowerHold} AS power_hold
    FROM scan_agents a ORDER BY id`).all<{
    id: string; display_name: string; enabled: number; paused: number;
    last_seen: number; last_data_at: number; created_at: number; current_job_id: number | null;
    current_target_id: number | null; power_hold: number; verification_kind: string;
  }>();
  const uploads = await runtime().DB.prepare(`SELECT agent_id, MAX(at) AS last_upload_at
    FROM scan_agent_events WHERE event_type='upload' AND at>=? GROUP BY agent_id`)
    .bind(now - 24 * 60 * 60 * 1000).all<{ agent_id: string; last_upload_at: number }>();
  const uploadedAt = new Map((uploads.results ?? []).map(row => [row.agent_id, row.last_upload_at]));
  const samples = await runtime().DB.prepare(`SELECT agent_id,at,detail FROM scan_agent_events
    WHERE event_type='heartbeat' AND at>=? ORDER BY at DESC LIMIT 5000`)
    .bind(now - 3 * 60 * 60 * 1000).all<{agent_id:string;at:number;detail:string}>();
  const fleet = (agents.results ?? []).map(agent => {
    const pending = (samples.results ?? []).filter(row=>row.agent_id===agent.id).map(row=>{
      let pendingBytes:unknown=null;
      try {pendingBytes=JSON.parse(row.detail).pendingBytes;} catch {}
      return {at:Number(row.at),pendingBytes};
    });
    const pendingState=pendingUploadState(pending,now,uploadedAt.get(agent.id)??0);
    return {
    id: agent.id, name: agent.display_name, enabled: !!agent.enabled,
    paused: !!agent.paused, powerHold: !!agent.power_hold, verificationKind: agent.verification_kind,
    lastSeen: agent.last_seen, lastAcceptedDataAt: agent.last_data_at,
    lastAcceptedUploadAt: uploadedAt.get(agent.id) ?? 0,
    currentJobId: agent.current_job_id, currentTargetId: agent.current_target_id,
    uploadSilent: !!agent.enabled && !agent.paused && !!agent.current_job_id &&
      now - agent.created_at > UPLOAD_STALE_MS &&
      now - (uploadedAt.get(agent.id) ?? 0) > UPLOAD_STALE_MS,
    uploadPendingState:pendingState,
    uploadStalled:!!agent.enabled && !agent.paused && pendingState==='stalled',
  };});
  const history = await readHistoryRetention(runtime().DB);
  return {
    now, retention, history, fleet,
    alerts: {
      maintenanceStale: !retention.lastSucceededAt ||
        now / 1000 - retention.lastSucceededAt > MAINTENANCE_STALE_SECONDS,
      maintenanceFailing: retention.consecutiveFailures >= 2,
      retentionBacklog: retention.pending > 0 || retention.lastBatchSaturated,
      historyRetentionFailing: history.tables.some(table => Boolean(table.last_error)),
      uploadSilentAgents: fleet.filter(agent => agent.uploadStalled).map(agent => agent.id),
      uploadDataGapAgents: fleet.filter(agent => agent.uploadSilent).map(agent => agent.id),
      uploadPendingUnknownAgents: fleet.filter(agent => agent.enabled && !agent.paused && agent.uploadPendingState==='unknown').map(agent => agent.id),
    },
  };
}

export async function GET(request: Request) {
  if (!maintenanceAuthorized(request) && !controllerAuthorized(request)) {
    return noStoreJson({ error: "unauthorized" }, 401);
  }
  await ensureSchema();
  return noStoreJson(await snapshot());
}

export async function POST(request: Request) {
  if (!maintenanceAuthorized(request)) return noStoreJson({ error: "unauthorized" }, 401);
  const attemptedAtMs = Date.now();
  const event = request.headers.get('x-maintenance-event');
  const source = ['schedule', 'cloudflare-cron', 'workflow_dispatch'].includes(event ?? '') ? event : 'unknown';
  let stage = 'schema', reason = 'exception', sourceReceiptRecorded = false;
  let historyDetail: Record<string, unknown> | undefined;
  let completed: Awaited<ReturnType<typeof runMushroomRetention>> | undefined;
  let history: Awaited<ReturnType<typeof runHistoryRetention>> | undefined;
  try {
    await ensureSchema();
    stage = 'mushroom_run';
    completed = await runMushroomRetention();
    stage = 'mushroom_receipt';
    const mushroomNow = Date.now() / 1_000;
    reason = !Number.isFinite(completed.lastSucceededAt) || completed.lastSucceededAt <= 0 ? 'invalid_timestamp'
      : completed.lastSucceededAt > mushroomNow + 60 ? 'future_timestamp'
      : mushroomNow - completed.lastSucceededAt > 300 ? 'stale_receipt'
      : completed.consecutiveFailures > 0 ? 'recorded_failure' : '';
    if (reason) throw new Error('mushroom receipt rejected');
    stage = 'history_run'; reason = 'exception';
    history = await runHistoryRetention(runtime().DB, Date.now(), {
      onFailure(detail: Record<string, unknown>) {
        const steps = ['start', 'policy', 'backup_expiry', 'archive_and_delete', 'inventory',
          'backup_inventory', 'backlog', 'recovery_count', 'state', 'readback'];
        historyDetail = {
          step: typeof detail.step === 'string' && steps.includes(detail.step) ? detail.step : 'unknown',
          overloaded: detail.overloaded === true,
          failureRecorded: detail.failureRecorded === true,
          gcBatches: diagnosticNumber(detail.gcBatches), gcDeleted: diagnosticNumber(detail.gcDeleted),
          gcMs: diagnosticNumber(detail.gcMs), elapsedMs: diagnosticNumber(detail.elapsedMs),
        };
      },
    });
    stage = 'history_receipt';
    const now = Date.now();
    reason = !Number.isFinite(history.lastSucceededAt) || history.lastSucceededAt <= 0 ? 'invalid_timestamp'
      : history.lastSucceededAt > now + 60_000 ? 'future_timestamp'
      : now - history.lastSucceededAt > 300_000 ? 'stale_receipt'
      : history.lastSucceededAt < history.lastRunAt && !history.busy ? 'incomplete_run'
      : history.consecutiveFailures > 0 ? 'recorded_failure'
      : history.tables.some(table => Boolean(table.last_error)) ? 'table_failure' : '';
    if (reason) throw new Error('history receipt rejected');
    stage = 'source_receipt'; reason = 'exception';
    if (source === "schedule" || source === "cloudflare-cron") {
      const name = source === "schedule" ? 'mushroom-retention-scheduled' : 'mushroom-retention-independent';
      const db = runtime().DB;
      await db.prepare(`INSERT OR IGNORE INTO maintenance_state (name)
        VALUES (?)`).bind(name).run();
      await db.prepare(`UPDATE maintenance_state SET last_run_at=?
        WHERE name=?`).bind(Math.floor(Date.now() / 1_000), name).run();
      sourceReceiptRecorded = true;
    }
    stage = 'health';
    const health = await checkMaintenanceHealth();
    stage = 'snapshot';
    return noStoreJson({ ...await snapshot(), history, maintenanceHealth: health });
  } catch {
    // Fixed stages and numeric receipt summaries only: never exception messages,
    // request headers, database rows, remote bodies, URLs, or credentials.
    const maintenanceFailure = {
      ...(historyDetail ? {historyDetail} : {}),
      stage, reason, source, attemptedAtMs, observedAtMs: Date.now(), sourceReceiptRecorded,
      mushroomLastRunAt: diagnosticNumber(completed?.lastRunAt),
      mushroomLastSucceededAt: diagnosticNumber(completed?.lastSucceededAt),
      mushroomConsecutiveFailures: diagnosticNumber(completed?.consecutiveFailures),
      historyLastRunAtMs: diagnosticNumber(history?.lastRunAt),
      historyLastSucceededAtMs: diagnosticNumber(history?.lastSucceededAt),
      historyConsecutiveFailures: diagnosticNumber(history?.consecutiveFailures),
      historyBusy: typeof history?.busy === 'boolean' ? history.busy : null,
    };
    const diagnostic = JSON.stringify({event: 'maintenance_request_failed', ...maintenanceFailure});
    if (historyDetail) console.error(diagnostic);
    else console.warn(diagnostic);
    try { await checkMaintenanceHealth(); } catch { /* caller records failed request */ }
    return noStoreJson({ error: "maintenance failed", maintenanceFailure }, 503);
  }
}
