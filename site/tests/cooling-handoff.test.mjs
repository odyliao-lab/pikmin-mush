import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import ts from 'typescript';
import * as policy from '../lib/fleet-policy.mjs';
import * as plans from '../lib/rotation-plan.mjs';
import {canRollScanCycle} from '../lib/target-history.mjs';

const read = file => readFileSync(new URL('../'+file, import.meta.url), 'utf8');
const code = new Script(ts.transpileModule(read('lib/fleet.ts')+'\nexport {releaseExpiredLeases};', {
  compilerOptions:{module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022},
}).outputText);
const now = Date.parse('2026-12-19T18:10:00+08:00');
const episode = 'pause-'+(now/1000-300);

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  for (const file of ['0003_fair_dragon_man','0005_military_red_hulk','0007_condemned_nekra',
    '0008_rich_mac_gargan','0020_romantic_namor']) sql.exec(read('drizzle/'+file+'.sql'));
  sql.exec(`
    CREATE TABLE scan_jobs(id INTEGER, status TEXT, cycle INTEGER, loop INTEGER, current_index INTEGER, total_points INTEGER);
    INSERT INTO scan_jobs VALUES(7,'running',1,1,99,100);
    ALTER TABLE scan_jobs ADD started_at INTEGER DEFAULT 0;
    ALTER TABLE scan_jobs ADD current_country TEXT;
    ALTER TABLE scan_jobs ADD current_city TEXT;
    ALTER TABLE scan_jobs ADD current_lat REAL;
    ALTER TABLE scan_jobs ADD current_lng REAL;
    ALTER TABLE scan_jobs ADD message TEXT DEFAULT 'unchanged';
    ALTER TABLE scan_jobs ADD updated_at INTEGER DEFAULT 0;
    CREATE TABLE scanner_status(id INTEGER PRIMARY KEY, status_json TEXT, updated_at INTEGER);
    INSERT INTO scanner_status VALUES(1,'{}',0);
    CREATE TABLE scan_rotation_settings(id INTEGER, enabled INTEGER);
    INSERT INTO scan_rotation_settings VALUES(1,1);
    CREATE TABLE scan_rotation_runs(job_id INTEGER, schedule_date TEXT, status TEXT, assignments_json TEXT);
    INSERT INTO scan_rotation_runs VALUES(7,'2026-12-19-emea','completed','[]');
    CREATE TABLE controller_dispatches(state TEXT,job_id INTEGER,batch TEXT,agent_id TEXT,candidate_count INTEGER);
    CREATE TABLE controller_return_recoveries(batch TEXT);
    INSERT INTO scan_agents(id,display_name,current_job_id,current_target_id,created_at,updated_at)
      VALUES('owner','Owner',7,42,0,0);
    INSERT INTO scan_targets(id,job_id,cycle,sequence,city,lat,lng,status,lease_agent_id,lease_token,
      leased_at,lease_expires_at,attempts,created_at,updated_at)
      VALUES(42,7,1,2,'city',0,0,'leased','owner','original',${now-400000},${now+30000},1,0,0);
    INSERT INTO agent_power_pauses VALUES('owner:${episode}','owner',${now-300000},NULL,'thermal-severe',${now-1000});
  `);
  const log = [], events = [];
  const db = {
    prepare(q) {
      const statement = sql.prepare(q);
      let values = [];
      return {
        bind(...args) {
          values = q.includes('?1') ? [Object.fromEntries(args.map((a,i)=>[i+1,a]))] : args;
          return this;
        },
        first:async()=>statement.get(...values),
        all:async()=>({results:statement.all(...values)}),
        run:()=>({meta:statement.run(...values)}),
      };
    },
    async batch(items) {
      db.beforeBatch?.();
      sql.exec('SAVEPOINT handoff');
      try {
        const results = items.map(s=>s.run());
        sql.exec('RELEASE handoff');
        return results;
      } catch (e) {
        sql.exec('ROLLBACK TO handoff; RELEASE handoff');
        throw e;
      }
    },
  };
  const deps = {
    './cloud':{runtime:()=>({DB:db}), safeEqual:(a,b)=>a===b,ensureSchema:async()=>{}},
    './scans':{appendScanLog:async(...values)=>log.push(values),
      activeJob:async()=>sql.prepare('SELECT * FROM scan_jobs WHERE id=7').get(),
      parseJobConfig:()=>({dwellS:5,hopDelayS:1})},
    './rotation':{ensureDailyRotation:async()=>({status:'completed',job_id:7})},
    './metrics':{recordAgentEvent:async e=>events.push(e),versionCompatibility:()=>({compatible:true})},
    './fleet-policy.mjs':policy,'./rotation-plan.mjs':plans,
  };
  const fleet = {};
  code.runInNewContext({exports:fleet, Date:class extends Date {static now(){return now;}}, require:p=>deps[p]??{}});
  const renew = (ticket=episode, pending='0', lease='original') => {
    const headers = {};
    if (ticket!==null) headers['X-Agent-Cooling-Handoff']=ticket;
    if (pending!==null) headers['X-Agent-Pending-Bytes']=pending;
    const versions = fleet.agentRequestVersions(new Request('https://fixture.invalid',{headers}));
    return fleet.renewLease('owner',7,42,lease,versions);
  };
  const target = ()=>sql.prepare('SELECT * FROM scan_targets WHERE id=42').get();
  const owner = ()=>sql.prepare('SELECT * FROM scan_agents WHERE id=\'owner\'').get();
  return {sql, db, fleet, renew, target, owner, events, log};
}

test('voluntary thermal handoff queues the sole remaining ordinary point, never faking an ACK', async t=>{
  const {sql, db, fleet, renew, target, owner, events, log} = fixture(t);
  assert.equal(await renew(),false); // control replies stop to the original owner
  assert.equal(target().status,'queued');
  assert.equal(target().lease_token,'');
  assert.equal(target().attempts,1);
  assert.equal(target().completed_at,0);
  assert.equal(owner().current_target_id,null);
  assert.equal(owner().current_job_id,null);
  assert.equal(sql.prepare('SELECT current_index FROM scan_jobs').get().current_index,99);
  assert.equal(sql.prepare('SELECT resumed_at FROM agent_power_pauses').get().resumed_at,null);
  assert.ok(!await canRollScanCycle(db,7,1));
  assert.equal(log.length,1);
  assert.ok(events.every(e=>e.type==='heartbeat'));
  // The next owner and the late original renewal cannot steal each other's pointers.
  sql.exec("UPDATE scan_targets SET status='leased',lease_agent_id='new',lease_token='new'");
  assert.equal(await renew(),false);
  await fleet.touchAgent('owner',{jobId:7,targetId:42});
  assert.equal(owner().current_target_id,null);
  assert.equal(target().lease_token,'new');
  const ack = ()=>fleet.completeTask({id:'owner'},{jobId:7,targetId:42,leaseToken:'original',ok:true});
  assert.equal(await ack(),'stale');
  sql.exec("UPDATE scan_targets SET status='completed',completed_agent_id='new'");
  assert.equal(await ack(),'stale');
  assert.ok(await canRollScanCycle(db,7,1));
  assert.equal(log.length,1);
});

test('legacy, malformed, pending or unbound handoffs never return a lease',async t=>{
  const {renew,target,log} = fixture(t);
  for(const args of [[null],['pause-wrong'],['pause-1700000000'],[episode,null],[episode,'unknown'],[episode,'12']]) {
    assert.equal(await renew(...args),true);
    assert.equal(target().status,'leased');
  }
  assert.equal(await renew(episode,'0','stale'),false);
  assert.equal(target().lease_token,'original');
  assert.equal(log.length,0);
});

test('all guard predicates are rechecked in the write, including verification, pause and progress',async t=>{
  const {sql,db,renew,target,log} = fixture(t);
  for (const change of [
    "UPDATE scan_targets SET verification_kind='return'",
    "UPDATE scan_targets SET verification_batch='official'",
    "UPDATE scan_targets SET required_agent_id='owner'",
    "UPDATE scan_targets SET captured_rows=1",
    "UPDATE scan_jobs SET current_index=98",
    "UPDATE scan_jobs SET status='paused'",
    "UPDATE scan_rotation_settings SET enabled=0",
    "UPDATE scan_rotation_runs SET job_id=6",
    "UPDATE scan_rotation_runs SET schedule_date='2026-12-19-asia'",
    "UPDATE scan_agents SET paused=1",
    "UPDATE scan_agents SET partial_text='incomplete'",
    "UPDATE scan_agents SET current_target_id=99",
    "UPDATE agent_power_pauses SET reason='requested'",
    "UPDATE agent_power_pauses SET resumed_at=1",
    "UPDATE agent_power_pauses SET received_at=1",
    "INSERT INTO agent_power_pauses SELECT 'later',agent_id,paused_at+1000,received_at,reason,received_at FROM agent_power_pauses",
    "INSERT INTO controller_dispatches(state) VALUES('active')",
    "INSERT INTO scan_agent_events(agent_id,event_type,at) SELECT 'owner','upload',leased_at FROM scan_targets",
    "INSERT INTO scan_targets(job_id,cycle,sequence,city,lat,lng,created_at,updated_at) VALUES(7,1,3,'city',1,2,0,0)",
    "INSERT INTO scan_targets(job_id,cycle,sequence,city,lat,lng,created_at,updated_at,status) VALUES(7,0,3,'city',1,2,0,0,'leased')",
    "INSERT INTO scan_targets(job_id,cycle,sequence,city,lat,lng,created_at,updated_at,verification_kind) VALUES(7,0,3,'city',1,2,0,0,'return')",
  ]) {
    sql.exec('SAVEPOINT guard');
    db.beforeBatch=()=>sql.exec(change);
    assert.equal(await renew(),true,change);
    assert.equal(target().lease_token,'original',change);
    sql.exec('ROLLBACK TO guard; RELEASE guard');
  }
  assert.equal(log.length,0);
});

test('an unclaimable ordinary queue entry in a former cycle does not block handoff', async t=>{
  const {sql,renew,target} = fixture(t);
  sql.exec("INSERT INTO scan_targets(job_id,cycle,sequence,city,lat,lng,created_at,updated_at) VALUES(7,0,3,'city',1,2,0,0)");
  assert.equal(await renew(),false);
  assert.equal(target().status,'queued');
});

test('a stale task poll cannot overwrite handoff, expiry, reassignment or pause at commit',async t=>{
  const {sql,db,fleet,owner} = fixture(t);
  const claim = ()=>fleet.claimTask({id:'owner'});
  const scanner = ()=>sql.prepare('SELECT status_json FROM scanner_status').get().status_json;
  const job = ()=>sql.prepare('SELECT * FROM scan_jobs').get();
  for(const change of [
    "UPDATE scan_targets SET status='queued',lease_agent_id='',lease_token='',lease_expires_at=0",
    "UPDATE scan_targets SET status='completed'",
    "UPDATE scan_targets SET lease_token='replacement'",
    "UPDATE scan_targets SET lease_agent_id='other'",
    "UPDATE scan_targets SET lease_expires_at=1",
    "UPDATE scan_targets SET job_id=8",
    "UPDATE scan_jobs SET status='paused'",
    "UPDATE scan_jobs SET status='cancelled'",
    "UPDATE scan_jobs SET cycle=2",
    "UPDATE scan_agents SET enabled=0",
    "UPDATE scan_agents SET paused=1",
  ]) {
    sql.exec('SAVEPOINT race');
    db.beforeBatch=()=>{
      sql.exec('UPDATE scan_agents SET current_job_id=NULL,current_target_id=NULL');
      sql.exec(change);
    };
    assert.equal(await claim(),null,change);
    assert.equal(owner().current_target_id,null,change);
    assert.equal(owner().current_job_id,null,change);
    assert.equal(job().message,'unchanged',change);
    assert.equal(job().started_at,0,change);
    assert.equal(scanner(),'{}',change);
    sql.exec('ROLLBACK TO race; RELEASE race');
  }
  db.beforeBatch=null;
  const current = await claim();
  assert.equal(current.target.id,42);
  assert.equal(owner().current_target_id,42);
  assert.equal(job().started_at,now);
  assert.equal(JSON.parse(scanner()).running,true);
});

test('natural expiry clears attribution only for the exact lease, even across a racing renewal',async t=>{
  const {sql,db,fleet,target,owner,events,log} = fixture(t);
  sql.exec('UPDATE scan_targets SET lease_expires_at=1');
  db.beforeBatch=()=>sql.exec("UPDATE scan_targets SET lease_token='replacement',lease_expires_at=2");
  await fleet.releaseExpiredLeases(7,now);
  assert.equal(target().status,'leased');
  assert.equal(owner().current_target_id,42);
  assert.equal(events.length,0);
  assert.equal(log.length,0);
  db.beforeBatch=()=>sql.exec('UPDATE scan_targets SET lease_expires_at=3');
  await fleet.releaseExpiredLeases(7,now);
  assert.equal(target().status,'leased');
  db.beforeBatch=null;
  await fleet.releaseExpiredLeases(7,now);
  assert.equal(target().status,'queued');
  assert.equal(owner().current_target_id,null);
  assert.deepEqual(events.map(e=>e.type),['lease_expired']);
  assert.equal(log.length,1);
});
