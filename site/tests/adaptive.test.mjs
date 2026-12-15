import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {capacity,cityScores,redistribute,yieldSql,effortSql} from '../lib/adaptive.mjs';
import {planDailyRotation} from '../lib/rotation-plan.mjs';

test('capacity is bounded and follows the agent on both route orders',()=>{
 const ids=['a','b','agent-libra-a6ee0460'];
 const weights=capacity([{agent_id:'a',n:120,ms:1000000},{agent_id:'b',n:60,ms:3000000}],ids);
 assert.equal(weights.b,.65);
 assert.equal(weights[ids[2]],.85);
 for(const day of ['14','15']){
   const at=Date.parse('2026-12-'+day+'T12:00:00+08:00');
   const routes=planDailyRotation(ids,at,{},weights).assignments;
   assert.ok(routes[0].workload>routes[1].workload);
   assert.deepEqual(routes.flatMap(r=>r.packs).sort(),planDailyRotation(ids,at).assignments.flatMap(r=>r.packs).sort());
 }
});

test('only sample qualified cities within each country, keep exploration and Berlin fixed',()=>{
 const rows=['low','high','new','柏林 Berlin'].map((city,i)=>({city,country:'德國',n:40,days:2,
   span_ms:i===2?100:86400000,unique_count:i===1?40:0,elemental:0,giant:0}));
 const scores=cityScores(rows);
 assert.equal(Object.keys(scores).length,3);
 const limits=[10,10,10,30];
 redistribute(rows.map(r=>({name:r.city,country:r.country})),rows.map(()=>Array(60)),limits,scores);
 assert.deepEqual(limits,[3,17,10,30]);
});

test('city query deduplicates archived targets and receipts, excludes verification and late observations',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE scan_targets(id,country,city,completed_agent_id,leased_at,completed_at,status,verification_kind);
 CREATE TABLE scan_target_history AS SELECT * FROM scan_targets;
 CREATE TABLE mushroom_observations(target_id,agent_id,challenge_key,level,type,received_at,challenger_capacity,challenger_count,finish_ms);
 CREATE TABLE mushroom_challenges(key,identity_confidence);
 CREATE TABLE scan_agent_events(agent_id,at,duration_ms,target_id,event_type);
 INSERT INTO scan_targets VALUES(1,'x','city','a',1000,3000,'completed',''),(2,'x','city','a',1000,3000,'completed','return');
 INSERT INTO scan_target_history SELECT * FROM scan_targets;
 INSERT INTO mushroom_challenges VALUES('one','challenge_start'),('two','challenge_start');
 INSERT INTO mushroom_observations VALUES(1,'a','one',3,11,2,5,0,0),(1,'a','one',3,11,2,5,0,0),
 (2,'a','two',4,10,2,5,0,0),(1,'a','two',4,10,4,5,0,0);`);
 const result=db.prepare(yieldSql).get({'1':0,'2':5000});
 assert.equal(result.n,1);
 assert.equal(result.elemental,1);
 assert.equal(result.giant,0);
 assert.deepEqual(db.prepare(effortSql).all(0,5000),[]);
 db.close();
});
