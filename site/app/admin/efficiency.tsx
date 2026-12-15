"use client";
import {useState} from 'react';

type Report={
  job:{id:number;cycle:number;mode:string|null};
  coverage:{total:number;done:number;cities:number;covered:number};
  hours:number;
  agents:{name:string;rate:number|null;weight:number}[];
  cities:{country:string;city:string;n:number;unique_count:number;elemental:number;giant:number;qualified:boolean}[];
};
const modes:Record<string,string>={shadow:'基準分配',canary:'Libra 路線試行',weighted:'依速度加權'};
export default function Efficiency(){
  const [data,setData]=useState<Report>();
  const [state,setState]=useState('');
  const [filter,setFilter]=useState('');
  async function refresh(){
    setData(undefined);
    setState('讀取中');
    try{
      const response=await fetch('/api/admin/efficiency',{cache:'no-store'});
      if(!response.ok){setState(response.status===409?'目前沒有工作':'暫時無法讀取統計');return;}
      setData(await response.json());
      setState('');
    }catch{setState('暫時無法讀取統計');}
  }
  const c=data?.coverage;
  return <details style={{marginBlock:'1rem'}}>
    <summary>掃描效率與城市覆蓋率</summary>
    <button type="button" disabled={state==='讀取中'} onClick={refresh}>更新統計</button>
    <span role="status">{state}</span>
    {data && c && <div style={{overflowX:'auto',maxHeight:'32rem'}}>
      <p>工作 #{data.job.id} · 第 {data.job.cycle+1} 輪 · {modes[data.job.mode??'']??'原有設定'}</p>
      <p>已掃城市 {c.covered} / {c.cities}（{c.cities?Math.round(100*c.covered/c.cities)+'%':'—'}） · 已完成 {c.done??0} / {c.total} 點</p>
      <table><caption>近 24 小時 · 依完成點耗時估算，權重供下次派工參考</caption>
        <thead><tr><th>成員</th><th>點／掃描小時</th><th>建議權重</th></tr></thead>
        <tbody>{data.agents.map(a=><tr key={a.name}><td>{a.name}</td><td>{a.rate??'—'}</td><td>{a.weight.toFixed(2)}</td></tr>)}</tbody>
      </table>
      <p>近 {data.hours} 小時 · 依城市去重，可加入的大元素菇與巨菇優先。跨城可能重疊。</p>
      <input aria-label="篩選國家或城市" placeholder="篩選國家或城市" value={filter} onChange={e=>setFilter(e.target.value)}/>
      <table><thead><tr>{['城市','完成點','不同挑戰','大元素','巨菇','樣本'].map(k=><th key={k}>{k}</th>)}</tr></thead>
        <tbody>{data.cities.filter(r=>(r.country+r.city).toLowerCase().includes(filter.toLowerCase())).map(r=>
          <tr key={r.country+'/'+r.city}><td>{r.country} · {r.city}</td><td>{r.n}</td><td>{r.unique_count}</td>
            <td>{r.elemental}</td><td>{r.giant}</td><td>{r.qualified?'足夠':'累積中'}</td></tr>)}</tbody>
      </table>
    </div>}
  </details>;
}
