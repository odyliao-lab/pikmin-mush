import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {GIANT_CENSUS_CANDIDATES_SQL,reportEvidence} from '../lib/report-evidence.mjs';

test('controller census route authenticates, paginates completely and rejects other profiles',async()=>{
 const {readFileSync}=await import('node:fs');const {Script}=await import('node:vm');const ts=(await import('typescript')).default;
 const evidence=await import('../lib/report-evidence.mjs');
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE mushroom_challenges(key TEXT,location_id TEXT,start_ms INTEGER,identity_confidence TEXT,first_recorded_at INTEGER); CREATE TABLE mushroom_locations(id TEXT,lat REAL,lng REAL); CREATE TABLE mushroom_observations(key TEXT,challenge_key TEXT,received_at INTEGER,level INTEGER,type INTEGER,challenger_count INTEGER,challenger_capacity INTEGER,finish_ms INTEGER);');
 for(let i=0;i<502;i++){
  const key='c'+String(i).padStart(4,'0');
  db.prepare('INSERT INTO mushroom_challenges VALUES(?,?,?,?,?)').run(key,key,90000,'known',100);
  db.prepare('INSERT INTO mushroom_locations VALUES(?,?,?)').run(key,25,121);
  db.prepare('INSERT INTO mushroom_observations VALUES(?,?,?,?,?,?,?,?)').run(key,key,101,4,14,5,40,0);
 }
 let authorized=true,reads=0;const out={};
 const adapter={prepare(sql){let values=[];return{bind(...v){values=v;return this},async all(){reads++;return{results:sql===evidence.REPORT_CANDIDATES_SQL?[]:db.prepare(sql).all(...values)}}}}};
 new Script(ts.transpileModule(readFileSync(new URL('../app/api/controller/report-candidates/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText).runInNewContext({exports:out,URL,Date,require(p){
  if(p.endsWith('/cloud'))return {controllerAuthorized:()=>authorized,ensureSchema:async()=>{},runtime:()=>({DB:adapter}),noStoreJson:(d,status=200)=>Response.json(d,{status})};
  if(p.endsWith('/report-evidence.mjs'))return evidence;throw Error(p);
 }});
 const base='https://test/api/controller/report-candidates?from=100&to=200&level=4';
 authorized=false;assert.equal((await out.GET(new Request(base+'&profile=giant-census-v1'))).status,401);assert.equal(reads,0);
 authorized=true;
 for(const suffix of ['&profile=unknown','&profile=giant-census-v1&level=3']){
  const url=suffix.includes('level=3')?base.replace('level=4','level=3')+'&profile=giant-census-v1':base+suffix;
  assert.equal((await out.GET(new Request(url))).status,400);
 }
 assert.equal(reads,0);
 const one=await (await out.GET(new Request(base+'&profile=giant-census-v1'))).json();
 assert.equal(one.profile,'giant-census-v1');assert.equal(one.rows.length,500);assert.equal(one.next_cursor,'c0499');
 const two=await (await out.GET(new Request(base+'&profile=giant-census-v1&cursor='+one.next_cursor))).json();
 assert.equal(two.rows.length,2);assert.equal(two.next_cursor,null);
 const old=await (await out.GET(new Request(base))).json();assert.equal(old.profile,undefined);assert.deepEqual(old.rows,[]);
});

const row={status:'completed',leased_at:100001,completed_at:110000,report_tag:'',current_seen:109,mixed_levels:0,
 received_at:109,level:4,type:14,start_ms:90000,current_start_ms:90000,current_level:4,current_type:14,
 challenger_count:5,challenger_capacity:40,current_count:5,current_capacity:40,finish_ms:0,current_finish_ms:0,
 invalidated_at:0,giant_recheck_status:'',verification_kind:'candidate-giant'};
test('opt-in census permits five with room, leaves daily policy unchanged',()=>{
 assert.equal(reportEvidence(row,110000).eligible,false);
 assert.equal(reportEvidence(row,110000,'giant-census-v1').eligible,true);
 assert.equal(reportEvidence({...row,verification_kind:'candidate'},110000,'giant-census-v1').eligible,false);
});
test('census fails closed for full, over limit, missing receipt and post-receipt changes',()=>{
 for(const patch of [
 {challenger_capacity:5,current_capacity:5},
 {challenger_count:6,current_count:6},
 {challenger_count:4,current_count:4,challenger_capacity:4,current_capacity:4},
 {challenger_count:-1,current_count:-1},
 {challenger_count:4.5,current_count:4.5},
 {challenger_capacity:40.5,current_capacity:40.5},
 {challenger_capacity:0,current_capacity:0},
 {received_at:null},{status:'failed'},{mixed_levels:1},
 {current_count:4},{current_start_ms:1},{current_level:3},
 {finish_ms:100000},{current_finish_ms:100000},{invalidated_at:1},{giant_recheck_status:'invalid'}
 ])assert.equal(reportEvidence({...row,...patch},110000,'giant-census-v1').eligible,false,JSON.stringify(patch));
 assert.equal(reportEvidence({...row,challenger_count:0,current_count:0},110000,'giant-census-v1').eligible,true);
});
test('census inventory includes five/full/disappeared former giants, immutable window and cursor',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`
 CREATE TABLE mushroom_challenges(key TEXT PRIMARY KEY,location_id TEXT,start_ms INTEGER,identity_confidence TEXT,first_recorded_at INTEGER);
 CREATE TABLE mushroom_locations(id TEXT PRIMARY KEY,lat REAL,lng REAL);
 CREATE TABLE mushroom_observations(key TEXT PRIMARY KEY,challenge_key TEXT,received_at INTEGER,level INTEGER,type INTEGER,challenger_count INTEGER,challenger_capacity INTEGER,finish_ms INTEGER);
 `);
 for(let i=0;i<6;i++){
  const id='p'+i,key='c'+i;
  db.prepare('INSERT INTO mushroom_challenges VALUES(?,?,?,?,?)').run(key,id,90000,'known',i<4?100:200);
  db.prepare('INSERT INTO mushroom_locations VALUES(?,?,?)').run(id,25,121);
  db.prepare('INSERT INTO mushroom_observations VALUES(?,?,?,?,?,?,?,?)').run('o'+i,key,101,i===3?3:4,14,[5,40,0,1,1,1][i],40,0);
 }
 const rows=db.prepare(GIANT_CENSUS_CANDIDATES_SQL).all(100,200,'',200);
 assert.deepEqual(rows.map(x=>x.id),['p0','p1','p2']);
 assert.deepEqual(rows.map(x=>x.challenger_count),[5,40,0]);
 assert.ok(rows.every(x=>x.level===4 && x.discovered_at===100));
 assert.deepEqual(db.prepare(GIANT_CENSUS_CANDIDATES_SQL).all(100,200,'c0',200).map(x=>x.id),['p1','p2']);
 db.prepare('UPDATE mushroom_observations SET received_at=200 WHERE challenge_key=?').run('c2');
 assert.deepEqual(db.prepare(GIANT_CENSUS_CANDIDATES_SQL).all(100,200,'',200).map(x=>x.id),['p0','p1']);
});
