import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {REPORT_EVIDENCE_SQL,REPORT_CANDIDATES_SQL,reportEvidence} from '../lib/report-evidence.mjs';
import {archiveAndDeleteTargets} from '../lib/target-history.mjs';
import {reportOutcome,reportPoiHex} from '../lib/scan-outcomes.mjs';

function fixture() {
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE scan_targets(id INTEGER PRIMARY KEY,job_id INTEGER,cycle INTEGER,country TEXT,
 verification_kind TEXT,verification_batch TEXT,verification_mushroom_id TEXT,status TEXT,
 leased_at INTEGER,completed_at INTEGER,completed_agent_id TEXT,lat REAL,lng REAL);
 CREATE TABLE scan_target_history(id INTEGER PRIMARY KEY,job_id INTEGER,cycle INTEGER,country TEXT,verification_kind TEXT,archived_at INTEGER);
 CREATE TABLE mushrooms(id TEXT PRIMARY KEY,start_ms INTEGER,level INTEGER,type INTEGER,
 challenger_count INTEGER,challenger_capacity INTEGER,finish_ms INTEGER,invalidated_at INTEGER,
 giant_recheck_status TEXT,lat REAL,lng REAL,first_seen INTEGER);
 CREATE TABLE mushroom_challenges(key TEXT PRIMARY KEY,location_id TEXT,start_ms INTEGER,
 first_recorded_at INTEGER,identity_confidence TEXT);
 CREATE TABLE mushroom_observations(key TEXT PRIMARY KEY,challenge_key TEXT,target_id INTEGER,
 agent_id TEXT,received_at INTEGER,level INTEGER,type INTEGER,challenger_count INTEGER,challenger_capacity INTEGER,finish_ms INTEGER);
 INSERT INTO mushrooms VALUES('p',1000,3,2,2,35,0,0,'',1,2,999999);
 INSERT INTO mushroom_challenges VALUES('p/1000','p',1000,100,'challenge_start');
 INSERT INTO scan_targets VALUES(1,1,0,'X','candidate','batch001','p','completed',101000,110000,'leo',1,2);
 INSERT INTO mushroom_observations VALUES('o','p/1000',1,'leo',105,3,2,2,35,0);`);
 db.exec(readFileSync(new URL('../drizzle/0022_high_mojo.sql',import.meta.url),'utf8'));
 db.exec("ALTER TABLE scan_targets ADD COLUMN verification_result TEXT DEFAULT ''; ALTER TABLE mushrooms ADD COLUMN last_seen INTEGER DEFAULT 0; CREATE TABLE scan_agent_events(agent_id TEXT,at INTEGER,target_id INTEGER,job_id INTEGER,event_type TEXT,detail TEXT);");
 db.exec("ALTER TABLE scan_targets ADD COLUMN city TEXT NOT NULL DEFAULT ''; ALTER TABLE scan_target_history ADD COLUMN city TEXT NOT NULL DEFAULT '';");
 return db;
}

test('membership is immutable receipt history, not mutated public discovery or start time',()=>{
 const db=fixture();
 const rows=db.prepare(REPORT_CANDIDATES_SQL).all(90,101,'',3,120000);
 assert.equal(rows.length,1);assert.equal(rows[0].discovered_at,100);
 assert.equal(db.prepare(REPORT_CANDIDATES_SQL).all(90,100,'',3,120000).length,0);
 assert.equal(db.prepare(REPORT_CANDIDATES_SQL).all(101,200,'',3,120000).length,0);
 db.close();
});

test('source is attributed to the first exact completed observation only, never an adjacent POI',()=>{
 const db=fixture();
 const read=()=>db.prepare(REPORT_CANDIDATES_SQL).get(100,110,'',3,120000).discovery_source;
 assert.equal(read(),'unknown');
 db.exec('UPDATE mushroom_challenges SET first_recorded_at=105');
 assert.equal(read(),'verification');
 db.exec("UPDATE scan_targets SET verification_mushroom_id='nearby'");
 assert.equal(read(),'unknown');
 db.exec("UPDATE scan_targets SET verification_kind=''");
 assert.equal(read(),'ordinary');
 db.exec("INSERT INTO mushroom_observations SELECT 'another',challenge_key,1,agent_id,105,3,2,2,35,0 FROM mushroom_observations");
 assert.equal(read(),'unknown');
 db.close();
});

test('only a single fresh object on the named leased target can issue a POI receipt',()=>{
 const t={id:1234567,verification_kind:'candidate',verification_mushroom_id:'POI-1',
   leased_at:1797800000123,lease_expires_at:1797800300000};
 const now=1797800021000;
 const data={poi_receipt:'1',poi_id_hex:'504f492d31',poi_level:'2',poi_at:'1797800010',
   poi_token:'179780000101234567'};
 const input={ok:true,evidence:{version:1,refresh_source:'object',restarts:0},poiFields:new URLSearchParams(data)};
 assert.equal(reportPoiHex(t),data.poi_id_hex);
 assert.equal(reportPoiHex({...t,verification_kind:''}),'');
 assert.equal(reportPoiHex({...t,verification_mushroom_id:'x'.repeat(128)}),'');
 assert.equal(reportOutcome(t,input,now),'poi1/2/1797800010');
 assert.equal(reportOutcome(t,{...input,evidence:{...input.evidence,restarts:1}},now),'evidence_conflict');
 assert.equal(reportOutcome(t,input,t.lease_expires_at+1),'evidence_conflict');
 assert.equal(reportOutcome({...t,id:4567},input,now),'evidence_conflict');
 for(const invalid of [{poi_at:1797800022},{poi_at:1797800000},{poi_id_hex:'504f49'},
     {poi_level:'0'},{poi_level:'5'},{poi_token:'179779999901234567'},{poi_receipt:'0'}]) {
   assert.equal(reportOutcome(t,{...input,poiFields:new URLSearchParams({...data,...invalid})},now),'evidence_conflict');
 }
 assert.equal(reportOutcome(t,{...input,evidence:{version:1,refresh_source:'query'}},now),'evidence_conflict');
 input.poiFields.append('poi_level','2');
 assert.equal(reportOutcome(t,input,now),'evidence_conflict');
 assert.equal(reportOutcome(t,{ok:true,evidence:{refresh_source:'query'}},now),'query_only');
 assert.equal(reportOutcome(t,{ok:true,evidence:{refresh_source:'timeout'}},now),'refresh_timeout');
 assert.equal(reportOutcome(t,{ok:true,evidence:{upload_failures:1}},now),'upload_failed');
 assert.equal(reportOutcome(t,{ok:true},now),'');
});

test('lower-level witness survives rotation, never qualifies or overrides a conflicting positive',async()=>{
 const db=fixture();
 const read=()=>reportEvidence(db.prepare(REPORT_EVIDENCE_SQL).get('batch001','batch001'),1797800030000);
 db.exec("UPDATE scan_targets SET leased_at=1797800000000,completed_at=1797800020000,verification_result='poi1/2/1797800010'; UPDATE mushroom_observations SET received_at=1797800010");
 assert.equal(read().evidence_reason,'evidence_conflict');assert.equal(read().eligible,false);
 db.exec('DELETE FROM mushroom_observations');
 assert.equal(read().evidence_reason,'observed_nonmatch');assert.equal(read().refreshed,false);
 assert.equal(read().receipt_level,2);assert.equal(read().receipt_at,1797800010000);
 db.exec("UPDATE scan_targets SET verification_result='poi1/3/1797800010'");
 assert.equal(read().evidence_reason,'receipt_missing');assert.equal(read().eligible,false);
 const adapter={prepare:s=>({bind:(...args)=>()=>db.prepare(s).run(...args)}),batch:async ss=>ss.forEach(f=>f())};
 await archiveAndDeleteTargets(adapter,1,1797800022000);
 assert.equal(read().evidence_reason,'unconfirmed');
 db.exec("INSERT INTO scan_agent_events VALUES('other',1797800020000,1,1,'target_completed','{\"report\":\"poi1/2/1797800010\"}')");
 assert.equal(read().evidence_reason,'unconfirmed');
 db.exec("UPDATE scan_agent_events SET agent_id='leo'");
 assert.equal(read().evidence_reason,'observed_nonmatch');
 db.exec('UPDATE mushrooms SET last_seen=1797800011');
 assert.equal(read().evidence_reason,'evidence_conflict');
 db.close();
});

test('recent candidate paging uses the discovery range index instead of walking old identities',()=>{
 const db=fixture();
 db.exec(readFileSync(new URL('../drizzle/0029_third_giant_girl.sql',import.meta.url),'utf8'));
 db.exec('BEGIN');
 for(let i=0;i<512;i++){
  const id=`new-${String(i).padStart(4,'0')}`;
  db.prepare("INSERT INTO mushrooms SELECT ?,1000,3,2,2,35,0,0,'',1,2,1,0").run(id);
  db.prepare("INSERT INTO mushroom_challenges VALUES(?,?,1000,100,'challenge_start')").run(id,id);
 }
 db.exec('COMMIT');
 const plan=db.prepare('EXPLAIN QUERY PLAN '+REPORT_CANDIDATES_SQL).all(90,101,'',3,120000);
 assert.match(plan.map(r=>r.detail).join('\n'),/SEARCH mushroom_challenges USING INDEX mushroom_challenges_discovery_idx.*first_recorded_at/);
 const page=db.prepare(REPORT_CANDIDATES_SQL).all(90,101,'',3,120000);
 assert.equal(page.length,501);
 const next=db.prepare(REPORT_CANDIDATES_SQL).all(90,101,page[499].challenge_key,3,120000);
 assert.equal(next.length,13);
 assert.equal(new Set([...page.slice(0,500),...next].map(r=>r.challenge_key)).size,513);
 db.close();
});

test('exact target/agent evidence survives queue rotation, without current time re-filter',async()=>{
 const db=fixture();
 const read=()=>db.prepare(REPORT_EVIDENCE_SQL).all('batch001','batch001').map(r=>reportEvidence(r,120000));
 assert.equal(read()[0].eligible,true);assert.equal(read()[0].verified_at,105000);
 const adapter={prepare:s=>({bind:(...args)=>()=>db.prepare(s).run(...args)}),batch:async ss=>{
 db.exec('BEGIN');try{ss.forEach(f=>f());db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}};
 await archiveAndDeleteTargets(adapter,1,120000);
 assert.equal(read()[0].eligible,true);
 db.exec("UPDATE mushroom_observations SET agent_id='other'");
 assert.equal(read()[0].refreshed,false);
 db.exec("UPDATE mushroom_observations SET agent_id='leo',target_id=2");
 assert.equal(read()[0].refreshed,false);
 db.close();
});

test('new challenge, later full participants and expired records cannot reuse old approval',()=>{
 const db=fixture();
 const read=()=>reportEvidence(db.prepare(REPORT_EVIDENCE_SQL).get('batch001','batch001'),120000);
 db.exec('UPDATE mushrooms SET challenger_count=5');assert.equal(read().eligible,false);
 assert.equal(read().reason,'participants_full');
 db.exec('UPDATE mushrooms SET challenger_count=2,start_ms=2000');assert.equal(read().reason,'challenge_changed');
 db.exec('UPDATE mushrooms SET start_ms=1000,finish_ms=119000');assert.equal(read().reason,'expired');
 db.close();
});

test('a later positive never conceals mixed levels within the same target and lease',()=>{
 const db=fixture();
 const read=()=>reportEvidence(db.prepare(REPORT_EVIDENCE_SQL).get('batch001','batch001'),120000);
 db.exec("INSERT INTO mushroom_observations VALUES('older','p/1000',1,'leo',103,4,2,1,35,0)");
 assert.equal(read().evidence_reason,'evidence_conflict');
 assert.equal(read().eligible,false);assert.equal(read().refreshed,false);
 db.exec("UPDATE mushroom_observations SET received_at=99 WHERE key='older'");
 assert.equal(read().eligible,true);
 db.close();
});
