import {adminAuthorized,ensureSchema,noStoreJson,runtime} from '../../../../lib/cloud';
import {effortSql,yieldSql,cityScores,capacity} from '../../../../lib/adaptive.mjs';

export async function GET(request: Request) {
  if(!adminAuthorized(request)) return noStoreJson({error:'forbidden'},403);
  await ensureSchema();
  const db=runtime().DB, now=Date.now();
  const job=await db.prepare(`SELECT id,cycle,json_extract(config_json,'$.allocationMode') AS mode
    FROM scan_jobs WHERE status IN ('queued','running','paused') ORDER BY id DESC LIMIT 1`)
    .first<{id:number;cycle:number;mode:string|null}>();
  if(!job) return noStoreJson({error:'idle'},409);
  const coverage=await db.prepare(`SELECT COUNT(*) total, SUM(status='completed') done,
    COUNT(DISTINCT country||'/'||city) cities,
    COUNT(DISTINCT CASE WHEN status='completed' THEN country||'/'||city END) covered
    FROM scan_targets WHERE job_id=? AND cycle=? AND verification_kind=''`).bind(job.id,job.cycle).first();
  type Agent={id:string;display_name:string};
  type Rate={agent_id:string;n:number;ms:number};
  type City={city:string;country:string;n:number;unique_count:number;elemental:number;giant:number};
  const agents:{results:Agent[]}=await db.prepare('SELECT id,display_name FROM scan_agents WHERE enabled=1 AND paused=0 AND last_seen>?')
    .bind(now-1800000).all<{id:string;display_name:string}>();
  const rates:{results:Rate[]}=await db.prepare(effortSql).bind(now-86400000,now).all<{agent_id:string;n:number;ms:number}>();
  const weights=capacity(rates.results,agents.results.map(a=>a.id));
  const epoch=await db.prepare("SELECT last_run_at FROM maintenance_state WHERE name='allocation-history-v2'").first<{last_run_at:number}>();
  const start=Math.max(now-70*3600000,epoch?.last_run_at||now);
  const rows:City[]=start<now?(await db.prepare(yieldSql).bind(start,now).all<{city:string;country:string;n:number;unique_count:number;elemental:number;giant:number}>()).results:[];
  const scores:Record<string,number>=cityScores(rows);
  return noStoreJson({job,coverage,hours:Math.floor((now-start)/3600000),
    agents:agents.results.map(a=>{
      const rate=rates.results.find(r=>r.agent_id===a.id);
      return {name:a.display_name,rate:rate?.ms?Math.round(3600000*rate.n/rate.ms):null,weight:weights[a.id]};
    }),
    cities:rows.map(r=>({...r,qualified:!!scores[JSON.stringify([r.country,r.city])]}))
      .sort((a,b)=>b.elemental+b.giant-a.elemental-a.giant||b.unique_count-a.unique_count).slice(0,1000)});
}
