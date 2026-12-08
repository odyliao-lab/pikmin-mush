"use client";

import {useEffect, useRef, useState} from 'react';

type Job = {id:number; status:string; finished_at:number; updated_at:number};
type Preview = {active:boolean; jobs:Job[]; nextCursor:number|null};
const url = '/api/admin/retention/jobs';
const pause = (ms:number) => new Promise(resolve => setTimeout(resolve,ms));
const date = new Intl.DateTimeFormat('zh-TW',{
  timeZone:'Asia/Taipei', dateStyle:'medium', timeStyle:'short',
});
const statuses:Record<string,string> = {completed:'已完成', cancelled:'已取消', failed:'失敗'};

export default function JobCleanup({onRemoved}:{onRemoved:()=>void}) {
  const [preview,setPreview] = useState<Preview|null>(null);
  const [selected,setSelected] = useState<number[]>([]);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const stop = useRef(false);
  useEffect(()=>()=>{stop.current=true},[]);

  async function load(after=0) {
    setBusy(true);
    try {
      const response = await fetch(`${url}?after=${after}`,{cache:'no-store'});
      if (!response.ok) throw Error();
      const data:Preview = await response.json();
      setPreview(data);
      setSelected([]);
      setMessage(!data.active?'歷史清理政策尚未啟用。':
        data.jobs.length?'請選取要封存並移除的工作。':'沒有可移除的舊掃描工作。');
    } catch {
      setPreview(null);
      setSelected([]);
      setMessage('無法預覽可移除的工作，請確認管理員登入後重試。');
    } finally {
      setBusy(false);
    }
  }

  async function removeSelected() {
    const jobs = preview?.jobs.filter(job=>selected.includes(job.id)) ?? [];
    if (!jobs.length || !window.confirm(`要封存並移除選取的 ${jobs.length} 筆舊掃描工作嗎？備份保留 7 天。`)) return;
    stop.current=false;
    setBusy(true);
    let removed=0;
    try {
      for (const job of jobs) {
        if (stop.current) break;
        setMessage(`正在處理工作 #${job.id}。已移除 ${removed} 筆。`);
        for (let attempt=0;;attempt++) {
          const response = await fetch(url,{
            method:'POST',headers:{'content-type':'application/json'},
            body:JSON.stringify({id:job.id,updatedAt:job.updated_at}),
          });
          const data = await response.json();
          if (response.ok && data.result==='removed') break;
          if (data.result==='busy' && attempt<2 && !stop.current) {
            await pause(2000);
            if (!stop.current) continue;
          }
          const reason = data.result==='busy'?'另一輪清理正在執行':
            data.result==='archive_exists'?'已存在備份':
            data.result==='changed_or_unsupported'?'已不符合清理條件或超出封存範圍':'無法確認備份或移除結果';
          throw Error(`工作 #${job.id}${reason}。`);
        }
        removed++;
        setSelected(ids=>ids.filter(id=>id!==job.id));
        setPreview(previous=>previous && {...previous,jobs:previous.jobs.filter(row=>row.id!==job.id)});
        await pause(250);
      }
      setMessage(`本次已移除 ${removed} 筆。${stop.current?'已停止後續處理。':''}`);
    } catch (error) {
      setPreview(null);
      setSelected([]);
      setMessage(`已確認移除 ${removed} 筆。${error instanceof Error?error.message:''}請重新預覽後再繼續。`);
    } finally {
      if (removed) onRemoved();
      setBusy(false);
    }
  }

  return <section style={{border:'1px solid #9ab79d',borderRadius:12,padding:20,margin:'24px 0'}}>
    <h2>封存並移除舊掃描工作</h2>
    <p>只列出已結束、超過保留期限且沒有相依資料的工作。大型工作可分段封存，完整備份驗證後才會移除，備份保留 7 天。</p>
    <p role="status" aria-live="polite">{message}</p>
    <button disabled={busy} onClick={()=>load()}>預覽可移除的工作</button>
    {preview?.jobs.length ? <>
      <div style={{overflowX:'auto'}}>
        <table style={{width:'100%',textAlign:'left',margin:'12px 0'}}>
          <thead><tr><th scope="col">
            <label><input type="checkbox" disabled={busy} checked={selected.length===preview.jobs.length}
              onChange={e=>setSelected(e.target.checked?preview.jobs.map(job=>job.id):[])}/> 全選本頁</label>
          </th><th scope="col">工作</th><th scope="col">狀態</th><th scope="col">結束時間（台灣）</th></tr></thead>
          <tbody>{preview.jobs.map(job=><tr key={job.id}>
            <td><input type="checkbox" aria-label={`選取工作 #${job.id}`} disabled={busy}
              checked={selected.includes(job.id)}
              onChange={e=>setSelected(ids=>e.target.checked?[...ids,job.id]:ids.filter(id=>id!==job.id))}/></td>
            <th scope="row">#{job.id}</th><td>{statuses[job.status]??job.status}</td>
            <td>{date.format(job.finished_at)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <button disabled={busy||!selected.length} onClick={removeSelected}>封存並移除選取的 {selected.length} 筆</button>{' '}
    </>:null}
    {busy && selected.length>0 && <button onClick={()=>{stop.current=true}}>停止後續移除</button>}
    {preview?.nextCursor!=null && <button disabled={busy} onClick={()=>load(preview.nextCursor!)}>下一頁</button>}
  </section>;
}
