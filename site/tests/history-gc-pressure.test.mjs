import test from 'node:test';
import assert from 'node:assert/strict';
import {runHistoryRetention, BACKUP_MS} from '../lib/history-retention.mjs';
import {fixture, NOW, LEASE, oldEvent} from './helpers/maintenance-regression.mjs';

function seed(f,n) {
  const put=f.sql.prepare("INSERT INTO retention_backups VALUES('scan_agent_events',?,'{}',?,?, 'old')");
  f.sql.exec('BEGIN');
  for(let i=0;i<n;i++)put.run('key-'+i,NOW-BACKUP_MS,NOW);
  put.run('fresh',NOW-BACKUP_MS+1,NOW+1);
  f.sql.exec('COMMIT');
  return put;
}
function capture(f,after) {
  const prepare=f.db.prepare;
  f.db.prepare=q=>{
    const s=prepare(q);
    if(q.startsWith('DELETE FROM retention_backups')){
      const run=s.run;
      s.run=async function(){
        const result=await run.call(this);
        after(result.meta,q,this.args);
        return result;
      };
    }
    return s;
  };
}

test('GC selects integer keys from both covering indexes, caps SQL time and refreshes modified inventory',async t=>{
  const f=fixture(t),put=seed(f,1500);
  put.run('archive-only',NOW-BACKUP_MS,NOW+500);
  put.run('expiry-only',NOW,NOW);
  oldEvent(f);
  let calls=0;
  capture(f,(meta,q,args)=>{
    const plan=f.sql.prepare('EXPLAIN QUERY PLAN '+q).all(...args).map(x=>x.detail).join('\n');
    assert.match(plan,/USING INTEGER PRIMARY KEY/);
    for(const name of ['expiry','archived'])assert.ok(plan.includes('COVERING INDEX retention_backups_'+name+'_idx'),plan);
    assert.doesNotMatch(plan,/SCAN retention_backups/);
    calls++;
    if(calls===1)meta.timings={sql_duration_ms:1100};
    else meta.duration=900;
  });
  const result=await runHistoryRetention(f.db,NOW,{clock:()=>NOW});
  assert.equal(calls,2);
  assert.equal(result.run.gcMs,2000);
  assert.equal(result.run.gcDeleted,1000);
  const row=result.tables.find(x=>x.table==='retention_backups');
  assert.equal(row.checked_at,NOW);
  assert.equal(row.eligible_count,502);
  assert.equal(row.deleted_last_run,1000);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM scan_agent_events').get().n,1);
  const next=await runHistoryRetention(f.db,NOW,{clock:()=>NOW});
  assert.equal(next.run.gcDeleted,502);
  assert.equal(next.tables.find(x=>x.table==='retention_backups').eligible_count,0);
  assert.deepEqual(f.sql.prepare("SELECT row_key FROM retention_backups WHERE batch_id='old'").all().map(r=>r.row_key),['fresh']);
});

test('D1 overload after a committed chunk plus failure-write outage preserves the old receipt and backoff',async t=>{
  const f=fixture(t);seed(f,1100);
  const prior=NOW-900000;
  f.sql.prepare('INSERT INTO maintenance_state(name,last_succeeded_at) VALUES (?,?)').run(LEASE,prior);
  let calls=0,detail;
  f.hooks.beforeRun=async q=>{
    if((q.startsWith('DELETE FROM retention_backups')&&++calls===2)||q.includes('SET last_failed_at='))
      throw Error('D1_ERROR: D1 DB is overloaded. PRIVATE_TEXT');
  };
  await assert.rejects(runHistoryRetention(f.db,NOW,{clock:()=>NOW,onFailure:d=>{detail=d;}}),/overloaded/);
  assert.deepEqual(detail,{step:'backup_expiry',overloaded:true,failureRecorded:false,
    gcBatches:1,gcDeleted:500,gcMs:null,elapsedMs:0});
  const busy=await runHistoryRetention(f.db,NOW+299999);
  assert.equal(busy.busy,true);
  assert.equal(busy.lastSucceededAt,prior);
  assert.equal(busy.lastRunAt,NOW);
  assert.equal(busy.consecutiveFailures,0);
  assert.equal(calls,2);
  f.hooks.beforeRun=async()=>{};
  const next=await runHistoryRetention(f.db,NOW+300000,{clock:()=>NOW+300000});
  assert.equal(next.run.gcDeleted,601); // also includes the copy which expired during backoff
  assert.equal(next.lastSucceededAt,NOW+300000);
  assert.equal(f.sql.prepare('SELECT expires_at FROM history_retention_lock').get().expires_at,0);
});

test('lost completion owner cannot mint success, overwrite a successor or release its lock',async t=>{
  const f=fixture(t);
  f.hooks.beforeRun=async q=>{
    if(q.includes('UPDATE maintenance_state SET pending=')){
      f.sql.prepare("UPDATE history_retention_lock SET owner='successor',expires_at=?").run(NOW+600000);
      f.sql.prepare('UPDATE maintenance_state SET last_run_at=?,last_succeeded_at=? WHERE name=?').run(NOW+1,NOW+1,LEASE);
    }
  };
  await assert.rejects(runHistoryRetention(f.db,NOW),/lease lost/);
  assert.equal(f.sql.prepare('SELECT last_succeeded_at FROM maintenance_state WHERE name=?').get(LEASE).last_succeeded_at,NOW+1);
  assert.equal(f.sql.prepare('SELECT owner FROM history_retention_lock').get().owner,'successor');
});

test('saturated GC avoids unrelated scans, preserves cached errors and leaves live work for its turn',async t=>{
  const f=fixture(t);seed(f,15000);oldEvent(f);
  const stat=f.sql.prepare('INSERT INTO retention_table_stats(table_name,eligible_count,checked_at,last_error) VALUES(?,?,?,?)');
  stat.run('retention_backups',10001,NOW-600000,'');
  stat.run('scan_agent_events',1,NOW-600000,'inventory');
  const first=await runHistoryRetention(f.db,NOW);
  assert.equal(first.run.gcDeleted,3000);
  assert.equal(first.run.gcBatches,6);
  assert.equal(first.run.deleted,0);
  const events=first.tables.find(r=>r.table==='scan_agent_events');
  assert.equal(events.checked_at,NOW-600000);
  assert.equal(events.last_error,'inventory');
  const next=await runHistoryRetention(f.db,NOW+900000);
  assert.equal(next.run.deleted,1);
  assert.equal(next.run.recoveryRows,1);
  assert.equal(next.tables.find(r=>r.table==='scan_agent_events').last_error,'');
});
