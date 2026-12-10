import {BACKUP_MS, DRY_RUN_MS, CATCH_UP_ROWS} from './history-retention.mjs';

const POLICY = 'history-retention-v1-policy';
const HISTORY = 'history-retention-v1-run';
const DRAIN = 'history-retention-v1-backup-drain';
const LOCK_MS = 300000;

export async function readExpiredBackupDrain(db) {
  const row = await db.prepare('SELECT * FROM maintenance_state WHERE name=?').bind(DRAIN).first();
  return {
    lastRunAt:Number(row?.last_run_at||0), lastSucceededAt:Number(row?.last_succeeded_at||0),
    lastFailedAt:Number(row?.last_failed_at||0), deleted:Number(row?.last_deleted||0),
    consecutiveFailures:Number(row?.consecutive_failures||0),
    hasMore:row && row.last_run_at===row.last_succeeded_at ? !!row.pending : null,
  };
}

// Operator-only collection of already-expired recovery copies. No live-row
// archival, JSON payload reads, other-table inventory or new scheduled work.
export async function drainExpiredBackups(db, now=Date.now(), options={}) {
  const clock=options.clock||Date.now, began=clock();
  const policy=await db.prepare('SELECT last_run_at FROM maintenance_state WHERE name=?').bind(POLICY).first();
  if(!policy || !(policy.last_run_at>0 && policy.last_run_at<=now-DRY_RUN_MS))
    return {active:false,busy:false,runAt:now,deleted:0,hasMore:null};
  const owner=crypto.randomUUID();
  await db.prepare("INSERT OR IGNORE INTO history_retention_lock(id,owner,expires_at,last_started_at) VALUES(1,'',0,0)").run();
  // Share the history owner fence and rolling-deploy legacy guard, but retain
  // the ordinary run's start marker. A GC-only pass must not claim that a full
  // history pass succeeded or make its early release look like a legacy run.
  const claim=await db.prepare(`UPDATE history_retention_lock SET owner=?,expires_at=?,
    last_started_at=COALESCE((SELECT last_run_at FROM maintenance_state WHERE name=?),0)
    WHERE id=1 AND expires_at<=? AND NOT EXISTS(SELECT 1 FROM maintenance_state
      WHERE name=? AND last_run_at>? AND last_run_at<>history_retention_lock.last_started_at)`)
    .bind(owner,now+LOCK_MS,HISTORY,now,HISTORY,now-LOCK_MS).run();
  if(!claim.meta.changes)return {active:true,busy:true,runAt:now,deleted:0,hasMore:null};
  let deleted=0;
  const maxMs=Math.max(0,Math.min(Number.isFinite(options.maxMs)?options.maxMs:8000,8000));
  const owned=async()=>!!await db.prepare('SELECT id FROM history_retention_lock WHERE id=1 AND owner=? AND expires_at>?')
    .bind(owner,clock()).first();
  try {
    await db.prepare('INSERT OR IGNORE INTO maintenance_state(name) VALUES(?)').bind(DRAIN).run();
    await db.prepare('UPDATE maintenance_state SET last_run_at=? WHERE name=?').bind(now,DRAIN).run();
    while(deleted<CATCH_UP_ROWS && clock()-began<maxMs) {
      if(!await owned())throw Error('history owner lost');
      const limit=Math.min(500,CATCH_UP_ROWS-deleted);
      const result=await db.prepare(`DELETE FROM retention_backups WHERE (table_name,row_key) IN
        (SELECT table_name,row_key FROM (
          SELECT table_name,row_key FROM (SELECT table_name,row_key FROM retention_backups INDEXED BY retention_backups_archived_idx
            WHERE archived_at<=? ORDER BY archived_at LIMIT ?)
          UNION
          SELECT table_name,row_key FROM (SELECT table_name,row_key FROM retention_backups INDEXED BY retention_backups_expiry_idx
            WHERE expires_at<=? ORDER BY expires_at LIMIT ?)
        ) LIMIT ?)
        AND EXISTS(SELECT 1 FROM history_retention_lock WHERE id=1 AND owner=? AND expires_at>?)`)
        .bind(now-BACKUP_MS,limit,now,limit,limit,owner,clock()).run();
      const count=Number(result.meta.changes);
      if(!Number.isSafeInteger(count)||count<0||count>limit)throw Error('invalid deletion receipt');
      deleted+=count;
      if(count<limit)break;
    }
    if(!await owned())throw Error('history owner lost');
    // Two indexed existence checks replace a repeated full backlog census.
    const remaining=await db.prepare(`SELECT
      EXISTS(SELECT 1 FROM retention_backups INDEXED BY retention_backups_archived_idx WHERE archived_at<=? LIMIT 1)
      OR EXISTS(SELECT 1 FROM retention_backups INDEXED BY retention_backups_expiry_idx WHERE expires_at<=? LIMIT 1) AS more`)
      .bind(now-BACKUP_MS,now).first();
    if(!remaining || ![0,1].includes(Number(remaining.more)))throw Error('invalid remainder receipt');
    const hasMore=!!remaining.more;
    const statements=[db.prepare(`UPDATE maintenance_state SET last_succeeded_at=?,last_deleted=?,pending=?,
      consecutive_failures=0,last_duration_ms=?,last_failure_stage='' WHERE name=? AND last_run_at=?
      AND EXISTS(SELECT 1 FROM history_retention_lock WHERE id=1 AND owner=? AND expires_at>?)`)
      .bind(now,deleted,hasMore?1:0,clock()-began,DRAIN,now,owner,clock())];
    // Only publish a fresh zero when the indexed predicate proves it. While
    // work remains, the existing count and checked_at stay explicitly stale.
    if(!hasMore)statements.push(db.prepare(`INSERT INTO retention_table_stats
      (table_name,eligible_count,oldest_eligible_at,deleted_last_run,checked_at,last_error)
      SELECT 'retention_backups',0,NULL,?,? ,'' WHERE EXISTS
        (SELECT 1 FROM history_retention_lock WHERE id=1 AND owner=? AND expires_at>?)
      ON CONFLICT(table_name) DO UPDATE SET eligible_count=0,oldest_eligible_at=NULL,
        deleted_last_run=excluded.deleted_last_run,checked_at=excluded.checked_at,last_error=''`)
      .bind(deleted,now,owner,clock()));
    statements.push(db.prepare("UPDATE history_retention_lock SET owner='',expires_at=0 WHERE id=1 AND owner=? AND expires_at>?")
      .bind(owner,clock()));
    const receipts=await db.batch(statements);
    if(!receipts[0]?.meta.changes)throw Error('completion owner lost');
    return {active:true,busy:false,runAt:now,deleted,hasMore,maxRows:CATCH_UP_ROWS};
  }catch(error) {
    // Preserve partial committed deletion evidence and the existing five-minute
    // backoff; an incomplete request must never advertise successful completion.
    try {await db.prepare(`UPDATE maintenance_state SET last_failed_at=?,last_deleted=?,
      consecutive_failures=consecutive_failures+1,last_failure_stage='backup_drain',last_duration_ms=?
      WHERE name=? AND last_run_at=? AND EXISTS(SELECT 1 FROM history_retention_lock WHERE id=1 AND owner=?)`)
      .bind(now,deleted,clock()-began,DRAIN,now,owner).run();}catch { /* retain last confirmed receipt */ }
    throw error;
  }
}
