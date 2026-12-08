import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {Script} from 'node:vm';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import ts from 'typescript';
import * as retention from '../lib/history-retention.mjs';
import {browserWrite,privateJson} from '../lib/gps-access.mjs';

test('admin preview and selected removal run against local D1 with verified recovery',async t=>{
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules:true, script:'export default {fetch(){return new Response("fixture")}}',
    compatibilityDate:'2026-06-01', d1Databases:{DB:'job-cleanup-fixture'},
  }));
  t.after(()=>mf.dispose());
  const db = await mf.getD1Database('DB');
  for (const file of readdirSync(new URL('../drizzle',import.meta.url)).filter(f=>f.endsWith('.sql')).sort()) {
    const sql=readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8');
    await db.batch(sql.split('--> statement-breakpoint').filter(s=>s.trim()).map(s=>db.prepare(s.trim())));
  }
  const now=Date.now(), old=now-31*retention.DAY;
  await db.prepare("INSERT INTO maintenance_state(name,last_run_at) VALUES('history-retention-v1-policy',?)")
    .bind(now-retention.DRY_RUN_MS).run();
  const source=JSON.stringify('地域🌱'.repeat(78000));
  const insert=db.prepare(`INSERT INTO scan_jobs(id,status,config_json,plan_json,total_points,created_at,updated_at,finished_at)
    VALUES (?,'completed','{}',?,1,?,?,?)`);
  await insert.bind(1,source,old,old,old).run();
  await insert.bind(2,'[]',old,old,old).run();

  let admin=false;
  const route={};
  const sourceFile = new URL('../app/api/admin/retention/jobs/route.ts',import.meta.url);
  const code = ts.transpileModule(readFileSync(sourceFile,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
  new Script(code).runInNewContext({exports:route,URL,require(path){
    if (path.endsWith('/cloud')) return {adminAuthorized:()=>admin,runtime:()=>({DB:db}),
      readBoundedUtf8:async request=>({text:await request.text()})};
    if (path.endsWith('/gps-access.mjs')) return {browserWrite,privateJson};
    if (path.endsWith('/history-retention.mjs')) return retention;
    throw Error(path);
  }});
  const url='https://example.test/api/admin/retention/jobs';
  const get=()=>route.GET(new Request(url));
  const post=(origin='https://example.test',body={id:1,updatedAt:old})=>
    route.POST(new Request(url,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)}));
  assert.equal((await get()).status,403);
  assert.equal((await post()).status,403);
  admin=true;
  assert.equal((await post('https://elsewhere.test')).status,403);
  assert.equal((await post(undefined,{id:1,updatedAt:old,force:true})).status,400);
  const preview = await get();
  assert.equal(preview.headers.get('cache-control'),'private, no-store');
  const {jobs} = await preview.json();
  assert.deepEqual(jobs,[{id:1,status:'completed',finished_at:old,updated_at:old}]);
  const before = await db.prepare('SELECT * FROM scan_jobs WHERE id=1').first();
  await db.prepare(`CREATE TRIGGER corrupt_fixture AFTER INSERT ON retention_backups
    WHEN new.table_name='scan_jobs:chunks:v1' BEGIN
      UPDATE retention_backups SET row_json='corrupt' WHERE row_key=new.row_key;
    END`).run();
  assert.equal((await post()).status,503);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM retention_backups').first()).n,0);
  assert.deepEqual(await db.prepare('SELECT * FROM scan_jobs WHERE id=1').first(),before);
  await db.prepare('DROP TRIGGER corrupt_fixture').run();
  const removed = await post();
  assert.equal(removed.status,200);
  const {expiresAt}=await removed.json();
  assert.ok(expiresAt>=now+3*retention.DAY);
  assert.deepEqual((await (await get()).json()).jobs,[]);
  assert.equal((await post()).status,409);
  assert.equal(await retention.restoreRetentionBackup(db,'scan_jobs',1),true);
  assert.deepEqual(await db.prepare('SELECT * FROM scan_jobs WHERE id=1').first(),before);
});
