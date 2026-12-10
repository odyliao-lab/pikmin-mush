import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {Script} from 'node:vm';
import ts from 'typescript';
import {drainExpiredBackups,readExpiredBackupDrain} from '../lib/expired-backup-drain.mjs';
import {runHistoryRetention,DAY,DRY_RUN_MS} from '../lib/history-retention.mjs';
const now=1_800_000_000_000;
function fixture(){
 const sql=new DatabaseSync(':memory:');
 for(const file of readdirSync(new URL('../drizzle',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())
  sql.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
 const queries=[];
 const db={prepare(q){queries.push(q);return {q,args:[],bind(...a){this.args=a;return this},
  async first(){return sql.prepare(q).get(...this.args)},async all(){return {results:sql.prepare(q).all(...this.args)}},
  async run(){return {meta:sql.prepare(q).run(...this.args)}}}},
  async batch(statements){sql.exec('BEGIN');try{const r=[];for(const s of statements)r.push(await s.run());sql.exec('COMMIT');return r;}catch(e){sql.exec('ROLLBACK');throw e;}}};
 return {sql,db,queries,active(){sql.prepare("INSERT INTO maintenance_state(name,last_run_at) VALUES('history-retention-v1-policy',?)").run(now-DRY_RUN_MS)},
 seed(n){const q=sql.prepare("INSERT INTO retention_backups VALUES('scan_agent_events',?,'{}',?,?,'old')");sql.exec('BEGIN');for(let i=0;i<n;i++)q.run(String(i),now-4*DAY,now+DAY);sql.exec('COMMIT');},
 count(){return sql.prepare('SELECT COUNT(*) n FROM retention_backups').get().n}};
}
test('GC-only drain keeps 500-row statements and 3000-row passes; retains fresh copies and live rows',async()=>{
 const f=fixture();f.active();f.seed(6500);
 f.sql.prepare("INSERT INTO retention_backups VALUES('scan_logs','expired-by-deadline','{}',?,?, 'old')").run(now,now-1);
 f.sql.prepare("INSERT INTO retention_backups VALUES('scan_logs','keep','{}',?,?, 'new')").run(now-DAY,now+DAY);
 f.sql.exec("INSERT INTO scan_agent_events(agent_id,event_type,at) VALUES('primary','upload',1)");
 f.sql.prepare("INSERT INTO retention_table_stats(table_name,eligible_count,checked_at) VALUES('retention_backups',339948,?)").run(now-1);
 let deletes=0;const prepare=f.db.prepare.bind(f.db);
 f.db.prepare=q=>{const s=prepare(q);if(q.startsWith('DELETE FROM retention_backups')){const run=s.run;s.run=async function(){deletes++;assert.ok(this.args[1]<=500&&this.args[3]<=500&&this.args[4]<=500);return run.call(this);};}return s;};
 const a=await drainExpiredBackups(f.db,now);assert.equal(a.deleted,3000);assert.equal(a.hasMore,true);
 assert.deepEqual({...f.sql.prepare("SELECT eligible_count,checked_at FROM retention_table_stats WHERE table_name='retention_backups'").get()},{eligible_count:339948,checked_at:now-1});
 assert.equal((await drainExpiredBackups(f.db,now+1)).deleted,3000);
 const c=await drainExpiredBackups(f.db,now+2);assert.equal(c.deleted,501);assert.equal(c.hasMore,false);
 assert.equal(f.count(),1);assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM scan_agent_events').get().n,1);
 assert.equal(f.sql.prepare("SELECT eligible_count FROM retention_table_stats WHERE table_name='retention_backups'").get().eligible_count,0);
 assert.equal((await readExpiredBackupDrain(f.db)).lastSucceededAt,now+2);assert.equal(deletes,14);
 assert.ok(!f.queries.some(q=>/COUNT\(|json_object|PRAGMA/.test(q)),'no full inventory or payload reads');
 assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM maintenance_state WHERE name='history-retention-v1-run'").get().n,0,'does not claim a full history pass');
});
test('policy, active owner and legacy invocation gates prevent deletion',async()=>{
 const f=fixture();f.seed(2);assert.equal((await drainExpiredBackups(f.db,now)).active,false);
 f.active();f.sql.prepare("INSERT INTO maintenance_state(name,last_run_at) VALUES('history-retention-v1-run',?)").run(now-1);
 assert.equal((await drainExpiredBackups(f.db,now)).busy,true);assert.equal(f.count(),2);
 f.sql.prepare("UPDATE maintenance_state SET last_run_at=1 WHERE name='history-retention-v1-run'").run();
 f.sql.prepare("UPDATE history_retention_lock SET owner='other',expires_at=?").run(now+1000);
 assert.equal((await drainExpiredBackups(f.db,now)).busy,true);assert.equal(f.count(),2);
});
test('time issuance cap is eight seconds and owner release allows ordinary history work',async()=>{
 const f=fixture();f.active();f.seed(2500);let elapsed=0;
 const prepare=f.db.prepare.bind(f.db);f.db.prepare=q=>{const s=prepare(q);if(q.startsWith('DELETE FROM retention_backups')){const run=s.run;s.run=async function(){const r=await run.call(this);elapsed+=4000;return r;};}return s;};
 const a=await drainExpiredBackups(f.db,now,{clock:()=>now+elapsed,maxMs:999999});
 assert.equal(a.deleted,1000);assert.equal(a.hasMore,true);
 assert.equal(f.sql.prepare('SELECT owner FROM history_retention_lock').get().owner,'');
 assert.equal((await runHistoryRetention(f.db,now+elapsed+1)).busy,false,'GC does not leave a false legacy-run guard');
});
test('a recent completed full-history receipt is preserved across GC and can run again',async()=>{
 const f=fixture();f.active();f.seed(2);
 f.sql.prepare("INSERT INTO maintenance_state(name,last_run_at,last_succeeded_at,last_deleted) VALUES('history-retention-v1-run',?,?,77)").run(now-1000,now-1000);
 f.sql.prepare("INSERT INTO history_retention_lock(id,owner,expires_at,last_started_at) VALUES(1,'',0,?)").run(now-1000);
 assert.equal((await drainExpiredBackups(f.db,now)).deleted,2);
 const before=f.sql.prepare("SELECT last_run_at,last_succeeded_at,last_deleted FROM maintenance_state WHERE name='history-retention-v1-run'").get();
 assert.deepEqual({...before},{last_run_at:now-1000,last_succeeded_at:now-1000,last_deleted:77});
 assert.equal((await runHistoryRetention(f.db,now+1)).busy,false);
});
test('failed batches retain committed-count evidence, back off and never publish fresh zero',async()=>{
 const f=fixture();f.active();f.seed(2000);let n=0;
 const prepare=f.db.prepare.bind(f.db);f.db.prepare=q=>{const s=prepare(q);if(q.startsWith('DELETE FROM retention_backups')){const run=s.run;s.run=async function(){if(++n===2)throw Error('injected');return run.call(this);};}return s;};
 await assert.rejects(drainExpiredBackups(f.db,now));assert.equal(f.count(),1500);
 const status=await readExpiredBackupDrain(f.db);assert.equal(status.deleted,500);assert.equal(status.lastFailedAt,now);assert.equal(status.lastSucceededAt,0);assert.equal(status.hasMore,null);
 assert.equal(f.sql.prepare('SELECT expires_at FROM history_retention_lock').get().expires_at,now+300000);
 assert.equal((await drainExpiredBackups(f.db,now+1)).busy,true);
});
test('ownership loss stops further deletes and preserves the replacement owner',async()=>{
 const f=fixture();f.active();f.seed(2000);const prepare=f.db.prepare.bind(f.db);let replaced=false;
 f.db.prepare=q=>{const s=prepare(q);if(q.startsWith('DELETE FROM retention_backups')){const run=s.run;s.run=async function(){const r=await run.call(this);if(!replaced){replaced=true;f.sql.prepare("UPDATE history_retention_lock SET owner='replacement',expires_at=?").run(now+300000);}return r;};}return s;};
 await assert.rejects(drainExpiredBackups(f.db,now));assert.equal(f.count(),1500);
 assert.equal(f.sql.prepare('SELECT owner FROM history_retention_lock').get().owner,'replacement');
});
test('completion transaction failure cannot release owner or advertise success',async()=>{
 const f=fixture();f.active();f.seed(2);f.db.batch=async()=>{throw Error('commit unavailable')};
 await assert.rejects(drainExpiredBackups(f.db,now));const status=await readExpiredBackupDrain(f.db);
 assert.equal(status.deleted,2);assert.equal(status.lastSucceededAt,0);assert.equal(status.hasMore,null);
});
test('operator route denies controller access before body/schema reads and validates the exact bounded action',async()=>{
 let authorized=false,schemas=0,runs=0,bodyReads=0,tooLarge=false;
 const exports={};const code=ts.transpileModule(readFileSync(new URL('../app/api/controller/retention-backups/gc/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Script(code).runInNewContext({exports,Date,require(k){
  if(k.endsWith('/cloud'))return {maintenanceAuthorized:()=>authorized,ensureSchema:async()=>{schemas++},runtime:()=>({DB:{}}),noStoreJson:(body,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store'}}),readBoundedUtf8:async r=>{bodyReads++;return tooLarge?{error:'size'}:{text:await r.text()}}};
  if(k.endsWith('/expired-backup-drain.mjs'))return {readExpiredBackupDrain:async()=>({deleted:1}),drainExpiredBackups:async()=>{runs++;return {active:true,busy:false,deleted:1,hasMore:false}}};throw Error(k);
 }});
 const req=body=>new Request('https://test/api/controller/retention-backups/gc',{method:'POST',body});
 assert.equal((await exports.POST(req('{}'))).status,401);assert.equal(schemas+bodyReads+runs,0);
 assert.equal((await exports.GET(new Request('https://test'))).status,401);
 authorized=true;assert.equal((await exports.POST(req('{'))).status,400);
 assert.equal((await exports.POST(req('{"action":"collect_expired_backups","limit":999999}'))).status,400);
 tooLarge=true;assert.equal((await exports.POST(req('{}'))).status,413);tooLarge=false;
 const result=await exports.POST(req('{"action":"collect_expired_backups"}'));assert.equal(result.status,200);assert.equal(runs,1);assert.equal(result.headers.get('cache-control'),'no-store');
});
