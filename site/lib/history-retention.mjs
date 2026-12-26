import {DAY_MS, RETENTION_DAYS, RETENTION_MS} from './retention-policy.mjs';

// Additional retention is isolated from game/auth/upload state. All identifiers
// originate in this allowlist, never in a request. Epochs exposed by this module
// are milliseconds; legacy mushroom timestamps are converted explicitly.
export const DAY = DAY_MS;
export const DRY_RUN_MS = 2 * DAY;
export const BACKUP_MS = RETENTION_MS;
const POLICY = 'history-retention-v1-policy';
const LEASE = 'history-retention-v1-run';
export const CATCH_UP_TARGET = 10000;
export const CATCH_UP_ROWS = 3000;
const ROUTINE_ROWS = 1500;
const CATCH_UP_BATCH_ROWS = 750;
const CATALOG_PAGE_ROWS = 1500;
export const ARCHIVE_BATCH_ROWS = 5000;
export const ARCHIVE_BATCH_BYTES = 2 * 1024 * 1024;
const LOCK_MS = 300000;
// Local admission limit, not a D1 quota. Check only between statements.
const GC_SQL_BUDGET_MS = 2000;
const JOB_ARCHIVE_FORMAT = 'scan-job-chunks-v1';
const JOB_CHUNK_TABLE = 'scan_jobs:chunks:v1';
const JOB_INPUT_BYTES = 900000;
const JOB_ARCHIVE_BYTES = 1500000;
const CHUNK_CODE_UNITS = 96000;
export const JOB_CLEANUP_PAGE = 100;
const pendingOf = tables => tables.filter(t=>t.managed==='extended'||t.managed==='backup').reduce((n,t)=>n+Number(t.eligible_count||0),0);

const closedJob = `job_id IN (SELECT id FROM scan_jobs WHERE
  status IN ('completed','cancelled','failed') AND finished_at>0 AND finished_at<?
  AND NOT EXISTS (SELECT 1 FROM scan_targets t WHERE t.job_id=scan_jobs.id
    AND t.status IN ('queued','leased')))`;
export const RULES = [
  {table:'scan_agent_events',key:'id',time:'at',days:RETENTION_DAYS,batch:500,boundedCount:true},
  {table:'agent_power_pauses',key:'key',time:'resumed_at',days:RETENTION_DAYS,batch:250,
    where:'resumed_at IS NOT NULL AND resumed_at<? AND received_at<?',bindings:2},
  {table:'copy_audit_events',key:'id',time:'at',days:RETENTION_DAYS,scale:1000,batch:250},
  {table:'public_usage_events',key:'id',time:'at',days:RETENTION_DAYS,scale:1000,batch:250},
  {table:'report_audit_events',key:'key',time:'at',days:RETENTION_DAYS,batch:250,
    where:`at<? AND NOT EXISTS (SELECT 1 FROM scan_targets t
      WHERE t.verification_batch=report_audit_events.batch AND t.status IN ('queued','leased'))`},
  {table:'scan_logs',key:'id',time:'at',days:RETENTION_DAYS,batch:250,
    where:`${closedJob} AND at<?`,bindings:2},
  {table:'scan_targets',key:'id',time:'updated_at',days:RETENTION_DAYS,batch:250,boundedCount:true,
    where:`${closedJob} AND status IN ('completed','failed','cancelled') AND updated_at<?`,bindings:2},
  {table:'scan_rotation_runs',key:'schedule_date',time:'updated_at',days:RETENTION_DAYS,batch:100,
    where:`updated_at<? AND status IN ('completed','failed')
      AND NOT EXISTS (SELECT 1 FROM scan_jobs j WHERE j.id=job_id
        AND j.status IN ('queued','running','paused'))`},
  {table:'scan_jobs',key:'id',time:'finished_at',days:RETENTION_DAYS,batch:5,
    where:`finished_at>0 AND finished_at<? AND status IN ('completed','cancelled','failed')
      AND id<>(SELECT MAX(id) FROM scan_jobs)
      AND NOT EXISTS (SELECT 1 FROM scan_targets t WHERE t.job_id=scan_jobs.id)
      AND NOT EXISTS (SELECT 1 FROM scan_logs l WHERE l.job_id=scan_jobs.id)
      AND NOT EXISTS (SELECT 1 FROM scan_target_history h WHERE h.job_id=scan_jobs.id)
      AND NOT EXISTS (SELECT 1 FROM scan_rotation_runs r WHERE r.job_id=scan_jobs.id)`},
  {table:'mushroom_challenges',key:'key',time:'first_recorded_at',days:RETENTION_DAYS,scale:1000,batch:1000,bindings:2,catalog:true,
    where:`first_recorded_at<? AND last_observed_at<?
      AND NOT EXISTS (SELECT 1 FROM mushroom_observations o WHERE o.challenge_key=mushroom_challenges.key)
      AND NOT EXISTS (SELECT 1 FROM mushrooms m WHERE m.id=mushroom_challenges.location_id
        AND COALESCE(m.start_ms,0)=mushroom_challenges.start_ms)`},
  {table:'mushroom_locations',key:'id',textKey:true,time:'last_recorded_at',days:RETENTION_DAYS,scale:1000,batch:500,catalog:true,
    where:`last_recorded_at<?
      AND NOT EXISTS (SELECT 1 FROM mushroom_challenges c WHERE c.location_id=mushroom_locations.id)
      AND NOT EXISTS (SELECT 1 FROM mushrooms m WHERE m.id=mushroom_locations.id)`},
].map(rule=>({...rule,managed:'extended'}));
export const INVENTORY = [
  {table:'mushrooms',time:'last_seen',days:RETENTION_DAYS,scale:1000,managed:'existing'},
  {table:'mushroom_observations',time:'received_at',days:RETENTION_DAYS,scale:1000,managed:'existing'},
  {table:'scan_target_history',time:'archived_at',days:RETENTION_DAYS,managed:'existing'},
  ...RULES.map(r=>({...r,managed:'extended'})),
  {table:'agent_upload_receipts',days:null,managed:'protected'},
  {table:'retention_backups',time:'archived_at',days:RETENTION_DAYS,managed:'backup',boundedCount:true,
    where:'(archived_at<=? OR expires_at<=?)'},
];
const identifier = name => `"${name.replaceAll('"','""')}"`;
function predicate(rule, now) {
  const cutoff = Math.floor((now-rule.days*DAY)/(rule.scale||1));
  if (rule.managed==='backup') return {sql:rule.where,args:[cutoff,now]};
  return {sql:rule.where||`${rule.time}<?`,args:Array(rule.bindings||1).fill(cutoff)};
}

const jobRule = RULES.find(rule => rule.table === 'scan_jobs');
const activePolicy = `EXISTS(SELECT 1 FROM maintenance_state
  WHERE name=? AND last_run_at>0 AND last_run_at<=?)`;
const noRetentionOwner = `NOT EXISTS(SELECT 1 FROM history_retention_lock
  WHERE id=1 AND expires_at>?)`;
const jobPage = (db, after, cutoff) => db.prepare(`SELECT id,status,finished_at,updated_at
  FROM scan_jobs WHERE id>? AND ${jobRule.where} ORDER BY id LIMIT ?`)
  .bind(after, cutoff, JOB_CLEANUP_PAGE + 1);

export async function listRemovableJobs(db, after, now=Date.now()) {
  const active = await db.prepare(`SELECT ${activePolicy} AS active`).bind(POLICY, now-DRY_RUN_MS).first();
  if (!active?.active) return {active:false, jobs:[], nextCursor:null};
  const {results} = await jobPage(db, after, now-jobRule.days*DAY).all();
  const jobs = results.slice(0, JOB_CLEANUP_PAGE);
  return {active:true, jobs, nextCursor:results.length>jobs.length ? jobs.at(-1).id : null};
}

async function archiveDigest(payload) {
  const bytes = new TextEncoder().encode(payload);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return {bytes:bytes.length, sha256:Array.from(digest, b=>b.toString(16).padStart(2,'0')).join('')};
}

function splitArchive(payload) {
  const chunks = [];
  for (let start=0; start<payload.length;) {
    let end = Math.min(start+CHUNK_CODE_UNITS, payload.length);
    // Keep a UTF-16 surrogate pair in a single bound text value.
    const last = payload.charCodeAt(end-1);
    if (last>=0xd800 && last<=0xdbff) end--;
    chunks.push(payload.slice(start,end));
    start=end;
  }
  return chunks;
}

export async function archiveSelectedJob(db, id, updatedAt, clock=Date.now) {
  if (!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(updatedAt)||updatedAt<0)
    throw Error('invalid job selection');
  const now = clock(), cutoff = now-jobRule.days*DAY, rowKey = String(id);
  const existing = await db.prepare(`SELECT row_json FROM retention_backups
    WHERE table_name='scan_jobs' AND row_key=? AND expires_at>? AND archived_at>?`).bind(rowKey,now,now-BACKUP_MS).first();
  if (existing) return {result:'archive_exists'};
  const {results:columns} = await db.prepare('PRAGMA table_info("scan_jobs")').all();
  if (!columns.some(c=>c.name==='id') || columns.length>60) throw Error('job schema unavailable');
  const fields = columns.map(c=>identifier(c.name));
  const textBytes = fields.map(field=>`CASE WHEN typeof(${field})='text' THEN length(CAST(${field} AS BLOB)) ELSE 0 END`).join('+');
  const supported = fields.map(field=>`(typeof(${field}) IN ('null','real','text') OR
    (typeof(${field})='integer' AND ${field} BETWEEN -9007199254740991 AND 9007199254740991))`).join(' AND ');
  // Apply the size/type bound before sending any row content to the Worker.
  const row = await db.prepare(`SELECT ${fields.join(',')} FROM scan_jobs
    WHERE id=? AND updated_at=? AND ${jobRule.where} AND (${supported}) AND (${textBytes})<=?`)
    .bind(id,updatedAt,cutoff,JOB_INPUT_BYTES).first();
  if (!row) return {result:'changed_or_unsupported'};
  if (columns.some(c=>!Object.hasOwn(row,c.name) ||
    (typeof row[c.name]==='number' && !Number.isFinite(row[c.name]))))
    return {result:'changed_or_unsupported'};
  const payload = JSON.stringify(row);
  const integrity = await archiveDigest(payload);
  if (integrity.bytes>JOB_ARCHIVE_BYTES) return {result:'changed_or_unsupported'};
  const chunks = splitArchive(payload);
  const token = crypto.randomUUID();
  const manifest = JSON.stringify({format:JOB_ARCHIVE_FORMAT, parts:chunks.length, ...integrity});
  const writeTime = clock();
  const expires = writeTime+BACKUP_MS;
  // The preview is not the deletion authority. Compare all live fields against
  // the snapshot and recheck policy, age, references and lease in the transaction.
  const unchanged = fields.map(field=>`${field} COLLATE BINARY IS ?`).join(' AND ');
  const bindings = columns.map(c=>row[c.name]);
  const header = db.prepare(`INSERT INTO retention_backups
    (table_name,row_key,row_json,archived_at,expires_at,batch_id)
    SELECT 'scan_jobs',?,?,?,?,? FROM scan_jobs WHERE id=? AND ${jobRule.where}
    AND ${activePolicy} AND ${noRetentionOwner} AND ${unchanged}
    ON CONFLICT(table_name,row_key) DO NOTHING`)
    .bind(rowKey,manifest,writeTime,expires,token,id,cutoff,POLICY,writeTime-DRY_RUN_MS,writeTime,...bindings);
  const headerMatches = `EXISTS(SELECT 1 FROM retention_backups WHERE table_name='scan_jobs'
    AND row_key=? AND batch_id=? AND row_json=? COLLATE BINARY AND expires_at=?)`;
  const headerArgs = [rowKey,token,manifest,expires];
  const chunkWrites = chunks.map((part,i)=>db.prepare(`INSERT INTO retention_backups
    (table_name,row_key,row_json,archived_at,expires_at,batch_id)
    SELECT ?,?,?,?,?,? WHERE ${headerMatches}`)
    .bind(JOB_CHUNK_TABLE,`${token}:${i}`,part,writeTime,expires,token,...headerArgs));
  const chunkMatches = chunks.map(()=>`EXISTS(SELECT 1 FROM retention_backups
    WHERE table_name=? AND row_key=? AND batch_id=? AND expires_at=? AND row_json=? COLLATE BINARY)`).join(' AND ');
  const chunkArgs = chunks.flatMap((part,i)=>[JOB_CHUNK_TABLE,`${token}:${i}`,token,expires,part]);
  if (chunkArgs.length+headerArgs.length+1>100) return {result:'changed_or_unsupported'};
  const remove = db.prepare(`DELETE FROM scan_jobs WHERE id=? AND ${headerMatches} AND ${chunkMatches}`)
    .bind(id,...headerArgs,...chunkArgs);
  // An assertion failure rolls back the entire D1 batch, including the header,
  // if a transaction that staged an archive did not delete exactly one job.
  const assertRemoved = db.prepare(`SELECT CASE WHEN ${headerMatches} AND changes()<>1
    THEN json('archive verification failed') ELSE 1 END AS verified`).bind(...headerArgs);
  const result = await db.batch([header,...chunkWrites,remove,assertRemoved]);
  if (Number(result.at(-2).meta.changes)===1)
    return {result:'removed', expiresAt:expires};
  const busy = await db.prepare(`SELECT NOT (${noRetentionOwner}) AS busy`).bind(clock()).first();
  return {result:busy?.busy?'busy':'changed_or_unsupported'};
}

export async function readHistoryRetention(db, now=Date.now()) {
  const policy=await db.prepare('SELECT last_run_at FROM maintenance_state WHERE name=?').bind(POLICY).first();
  const rows=await db.prepare('SELECT * FROM retention_table_stats ORDER BY table_name').all();
  const run=await db.prepare('SELECT * FROM maintenance_state WHERE name=?').bind(LEASE).first();
  const started=Number(policy?.last_run_at||0), activatesAt=started ? started+DRY_RUN_MS : 0;
  return {mode:!started?'not_started':now<activatesAt?'dry_run':'active',startedAt:started,
    activatesAt,backupDays:RETENTION_DAYS,statisticsMaxAgeHours:24,
    lastRunAt:Number(run?.last_run_at||0),lastSucceededAt:Number(run?.last_succeeded_at||0),
    consecutiveFailures:Number(run?.consecutive_failures||0),lastDurationMs:Number(run?.last_duration_ms||0),
    pendingTotal:pendingOf(rows.results.map(r=>({...r,managed:RULES.some(t=>t.table===r.table_name)?'extended':r.table_name==='retention_backups'?'backup':''}))),
    targetPending:CATCH_UP_TARGET,deletedLastRun:Number(run?.last_deleted||0),
    databaseBytes:rows.results.reduce((n,r)=>Math.max(n,Number(r.database_bytes||0)),0)||null,
    tables:INVENTORY.map(rule=>({table:rule.table,policyDays:rule.days,managed:rule.managed,
      ...publicTableStats(rows.results.find(r=>r.table_name===rule.table)),
      ...(rule.catalog ? {catalogWindow:true} : {}),
      ...(rule.boundedCount ? {pendingCountLimit:CATCH_UP_TARGET+1} : {})})),
    protectedTables:['agent_upload_receipts'],
    note:'Counts are cached snapshots. Catalog counts cover only the current window. Live references protect mushroom identities, and receipt anchors do not expire.'};
}

function publicTableStats(stats) {
  if(!stats)return {};
  const {catalog_cursor, ...publicStats}=stats;
  return {...publicStats,catalogPending:catalog_cursor!=null};
}

// Scan catalog primary keys in small pages. A page of referenced locations
// must not cause a search through the full catalog for one eligible location.
async function catalogPage(db,rule) {
  const stats=await db.prepare('SELECT catalog_cursor FROM retention_table_stats WHERE table_name=?').bind(rule.table).first();
  const after=stats?.catalog_cursor??null;
  const key=identifier(rule.key), table=identifier(rule.table);
  const range=after===null?'':`WHERE ${key}>?`;
  const page=await db.prepare(`SELECT MAX(row_key) AS last_key,COUNT(*) AS n FROM (
    SELECT ${key} AS row_key FROM ${table} ${range} ORDER BY ${key} LIMIT ?)`)
    .bind(...(after===null?[]:[after]),CATALOG_PAGE_ROWS+1).first();
  return {after,last:page.last_key,more:Number(page.n)>CATALOG_PAGE_ROWS};
}

function catalogRange(key,page) {
  if(page.last===null)return {sql:'0',args:[]};
  return page.after===null ? {sql:`${key}<=?`,args:[page.last]}
    : {sql:`${key}>? AND ${key}<=?`,args:[page.after,page.last]};
}

// D1 batches are atomic: backup failure rolls back the deletion. JSON is built
// from the actual table schema so additive columns survive restore. Payloads are
// never returned by an HTTP endpoint or written to logs. Oversize rows stay live.
export async function archiveAndPrune(db, rule, now, limit, context={}) {
  if(!RULES.includes(rule)) throw Error('retention table not allowed');
  if(!Number.isSafeInteger(limit)||limit<1||limit>ARCHIVE_BATCH_ROWS)throw Error('invalid retention batch');
  const columns=context.columns||(await db.prepare(`PRAGMA table_info(${identifier(rule.table)})`).all()).results;
  if(!columns.length) throw Error('retention table schema unavailable');
  const json=`json_object(${columns.map(c=>`'${c.name.replaceAll("'","''")}',${identifier(c.name)}`).join(',')})`;
  const p=predicate(rule,now), key=identifier(rule.key), table=identifier(rule.table);
  const window=context.window?catalogRange(key,context.window):null;
  const ordering=window?key:`${identifier(rule.time)},${key}`;
  const orderedIndex=window?undefined:{scan_logs:'scan_logs_retention_idx',scan_targets:'scan_targets_retention_idx',scan_jobs:'scan_jobs_finished_idx',
    mushroom_challenges:'mushroom_challenges_discovery_idx'}[rule.table];
  const orderedSource=orderedIndex?`${table} INDEXED BY ${orderedIndex}`:table;
  const guard=context.owner?` AND EXISTS(SELECT 1 FROM history_retention_lock WHERE id=1 AND owner=? AND expires_at>?)`:'';
  const guardArgs=context.owner?[context.owner,context.clock?context.clock():Date.now()]:[];
  // Bound BOTH row count and aggregate recovery JSON. A large row can never
  // turn a nominal 5k batch into a multi-gigabyte write transaction.
  const select=`SELECT row_key FROM (SELECT row_key,
    SUM(row_bytes) OVER(ORDER BY ${window?'row_key':'row_time,row_key'}) AS total_bytes FROM (
      SELECT ${key} AS row_key,${identifier(rule.time)} AS row_time,
        length(CAST(${json} AS BLOB)) AS row_bytes FROM ${orderedSource} WHERE ${window?`${window.sql} AND `:''}${p.sql}
        AND length(CAST(${json} AS BLOB))<=500000${guard}
        ORDER BY ${ordering} LIMIT ?)) WHERE total_bytes<=${ARCHIVE_BATCH_BYTES}`;
  // Drive the recheck from the archived keys. Applying the age predicate
  // directly to DELETE lets SQLite choose a wide scan of the target age index.
  const backupKey=rule.key==='id'&&!rule.textKey?'CAST(row_key AS INTEGER)':'row_key';
  const token=crypto.randomUUID();
  const result=await db.batch([
    db.prepare(`INSERT INTO retention_backups(table_name,row_key,row_json,archived_at,expires_at,batch_id)
      SELECT ?,CAST(${key} AS TEXT),${json},?,?,? FROM ${table} WHERE ${key} IN (${select})
      ON CONFLICT(table_name,row_key) DO UPDATE SET row_json=excluded.row_json,
        archived_at=excluded.archived_at,expires_at=excluded.expires_at,batch_id=excluded.batch_id`)
      .bind(rule.table,now,now+BACKUP_MS,token,...(window?.args||[]),...p.args,...guardArgs,limit),
    db.prepare(`DELETE FROM ${table} WHERE ${key} IN (
      SELECT ${table}.${key} FROM retention_backups AS backup
      CROSS JOIN ${table} ON ${table}.${key}=${backupKey}
      WHERE backup.table_name=? AND backup.batch_id=? AND backup.expires_at>?
        AND ${p.sql}${guard})`)
      .bind(rule.table,token,now,...p.args,...guardArgs),
  ]);
  return Number(result[1].meta.changes||0);
}

// Operator/library operation only, deliberately not exposed as an HTTP write.
// Restoring an already-present key must never overwrite a newer live record.
export async function restoreRetentionBackup(db, table, rowKey, now=Date.now()) {
  if(!RULES.some(rule=>rule.table===table)) throw Error('retention table not allowed');
  const backup=await db.prepare(`SELECT row_json,batch_id,expires_at FROM retention_backups
    WHERE table_name=? AND row_key=? AND expires_at>? AND archived_at>?`).bind(table,String(rowKey),now,now-BACKUP_MS).first();
  if(!backup) return false;
  let row=JSON.parse(backup.row_json);
  if (table==='scan_jobs' && row.format===JOB_ARCHIVE_FORMAT) {
    const maxParts = Math.floor((100-5)/5);
    if (!Number.isInteger(row.parts) || row.parts<1 || row.parts>maxParts ||
      !Number.isInteger(row.bytes) || row.bytes<1 || row.bytes>JOB_ARCHIVE_BYTES ||
      !/^[a-f0-9]{64}$/.test(row.sha256)) throw Error('invalid job archive manifest');
    const keys = Array.from({length:row.parts},(_,i)=>`${backup.batch_id}:${i}`);
    const {results} = await db.prepare(`SELECT row_key,row_json FROM retention_backups
      WHERE table_name=? AND batch_id=? AND expires_at=? AND expires_at>?
      AND row_key IN (${keys.map(()=>'?').join(',')})`)
      .bind(JOB_CHUNK_TABLE,backup.batch_id,backup.expires_at,now,...keys).all();
    const pieces = new Map(results.map(part=>[part.row_key,part.row_json]));
    if (pieces.size!==keys.length) throw Error('incomplete job archive');
    const payload = keys.map(key=>pieces.get(key)).join('');
    const integrity = await archiveDigest(payload);
    if (integrity.bytes!==row.bytes || integrity.sha256!==row.sha256)
      throw Error('job archive checksum mismatch');
    row=JSON.parse(payload);
    if (String(row.id)!==String(rowKey)) throw Error('wrong job archive identity');
  }
  const columns=(await db.prepare(`PRAGMA table_info(${identifier(table)})`).all()).results.map(c=>c.name);
  const present=columns.filter(name=>Object.hasOwn(row,name));
  const result=await db.prepare(`INSERT OR IGNORE INTO ${identifier(table)}
    (${present.map(identifier).join(',')}) VALUES (${present.map(()=>'?').join(',')})`)
    .bind(...present.map(name=>row[name])).run();
  return Number(result.meta.changes)>0;
}

export async function runHistoryRetention(db, now=Date.now(), options={}) {
  const clock=options.clock||Date.now, began=clock();
  await db.prepare('INSERT OR IGNORE INTO maintenance_state(name,last_run_at) VALUES (?,?)').bind(POLICY,now).run();
  await db.prepare('INSERT OR IGNORE INTO maintenance_state(name) VALUES (?)').bind(LEASE).run();
  await db.prepare(`INSERT OR IGNORE INTO history_retention_lock(id,owner,expires_at,last_started_at) VALUES(1,'',0,0)`).run();
  const owner=crypto.randomUUID();
  // Respect a recent legacy invocation during a rolling deploy. New invocations
  // release the owner lock on completion, so operators need not wait five minutes.
  const claim=await db.prepare(`UPDATE history_retention_lock SET owner=?,expires_at=?,last_started_at=?
    WHERE id=1 AND expires_at<=? AND NOT EXISTS(SELECT 1 FROM maintenance_state
      WHERE name=? AND last_run_at>? AND last_run_at<>history_retention_lock.last_started_at)`)
    .bind(owner,now+LOCK_MS,now,now,LEASE,now-LOCK_MS).run();
  if(!claim.meta.changes)return {...await readHistoryRetention(db,now),busy:true};
  let runStage='start',failed=false,totalDeleted=0,backupDeleted=0,gcMs=0,gcBatches=0,gcTimed=0;
  const gcProgress=()=>({gcBatches,gcDeleted:backupDeleted,
    gcMs:gcTimed===gcBatches?Math.round(gcMs):null,elapsedMs:clock()-began});
  const owned=async()=>!!await db.prepare('SELECT id FROM history_retention_lock WHERE id=1 AND owner=? AND expires_at>?')
    .bind(owner,clock()).first();
  try {
    const start=await db.prepare(`UPDATE maintenance_state SET last_run_at=? WHERE name=?
      AND EXISTS(SELECT 1 FROM history_retention_lock WHERE id=1 AND owner=? AND expires_at>?)`)
      .bind(now,LEASE,owner,clock()).run();
    if(start.meta.changes!==1)throw Error('retention lease lost');
    runStage='policy';
    const initial=await readHistoryRetention(db,now);
    const dryRun=initial.mode==='dry_run';
    const catchUp=!dryRun&&(options.catchUp===true||initial.pendingTotal>CATCH_UP_TARGET);
    const maxRows=catchUp?CATCH_UP_ROWS:ROUTINE_ROWS;
    const maxMs=Math.min(options.maxMs??8000,8000);
    // Reserve time for inventory and the receipt after expensive D1 writes.
    // D1 statement time is separate from the existing wall-clock admission cap.
    const inBudget=()=>clock()-began<maxMs && gcMs<GC_SQL_BUDGET_MS;
    const depleted=new Set(),columns=new Map(),deleted=new Map(),tableErrors=new Map(),catalogPages=new Map();
    const collectExpiredBackups=async()=>{
      runStage='backup_expiry';
      while(totalDeleted+backupDeleted<maxRows&&inBudget()) {
        const gcRows=Math.min(500,maxRows-totalDeleted-backupDeleted);
        // Both date indexes carry rowid. Deduplicate integers without fetching
        // the recovery payload or sorting composite text keys. Never persist rowid.
        const expiry=await db.prepare(`DELETE FROM retention_backups WHERE rowid IN
          (SELECT rowid FROM (
            SELECT rowid FROM (SELECT rowid FROM retention_backups INDEXED BY retention_backups_archived_idx
              WHERE archived_at<=? ORDER BY archived_at LIMIT ?)
            UNION
            SELECT rowid FROM (SELECT rowid FROM retention_backups INDEXED BY retention_backups_expiry_idx
              WHERE expires_at<=? ORDER BY expires_at LIMIT ?)
          ) LIMIT ?)
          AND EXISTS(SELECT 1 FROM history_retention_lock WHERE id=1 AND owner=? AND expires_at>?)`)
          .bind(now-BACKUP_MS,gcRows,now,gcRows,gcRows,owner,clock()).run();
        const collected=expiry.meta.changes;
        if(!Number.isSafeInteger(collected)||collected<0||collected>gcRows)throw Error('invalid GC receipt');
        const duration=expiry.meta.timings?.sql_duration_ms ?? expiry.meta.duration;
        if(Number.isFinite(duration)&&duration>=0){gcMs+=duration;gcTimed++;}
        gcBatches++;
        backupDeleted+=collected;
        if(collected<gcRows)break;
      }
    };
    const slot=Math.floor(now/900000);
    const expiredPending=Number(initial.tables.find(t=>t.managed==='backup')?.eligible_count||0);
    // Either kind of work can use the whole budget. When both have work,
    // alternate the first turn across the existing 15-minute maintenance slots.
    const liveFirst=!dryRun&&expiredPending>0&&initial.pendingTotal>expiredPending&&slot%2===1;
    if(!liveFirst)await collectExpiredBackups();
    const offset=slot%RULES.length;
    const ordered=[...RULES.slice(offset),...RULES.slice(0,offset)];
    // Every table gets a turn before another round: large events cannot starve
    // terminal targets or guarded parent jobs. Count inventory once after work.
    runStage='archive_and_delete';
    if(!dryRun)do {
      let progress=0;
      for(const rule of ordered) {
        if(!inBudget()||totalDeleted+backupDeleted>=maxRows)break;
        if(depleted.has(rule.table))continue;
        if(!await owned())throw Error('retention lease lost');
        try {
          if(!columns.has(rule.table))columns.set(rule.table,(await db.prepare(`PRAGMA table_info(${identifier(rule.table)})`).all()).results);
          const window=rule.catalog?await catalogPage(db,rule):null;
          if(window)catalogPages.set(rule.table,window);
          const batchRows=catchUp?Math.max(rule.batch,CATCH_UP_BATCH_ROWS):rule.batch;
          const n=await archiveAndPrune(db,rule,now,Math.min(batchRows,maxRows-totalDeleted-backupDeleted),
            {owner,clock,window,columns:columns.get(rule.table)});
          totalDeleted+=n;progress+=n;deleted.set(rule.table,(deleted.get(rule.table)||0)+n);
          if(n===0||window)depleted.add(rule.table); // byte-limited partial batches may still have work
          // Empty/oversize-only jobs need not be rescanned every events round.
          // Retry them only when this pass actually removes a parent blocker.
          if(n>0&&['scan_logs','scan_targets','scan_rotation_runs'].includes(rule.table))depleted.delete('scan_jobs');
        }catch {
          failed=true;depleted.add(rule.table);tableErrors.set(rule.table,'archive_and_delete');
          await db.prepare(`INSERT INTO retention_table_stats(table_name,checked_at,last_error) VALUES (?,?,'archive_and_delete')
            ON CONFLICT(table_name) DO UPDATE SET checked_at=excluded.checked_at,last_error='archive_and_delete'`).bind(rule.table,now).run();
        }
      }
      if(!progress)break;
    }while(inBudget()&&totalDeleted+backupDeleted<maxRows);
    if(liveFirst)await collectExpiredBackups();
    runStage='inventory';
    // Accurate backlog for all modified tables even if the deletion budget was
    // reached. Untouched inventory rotates on ordinary scheduled maintenance.
    const inventory=[...ordered,...INVENTORY.filter(r=>r.managed!=='extended')];
    // Avoid bunching daily full-table censuses on the same request.
    let censusAvailable=true;
    for(const rule of inventory) {
      // A full GC pass should not also scan every unrelated live table.
      if(!deleted.has(rule.table)&&!(rule.managed==='backup'&&backupDeleted>0)&&
        (!inBudget()||(backupDeleted===maxRows&&initial.pendingTotal>expiredPending)))continue;
      runStage=rule.managed==='backup'?'backup_inventory':'inventory';
      if(!await owned())throw Error('retention lease lost');
      let stage='inventory';
      try {
        const old=await db.prepare('SELECT * FROM retention_table_stats WHERE table_name=?').bind(rule.table).first();
        let count=old?.row_count??null,countedAt=Number(old?.counted_at||0),bytes=old?.database_bytes??null;
        let previousCount=old?.previous_row_count??null,previousAt=old?.previous_counted_at??null;
        if((!countedAt||now-countedAt>=DAY)&&(dryRun||(censusAvailable&&totalDeleted===0&&backupDeleted===0))) {
          censusAvailable=false;
          const census=await db.prepare(`SELECT COUNT(*) AS total FROM ${identifier(rule.table)}`).all();
          previousCount=count;previousAt=countedAt||null;count=Number(census.results[0].total);countedAt=now;
          if(Number(census.meta?.size_after)>0)bytes=Number(census.meta.size_after);
        }
        stage='backlog';let eligible=0,oldest=null,cursor=null;
        if(rule.days!==null) {
          const p=predicate(rule,now);
          const time=identifier(rule.time);
          const source=rule.table==='scan_targets'
            ? 'scan_targets INDEXED BY scan_targets_retention_idx' : identifier(rule.table);
          const page=rule.catalog?(catalogPages.get(rule.table)??await catalogPage(db,rule)):null;
          const window=page?catalogRange(identifier(rule.key),page):null;
          // Stream the age index up to the cap. Only if it falls short,
          // include earlier deadlines, excluding rows already counted by age.
          const row=rule.managed==='backup'
            ? await db.prepare(`SELECT COUNT(*) AS count,MIN(archived_at) AS oldest FROM (
                SELECT archived_at FROM retention_backups INDEXED BY retention_backups_archived_idx WHERE archived_at<=?
                UNION ALL
                SELECT archived_at FROM retention_backups INDEXED BY retention_backups_expiry_idx
                WHERE expires_at<=? AND archived_at>? LIMIT ${CATCH_UP_TARGET+1})`)
                .bind(...p.args,p.args[0]).first()
            : await db.prepare(rule.boundedCount
            ? `SELECT COUNT(*) AS count,MIN(${time}) AS oldest FROM (
                SELECT ${time} FROM ${source} WHERE ${p.sql} LIMIT ${CATCH_UP_TARGET+1})`
            : `SELECT COUNT(*) AS count,MIN(${time}) AS oldest FROM ${source}
                WHERE ${window?`${window.sql} AND `:''}${p.sql}`)
            .bind(...(window?.args||[]),...p.args).first();
          if(page)cursor=Number(row.count)>0?page.after:page.more?page.last:null;
          eligible=Number(row.count);oldest=row.oldest===null?null:Number(row.oldest)*(rule.scale||1);
        }
        await db.prepare(`INSERT INTO retention_table_stats
          (table_name,row_count,counted_at,previous_row_count,previous_counted_at,eligible_count,oldest_eligible_at,deleted_last_run,checked_at,last_error,database_bytes,catalog_cursor)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(table_name) DO UPDATE SET row_count=excluded.row_count,counted_at=excluded.counted_at,
          previous_row_count=excluded.previous_row_count,previous_counted_at=excluded.previous_counted_at,
          eligible_count=excluded.eligible_count,oldest_eligible_at=excluded.oldest_eligible_at,
          deleted_last_run=excluded.deleted_last_run,checked_at=excluded.checked_at,last_error=excluded.last_error,database_bytes=excluded.database_bytes,catalog_cursor=excluded.catalog_cursor`)
          .bind(rule.table,count,countedAt,previousCount,previousAt,eligible,oldest,(rule.managed==='backup'?backupDeleted:deleted.get(rule.table)||0),now,tableErrors.get(rule.table)||'',bytes,cursor).run();
      }catch {
        failed=true;
        await db.prepare(`INSERT INTO retention_table_stats(table_name,checked_at,last_error) VALUES(?,?,?)
          ON CONFLICT(table_name) DO UPDATE SET checked_at=excluded.checked_at,last_error=excluded.last_error`).bind(rule.table,now,stage).run();
      }
    }
    runStage='backlog';const snapshot=await readHistoryRetention(db,now),pending=dryRun?0:snapshot.pendingTotal;
    await db.prepare(`INSERT OR IGNORE INTO maintenance_state(name) VALUES('history-retention-v1-backlog')`).run();
    await db.prepare(`UPDATE maintenance_state SET last_run_at=CASE WHEN ?=0 THEN 0 WHEN last_run_at=0 THEN ? ELSE last_run_at END
      WHERE name='history-retention-v1-backlog'`).bind(pending,now).run();
    runStage='recovery_count';
    const recoveryRows=totalDeleted?Number((await db.prepare('SELECT COUNT(*) AS n FROM retention_backups WHERE archived_at=?').bind(now).first()).n):0;
    if(recoveryRows<totalDeleted)throw Error('retention recovery count mismatch');
    runStage='state';
    const receipt=await db.prepare(`UPDATE maintenance_state SET pending=?,last_deleted=?,
      last_succeeded_at=CASE WHEN ? THEN last_succeeded_at ELSE ? END,last_failed_at=CASE WHEN ? THEN ? ELSE last_failed_at END,
      consecutive_failures=CASE WHEN ? THEN consecutive_failures+1 ELSE 0 END,last_duration_ms=?,last_failure_stage=?
      WHERE name=? AND last_run_at=? AND EXISTS(SELECT 1 FROM history_retention_lock WHERE id=1 AND owner=? AND expires_at>?)`)
      .bind(pending,totalDeleted,failed?1:0,now,failed?1:0,now,failed?1:0,clock()-began,failed?'tables':'',LEASE,now,owner,clock()).run();
    if(receipt.meta.changes!==1)throw Error('retention lease lost');
    runStage='readback';
    return {...await readHistoryRetention(db,now),busy:false,run:{profile:catchUp?'catch_up':'routine',deleted:totalDeleted,expiredBackupsDeleted:backupDeleted,recoveryRows,maxRows,...gcProgress()}};
  }catch(error) {
    failed=true;
    let failureRecorded=false;
    try {const recording=await db.prepare(`UPDATE maintenance_state SET last_failed_at=?,consecutive_failures=consecutive_failures+1,
      last_failure_stage=?,last_duration_ms=? WHERE name=? AND last_run_at=?
      AND EXISTS(SELECT 1 FROM history_retention_lock WHERE id=1 AND owner=?)`)
      .bind(now,runStage,clock()-began,LEASE,now,owner).run();
      failureRecorded=recording.meta.changes===1;
    }catch { /* retain prior success */ }
    // A D1 overload can reject both the original query and failure accounting.
    // Keep only fixed labels and acknowledged progress outside that database.
    options.onFailure?.({step:runStage,failureRecorded,overloaded:/D1 DB is overloaded/i.test(String(error?.message)),
      ...gcProgress()});
    throw error;
  }finally {
    // Failed passes retain the five-minute backoff; only successful owners release early.
    if(!failed)await db.prepare(`UPDATE history_retention_lock SET owner='',expires_at=0 WHERE id=1 AND owner=?`).bind(owner).run();
  }
}
