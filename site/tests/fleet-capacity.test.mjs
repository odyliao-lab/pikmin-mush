import * as adaptive from '../lib/adaptive.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import {webcrypto} from 'node:crypto';
import ts from 'typescript';
import * as policy from '../lib/fleet-policy.mjs';
import * as plans from '../lib/rotation-plan.mjs';
import * as landMask from '../lib/land-mask.mjs';

function load(path, dependencies = {}, extra = '') {
  const exports = {};
  new Script(ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8')+extra,
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)
    .runInNewContext({exports,Response,TextEncoder,crypto:webcrypto,Date,console,
      require(name) { assert.ok(Object.hasOwn(dependencies,name),name); return dependencies[name]; }});
  return exports;
}
const catalog = load('lib/scan-plans.ts',{'./adaptive.mjs':adaptive,'./land-mask.mjs':landMask});

function fixture(t, count=5) {
  const sql = new DatabaseSync(':memory:'); t.after(()=>sql.close());
  sql.exec(readFileSync(new URL('../drizzle/0020_romantic_namor.sql',import.meta.url),'utf8'));
  for(const file of ['0002_left_luckman.sql','0003_fair_dragon_man.sql']) {
    // The base job schema below is intentionally scoped; the actual agent and
    // target migrations supply defaults used by the production endpoints.
    if(file.startsWith('0003')) sql.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
  }
  sql.exec(`ALTER TABLE scan_agents ADD paused INTEGER DEFAULT 0;
    CREATE TABLE controller_dispatches(batch TEXT PRIMARY KEY,state TEXT);
    ALTER TABLE scan_targets ADD verification_kind TEXT DEFAULT '';
    ALTER TABLE scan_targets ADD required_agent_id TEXT DEFAULT '';
    ALTER TABLE scan_targets ADD priority INTEGER DEFAULT 0;
    CREATE TABLE scan_rotation_settings(id INTEGER PRIMARY KEY,enabled INTEGER,config_json TEXT);
    INSERT INTO scan_rotation_settings VALUES(1,1,'{}');
    CREATE TABLE scan_rotation_runs(schedule_date TEXT PRIMARY KEY,status TEXT,job_id INTEGER,
      assignments_json TEXT,message TEXT,created_at INTEGER,updated_at INTEGER);
    CREATE TABLE scan_jobs(id INTEGER PRIMARY KEY,status TEXT,config_json TEXT,plan_json TEXT,
      total_points INTEGER,loop INTEGER,message TEXT,created_at INTEGER,updated_at INTEGER,
      finished_at INTEGER,cycle INTEGER DEFAULT 0);`);
  const now = Date.parse('2026-10-29T12:00:00+08:00');
  for(let i=0;i<count;i++) sql.prepare(`INSERT INTO scan_agents
    (id,display_name,last_seen,created_at,updated_at) VALUES(?,?,?,0,0)`).run('a'+i,'A'+i,now);
  sql.prepare(`INSERT INTO scan_agents(id,display_name,enabled,last_seen,created_at,updated_at)
    VALUES('scorpio','Scorpio',0,?,0,0)`).run(now);
  const db={prepare(query){return {query,args:[],bind(...args){assert.ok(args.length<=100);this.args=args;return this;},
    async first(){return sql.prepare(query).get(...this.args)??null;},
    async all(){return {results:sql.prepare(query).all(...this.args)};},
    async run(){return {meta:sql.prepare(query).run(...this.args)};}};},
    async batch(items){sql.exec('BEGIN');try{const r=items.map(x=>({meta:sql.prepare(x.query).run(...x.args)}));sql.exec('COMMIT');return r;}catch(e){sql.exec('ROLLBACK');throw e;}}};
  const cloud={runtime:()=>({DB:db}),ensureSchema:async()=>{},adminAuthorized:r=>r.headers.get('Authorization')==='admin',
    sameOrigin:r=>r.headers.get('Origin')==='https://fixture.test',noStoreJson:(v,s=200)=>Response.json(v,{status:s})};
  const scans={appendScanLog:async()=>{},parseJobPlan:j=>JSON.parse(j.plan_json)};
  const targets=load('lib/targets.ts',{'./cloud':cloud,'./scans':scans});
  const rotation=load('lib/rotation.ts',{'./adaptive.mjs':adaptive,'./cloud':cloud,'./scan-plans':catalog,'./scans':scans,'./targets':targets,
    './rotation-plan.mjs':plans,'./fleet-policy.mjs':policy});
  let sequence=0;
  const fleet=load('lib/fleet.ts',{'./cloud':cloud,'./scans':scans,'./rotation':rotation,'./targets':targets,
    './target-history.mjs':{},'./scan-plans':catalog,'./scan-outcomes.mjs':{},
    './metrics':{versionCompatibility:()=>({compatible:true}),recordAgentEvent:async()=>{}},
    './fleet-policy.mjs':policy,'./rotation-plan.mjs':plans},'\nexport {candidateTarget};');
  const auth={hashAgentToken:async token=>'hashed-'+token,issueAgentCredential:()=>({id:'new'+(++sequence),token:'fixture-independent-'+sequence})};
  const dependencies={'../../../../../lib/cloud':cloud,'../../../../../lib/fleet':auth,'../../../../../lib/fleet-policy.mjs':policy};
  const enroll=load('app/api/admin/agents/enroll/route.ts',dependencies);
  const action=load('app/api/admin/agents/action/route.ts',dependencies);
  const post=(route,body,authorized=true)=>route.POST(new Request('https://fixture.test/api',{method:'POST',
    headers:{'Content-Type':'application/json',Origin:'https://fixture.test',Authorization:authorized?'admin':'controller'},body:JSON.stringify(body)}));
  return {sql,db,now,rotation,fleet,enroll,action,post,scans};
}

test('enrollment stages unique disabled nodes; qualification and atomic twelve-node activation gates',async t=>{
  assert.equal(policy.MAX_ENABLED_AGENTS,12);
  const f=fixture(t,11);
  assert.equal((await f.post(f.enroll,{name:'Gemini'},false)).status,403);
  const a=await (await f.post(f.enroll,{name:'Gemini'})).json();
  const b=await (await f.post(f.enroll,{name:'Reserve'})).json();
  assert.notEqual(a.token,b.token);
  assert.equal(f.sql.prepare('SELECT enabled FROM scan_agents WHERE id=?').get(a.agent.id).enabled,0);
  assert.equal((await f.post(f.action,{agentId:a.agent.id,action:'enable'})).status,409);
  for(const id of [a.agent.id,b.agent.id]) assert.equal((await f.post(f.action,{agentId:id,action:'update-qualification',rotationSlots:['emea']})).status,200);
  const results=await Promise.all([a,b].map(x=>f.post(f.action,{agentId:x.agent.id,action:'enable'})));
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM scan_agents WHERE enabled=1').get().n,12);
  assert.equal(f.sql.prepare("SELECT enabled FROM scan_agents WHERE id='scorpio'").get().enabled,0);
  const enabled=f.sql.prepare("SELECT id FROM scan_agents WHERE id LIKE 'new%' AND enabled=1").get().id;
  assert.equal((await f.post(f.action,{agentId:enabled,action:'update-qualification',rotationSlots:['asia']})).status,409);
  assert.equal((await f.post(f.action,{agentId:enabled,action:'disable'})).status,200);
  assert.equal((await f.post(f.action,{agentId:enabled,action:'update-qualification',rotationSlots:['world']})).status,400);
});

test('automatic and manual rotation retain coordinated work until return and resumed-data close',async t=>{
 const f=fixture(t,6);
 f.sql.exec("INSERT INTO controller_dispatches VALUES('return-awaiting-ack','active')");
 assert.equal(await f.rotation.ensureDailyRotation(f.now),null);
 assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM scan_jobs').get().n,0);
 await assert.rejects(f.rotation.redeployDailyRotation(f.now),/回程/);
 f.sql.exec("UPDATE controller_dispatches SET state='closed'");
 const run=await f.rotation.ensureDailyRotation(f.now);assert.ok(run.job_id);
});

for(const count of [4,5,6,7,8,9,10,11,12]) test(`${count} eligible devices materialize automatic and manual routes without loss`,async t=>{
  const f=fixture(t,count);
  for(const [index,time] of ['04:00','12:00','20:00'].entries()) {
    const now=Date.parse(`2026-10-29T${time}:00+08:00`);
    f.sql.prepare('UPDATE scan_agents SET last_seen=?').run(now);
    for(const manual of [false,true]) {
      const run=manual?await f.rotation.redeployDailyRotation(now):await f.rotation.ensureDailyRotation(now);
      const assignments=manual?run.assignments:JSON.parse(run.assignments_json);
      assert.equal(assignments.length,count);
      assert.ok(assignments.every(a=>a.agentId!=='scorpio'&&a.packs.length));
      const assignedPacks=assignments.flatMap(a=>a.packs);
      assert.equal(assignedPacks.length, new Set(assignedPacks).size);
      const packs=[...new Set(assignedPacks)];
      assert.deepEqual([...packs].sort(),plans.ROTATION_DAYS[index].flatMap(r=>r.packs).sort());
      const job=f.sql.prepare('SELECT * FROM scan_jobs WHERE id=?').get(run.job_id);
      const rows=f.sql.prepare('SELECT * FROM scan_targets WHERE job_id=?').all(job.id);
      assert.equal(rows.length,job.total_points);
      assert.ok(rows.length>0&&rows.length<30000);
      assert.equal(rows.length,new Set(rows.map(x=>`${x.country}/${x.city}/${x.lat}/${x.lng}`)).size);
      for(const assignment of assignments) assert.ok(rows.some(x=>assignment.countries.includes(x.country)));
      const expectedCities=catalog.COUNTRY_PACK_CATALOG.filter(p=>packs.includes(p.id)).reduce((n,p)=>n+p.cities.length,0);
      assert.equal(new Set(rows.map(x=>`${x.country}/${x.city}`)).size,expectedCities);
      const cfg=JSON.parse(job.config_json);
      if(index===1) assert.equal(rows.filter(x=>x.city==='柏林 Berlin').length,3*cfg.rotationSamplesPerCity);
      else assert.equal(cfg.rotationCitySampling,undefined);
    }
  }
});

test('qualification excludes untested slots, paused/offline/disabled nodes; fallback cannot escape it',async t=>{
  const f=fixture(t);
  const rows=f.sql.prepare('SELECT * FROM scan_agents').all();
  const gemini={...rows[0],id:'gemini',capabilities_json:'{"rotation_slots":["emea"]}'};
  const all=[...rows,gemini,{...gemini,id:'paused',paused:1},{...gemini,id:'offline',last_seen:0}];
  assert.equal(policy.rotationEligibleAgents(all,'emea',f.now).length,6);
  assert.equal(policy.rotationEligibleAgents(all,'asia',f.now).length,5);
  assert.deepEqual(policy.rotationSlots('{broken'),[]);
  assert.deepEqual(policy.rotationSlots('{"rotation_slots":["world"]}'),[]);
  assert.equal(policy.rotationSlots('{}'),null);
  const run=await f.rotation.ensureDailyRotation(f.now);
  const job=f.sql.prepare('SELECT * FROM scan_jobs WHERE id=?').get(run.job_id);
  const candidate=await f.fleet.candidateTarget(job,{...gemini,region_tags_json:'["日本"]'},true);
  assert.ok(candidate);
  const countries=plans.ROTATION_DAYS[1].flatMap(r=>r.packs).map(id=>catalog.COUNTRY_PACK_CATALOG.find(p=>p.id===id).name);
  assert.ok(countries.includes(candidate.country));
  f.sql.prepare('UPDATE scan_targets SET country=?').run('日本');
  assert.equal(await f.fleet.candidateTarget(job,gemini,true),null);
  assert.ok(await f.fleet.candidateTarget(job,rows[0],true),'legacy fallback preserved');
});


test('directed points survive preferred-tag drift without escaping ownership or qualification',async t=>{
  const f=fixture(t);
  const run=await f.rotation.ensureDailyRotation(f.now);
  const job=f.sql.prepare('SELECT * FROM scan_jobs WHERE id=?').get(run.job_id);
  const agent={...f.sql.prepare('SELECT * FROM scan_agents WHERE id=?').get('a0'),
    region_tags_json:'[]',capabilities_json:'{}'};
  const pack=plans.ROTATION_DAYS[1].flatMap(r=>r.packs)[0];
  const preferred=catalog.COUNTRY_PACK_CATALOG.find(p=>p.id===pack).name;
  agent.region_tags_json=JSON.stringify([preferred]);
  const [regular,own,foreign]=f.sql.prepare('SELECT id FROM scan_targets WHERE job_id=? ORDER BY id LIMIT 3').all(job.id);
  f.sql.prepare("UPDATE scan_targets SET status='completed' WHERE job_id=?").run(job.id);
  const queue=f.sql.prepare("UPDATE scan_targets SET status='queued',country=?,required_agent_id=?,priority=? WHERE id=?");
  queue.run(preferred,'',0,regular.id);
  queue.run('日本',agent.id,100,own.id);
  queue.run(preferred,'a1',200,foreign.id);
  assert.equal((await f.fleet.candidateTarget(job,agent)).id,own.id,
    'reserved work must not starve behind a nonempty preferred-country queue');
  assert.equal((await f.fleet.candidateTarget(job,agent,true)).id,own.id,
    'fallback still excludes another Agent\'s higher-priority reservation');
  const restricted={...agent,capabilities_json:'{"rotation_slots":["emea"]}'};
  assert.equal((await f.fleet.candidateTarget(job,restricted)).id,regular.id,
    'a reservation does not grant an unqualified country');
  assert.equal((await f.fleet.candidateTarget(job,restricted,true)).id,regular.id);
  assert.equal(await f.fleet.candidateTarget(job,{...agent,capabilities_json:'{"rotation_slots":[]}'}),null);
  f.sql.prepare("UPDATE scan_targets SET status='completed' WHERE id=?").run(own.id);
  assert.equal((await f.fleet.candidateTarget(job,agent)).id,regular.id,
    'ordinary preferred-route behavior resumes after reserved work completes');
});

test('region expansion keeps the current job and lease when Virgo rejoins; next switch redistributes',async t=>{
  const f=fixture(t,6);
  const at=iso=>Date.parse(iso+'+08:00');
  const before=at('2026-10-30T13:00:00');
  f.sql.prepare('UPDATE scan_agents SET last_seen=?').run(before);
  const first=await f.rotation.ensureDailyRotation(before);
  // Model the deployed six-agent route before the new city packs existed.
  const added=new Set(['ua','ke','za']);
  const addedCountries=catalog.COUNTRY_PACK_CATALOG.filter(p=>added.has(p.id)).map(p=>p.name);
  for(const country of addedCountries)f.sql.prepare('DELETE FROM scan_targets WHERE country=?').run(country);
  const oldAssignments=JSON.parse(first.assignments_json).map(a=>({...a,
    packs:a.packs.filter(p=>!added.has(p)),countries:a.countries.filter(c=>!addedCountries.includes(c))}));
  const frozen=JSON.stringify(oldAssignments);
  f.sql.prepare('UPDATE scan_rotation_runs SET assignments_json=? WHERE schedule_date=?').run(frozen,first.schedule_date);
  const leased=f.sql.prepare('SELECT id FROM scan_targets WHERE job_id=? LIMIT 1').get(first.job_id).id;
  f.sql.prepare("UPDATE scan_targets SET status='leased',lease_agent_id='a0',lease_token='fixture-lease' WHERE id=?").run(leased);
  f.sql.prepare(`INSERT INTO scan_agents(id,display_name,last_seen,created_at,updated_at)
    VALUES('virgo','Virgo',?,0,0)`).run(before);
  const resumed=await f.rotation.ensureDailyRotation(at('2026-10-30T13:01:00'));
  assert.equal(resumed.job_id,first.job_id);
  assert.equal(resumed.assignments_json,frozen);
  assert.equal(f.sql.prepare('SELECT status FROM scan_targets WHERE id=?').get(leased).status,'leased');
  for(const country of addedCountries)assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM scan_targets WHERE country=?').get(country).n,0);
  const switchAt=at('2026-10-30T20:00:00');
  f.sql.prepare('UPDATE scan_agents SET last_seen=?').run(switchAt);
  const next=await f.rotation.ensureDailyRotation(switchAt);
  assert.notEqual(next.job_id,first.job_id);
  assert.equal(JSON.parse(next.assignments_json).length,7);
  assert.equal(f.sql.prepare('SELECT status FROM scan_targets WHERE id=?').get(leased).status,'cancelled');
  const noon=at('2026-10-31T12:00:00');
  f.sql.prepare('UPDATE scan_agents SET last_seen=?').run(noon);
  const expanded=await f.rotation.ensureDailyRotation(noon);
  const packs=JSON.parse(expanded.assignments_json).flatMap(a=>a.packs);
  for(const id of added)assert.equal(packs.filter(p=>p===id).length,1);
  for(const country of addedCountries)assert.ok(f.sql.prepare('SELECT COUNT(*) n FROM scan_targets WHERE job_id=? AND country=?').get(expanded.job_id,country).n>0);
});

test('legacy queued verification kinds block manual redeploy without cancellation or agent changes',async t=>{
  const f=fixture(t,9);
  const first=await f.rotation.ensureDailyRotation(f.now);
  const target=f.sql.prepare('SELECT id FROM scan_targets WHERE job_id=? LIMIT 1').get(first.job_id).id;
  f.sql.prepare("UPDATE scan_targets SET verification_kind='return',status='leased',lease_agent_id='a0',lease_token='fixture' WHERE id=?").run(target);
  const before=f.sql.prepare('SELECT id,status,lease_agent_id,lease_token FROM scan_targets WHERE id=?').get(target);
  const tags=f.sql.prepare('SELECT id,region_tags_json FROM scan_agents ORDER BY id').all();
  await assert.rejects(()=>f.rotation.redeployDailyRotation(f.now+1000),/正式複查/);
  assert.equal(await f.rotation.ensureDailyRotation(f.now+1000),null);
  assert.deepEqual(f.sql.prepare('SELECT id,status,lease_agent_id,lease_token FROM scan_targets WHERE id=?').get(target),before);
  assert.deepEqual(f.sql.prepare('SELECT id,region_tags_json FROM scan_agents ORDER BY id').all(),tags);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM scan_jobs').get().n,1);
});

test('changed automatic route revision reconciles once, preserving the original next switch',async t=>{
  const f=fixture(t,9);
  const first=await f.rotation.ensureDailyRotation(f.now);
  const old=JSON.parse(first.assignments_json).map(a=>({...a,id:a.id+'-legacy'}));
  f.sql.prepare('UPDATE scan_rotation_runs SET assignments_json=? WHERE schedule_date=?').run(JSON.stringify(old),first.schedule_date);
  const next=await f.rotation.ensureDailyRotation(f.now+1000);
  assert.notEqual(next.job_id,first.job_id);
  assert.equal(f.sql.prepare('SELECT status FROM scan_jobs WHERE id=?').get(first.job_id).status,'cancelled');
  const again=await f.rotation.ensureDailyRotation(f.now+2000);
  assert.equal(again.job_id,next.job_id);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM scan_jobs').get().n,2);
  const config=JSON.parse(f.sql.prepare('SELECT config_json FROM scan_jobs WHERE id=?').get(next.job_id).config_json);
  assert.equal(config.landMaskRevision,landMask.LAND_MASK_REVISION);
  assert.equal(plans.rotationWindow(f.now).nextSwitchAt,plans.rotationWindow(f.now+2000).nextSwitchAt);
});

test('ordinary roster churn keeps the job, all points and in-flight ownership',async t=>{
  const f=fixture(t,8);
  const run=await f.rotation.ensureDailyRotation(f.now);
  const first=f.sql.prepare('SELECT id FROM scan_targets ORDER BY id LIMIT 1').get().id;
  f.sql.prepare("UPDATE scan_targets SET status='leased',lease_agent_id='a1' WHERE id=?").run(first);
  f.sql.prepare("UPDATE scan_targets SET status='completed' WHERE id=?").run(first+1);
  const snapshot=()=>f.sql.prepare('SELECT id,status,lease_agent_id FROM scan_targets ORDER BY id').all();
  const points=snapshot();
  for(const enabled of [0,1]){
    f.sql.prepare("UPDATE scan_agents SET enabled=? WHERE id='a2'").run(enabled);
    const after=await f.rotation.ensureDailyRotation(f.now+1000);
    assert.equal(after.job_id,run.job_id);
    assert.equal(JSON.parse(after.assignments_json).length,7+enabled);
    assert.deepEqual(snapshot(),points);
  }
});

test('sustained cooling retags only queued work and waits for stable recovery', async t => {
  const f = fixture(t, 5);
  const first = await f.rotation.ensureDailyRotation(f.now);
  const routes = run => JSON.parse(run.assignments_json);
  const countries = run => [...new Set(routes(run).flatMap(r => r.countries))].sort();
  const poll = seconds => f.rotation.ensureDailyRotation(f.now + seconds * 1000);
  f.sql.exec(`UPDATE scan_targets SET status='leased',lease_agent_id='a1',lease_token='old'
              WHERE id=(SELECT min(id) FROM scan_targets)`);
  const snapshot = () => f.sql.prepare('SELECT id,status,lease_agent_id,lease_token FROM scan_targets ORDER BY id').all();
  const before = snapshot();
  f.sql.prepare("INSERT INTO agent_power_pauses VALUES('p','a1',?,NULL,'thermal-severe',?)").run(f.now, f.now);
  assert.equal((await poll(299)).assignments_json, first.assignments_json);
  f.sql.exec("INSERT INTO controller_dispatches VALUES('return','active')");
  assert.equal(await poll(300), null);
  assert.equal(f.sql.prepare('SELECT assignments_json FROM scan_rotation_runs').get().assignments_json, first.assignments_json);
  f.sql.exec("UPDATE controller_dispatches SET state='closed'");
  const rerouted = await poll(301);
  assert.equal(rerouted.job_id, first.job_id);
  assert.deepEqual(routes(rerouted).map(r => r.agentId).sort(), ['a0','a2','a3','a4']);
  assert.deepEqual(countries(rerouted), countries(first));
  assert.deepEqual(before, snapshot());
  f.sql.prepare("INSERT INTO agent_power_pauses VALUES('p2','a1',?,?,'battery-hot',?)")
    .run(f.now + 1000, f.now + 302_000, f.now + 302_000);
  assert.equal((await poll(421)).assignments_json, rerouted.assignments_json);
  const restored = await poll(422);
  assert.equal(restored.job_id, first.job_id);
  assert.equal(routes(restored).length, 5);
  assert.deepEqual(countries(restored), countries(first));
  assert.deepEqual(before, snapshot());
});

test('ordinary claim backs off a failing agent, leaves its lease alone and allows qualified fallback', async t => {
  const { sql, scans, rotation, fleet } = fixture(t, 3);
  sql.exec(readFileSync(new URL('../drizzle/0007_condemned_nekra.sql', import.meta.url), 'utf8'));
  sql.exec(`ALTER TABLE scan_jobs ADD started_at INTEGER DEFAULT 0;
    ALTER TABLE scan_jobs ADD current_country TEXT;
    ALTER TABLE scan_jobs ADD current_city TEXT;
    ALTER TABLE scan_jobs ADD current_lat REAL;
    ALTER TABLE scan_jobs ADD current_lng REAL;
    CREATE TABLE scanner_status(id INTEGER PRIMARY KEY, status_json TEXT, updated_at INTEGER);
    INSERT INTO scan_jobs(id,status,cycle,total_points) VALUES(592,'running',1,2);
    INSERT INTO scan_targets(id,job_id,cycle,sequence,country,city,lat,lng,created_at,updated_at,attempts)
      VALUES(1,592,1,1,'one','city',1,1,0,0,2),(2,592,1,2,'one','city',1,2,0,0,0);
    UPDATE scan_agents SET region_tags_json='["two"]' WHERE id='a2';`);
  const now = Date.now();
  const fail = (agent, age) => sql.prepare(`INSERT INTO scan_agent_events
    (agent_id,event_type,at,job_id,target_id) VALUES(?,'target_failed',?,592,1)`).run(agent, now - age);
  fail('a0', 20_000);
  fail('a0', 10_000);
  sql.prepare("INSERT INTO agent_power_pauses VALUES('p','a1',?,NULL,'thermal-severe',?)").run(now, now);
  rotation.ensureDailyRotation = async () => ({status:'completed', job_id:592});
  scans.activeJob = async () => sql.prepare('SELECT * FROM scan_jobs WHERE id=592').get();
  scans.parseJobConfig = () => ({dwellS:5, hopDelayS:1});
  const claim = id => fleet.claimTask({ id });
  assert.equal(await claim('a0'), null);
  assert.equal(await claim('a1'), null);
  assert.equal(sql.prepare('SELECT attempts FROM scan_targets WHERE id=1').get().attempts, 2);
  const concurrent = await Promise.all([claim('a2'), claim('a2')]);
  const taken = concurrent.find(Boolean);
  assert.equal(taken.target.id, 1);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM scan_targets WHERE lease_agent_id='a2' AND status='leased'").get().n, 1);
  fail('a2', 8_000);
  fail('a2', 4_000);
  assert.equal((await claim('a2')).leaseToken, taken.leaseToken);
  sql.prepare("INSERT INTO agent_power_pauses VALUES('fresh','a1',?,?,'thermal-severe',?)").run(now+1,now+2,now+2);
  assert.equal((await claim('a1')).target.id, 2);
});

test('latest open episode stays protected until strictly newer closure, with indexed lookup', t => {
  const { sql } = fixture(t, 2);
  const query = `SELECT ${policy.currentPowerHold} AS held FROM scan_agents a WHERE a.id='a0'`;
  const held = () => sql.prepare(query).get().held;
  const pause = sql.prepare("INSERT INTO agent_power_pauses VALUES(?,?,?,?,'thermal-severe',?)");
  pause.run('old','a0',1,null,100);
  pause.run('other','a1',10,11,11);
  assert.equal(held(), 1);
  pause.run('closed','a0',5,6,6);
  assert.equal(held(), 0);
  pause.run('tie','a0',5,null,7);
  assert.equal(held(), 1);
  pause.run('open','a0',7,null,8);
  assert.equal(held(), 1);
  sql.prepare("UPDATE agent_power_pauses SET resumed_at=9 WHERE key='open'").run();
  assert.equal(held(), 0);
  const plan = sql.prepare('EXPLAIN QUERY PLAN ' + query).all().map(r => r.detail).join('\n');
  assert.equal((plan.match(/power_pause_agent_time_idx/g) || []).length, 2);
  assert.doesNotMatch(plan, /SCAN (?:p|next)\b/);
});
