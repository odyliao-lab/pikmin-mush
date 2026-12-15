// Smooth small samples and reserve capacity for the verified report lead.
export function capacity(rows, ids) {
  const speeds = new Map(rows.filter(r=>r.n>=60 && r.ms>0 && ids.includes(r.agent_id))
    .map(r=>[r.agent_id,3600000*r.n/r.ms]));
  const sorted = [...speeds.values()].sort((a,b)=>a-b);
  const median = sorted[Math.floor(sorted.length/2)] || 1;
  return Object.fromEntries(ids.map(id=>{
    const relative = Math.min(1.35, Math.max(.65,(speeds.get(id)??median)/median));
    return [id,relative*(id==='agent-libra-a6ee0460' ? .85 : 1)];
  }));
}

/** @returns {Record<string,number>} */
export function cityScores(rows) {
  const scores = {};
  for(const r of rows) {
    if(!r.city || r.n<30 || r.days<2 || !(r.span_ms>=86400000)) continue;
    // One point per eligible challenge plus a bonus for elemental and giant.
    scores[JSON.stringify([r.country,r.city])] = (r.unique_count+r.elemental+r.giant+3)/(r.n+30);
  }
  return scores;
}

export function redistribute(regions, grids, limits, scores) {
  const groups = new Map();
  regions.forEach(({name,country},i)=>{
    const score = scores[JSON.stringify([country,name])];
    if(!Number.isFinite(score)||score<=0||name==='柏林 Berlin') return;
    if(!groups.has(country)) groups.set(country,[]);
    groups.get(country).push({i,score});
  });
  for(const group of groups.values()){
    const mean = group.reduce((n,x)=>n+x.score,0)/group.length;
    const donors=[],receivers=[];
    for(const {i,score} of group){
      const ratio = score/mean;
      const factor = ratio>=1.8?2:ratio>=1.2?1.5:ratio<.3?.25:ratio<.8?.5:1;
      const target = Math.max(1,Math.min(grids[i].length,Math.round(limits[i]*factor)));
      if(target<limits[i]) donors.push({i,score,target});
      if(target>limits[i]) receivers.push({i,score,target});
    }
    donors.sort((a,b)=>b.score-a.score);
    receivers.sort((a,b)=>b.score-a.score);
    while(donors.length && receivers.length){
      for(const dest of [...receivers]){
        const src=donors.at(-1);
        if(!src) break;
        limits[dest.i]++;
        limits[src.i]--;
        if(limits[src.i]===src.target) donors.pop();
        if(limits[dest.i]===dest.target) receivers.splice(receivers.indexOf(dest),1);
      }
    }
  }
}
// Read only on a new rotation or explicit admin request. Times are milliseconds
// for events and seconds for receipts. Never include verification or return trips.
export const effortSql = `SELECT agent_id,COUNT(*) n,SUM(MIN(duration_ms,180000)) ms
  FROM scan_agent_events WHERE at>=? AND at<? AND event_type='target_completed'
    AND duration_ms BETWEEN 1000 AND 720000 AND target_id>0 GROUP BY agent_id`;

export const yieldSql = `WITH points AS (
  SELECT id,country,city,completed_agent_id,leased_at,completed_at FROM scan_targets
  WHERE completed_at>=?1 AND completed_at<?2 AND status='completed' AND verification_kind=''
  UNION ALL
  SELECT h.id,h.country,h.city,h.completed_agent_id,h.leased_at,h.completed_at FROM scan_target_history h
  WHERE h.completed_at>=?1 AND h.completed_at<?2 AND h.status='completed' AND h.verification_kind=''
    AND NOT EXISTS(SELECT 1 FROM scan_targets t WHERE t.id=h.id)
), eligible AS (
  SELECT o.target_id,o.agent_id,o.challenge_key,o.level,o.type,o.received_at*1000 AS at
  FROM mushroom_observations o JOIN mushroom_challenges c ON c.key=o.challenge_key
  WHERE o.received_at>=CAST((?1+999)/1000 AS INTEGER) AND o.received_at<CAST((?2+999)/1000 AS INTEGER)
    AND c.identity_confidence='challenge_start' AND o.level IN (3,4)
    AND o.challenger_capacity>0 AND o.challenger_count BETWEEN 0 AND 4
    AND o.challenger_count<=o.challenger_capacity AND (o.finish_ms=0 OR o.finish_ms>o.received_at*1000)
)
SELECT p.country,p.city,COUNT(DISTINCT p.id) n,
  MAX(p.completed_at)-MIN(p.completed_at) span_ms,
  COUNT(DISTINCT CAST((p.completed_at+28800000)/86400000 AS INTEGER)) days,
  COUNT(DISTINCT e.challenge_key) unique_count,
  COUNT(DISTINCT CASE WHEN e.level=3 AND e.type IN (11,12,13,17,18) THEN e.challenge_key END) elemental,
  COUNT(DISTINCT CASE WHEN e.level=4 THEN e.challenge_key END) giant
FROM points p LEFT JOIN eligible e ON e.target_id=p.id AND e.agent_id=p.completed_agent_id
  AND e.at BETWEEN p.leased_at AND p.completed_at
WHERE p.city<>'' GROUP BY p.country,p.city`;
