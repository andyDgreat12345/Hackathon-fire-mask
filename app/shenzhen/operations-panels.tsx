"use client";

import { useEffect, useRef, useState } from "react";
import { Building2, ClipboardList, Download, History, Satellite, Shield, Users } from "lucide-react";
import type { Frame } from "./shenzhen-demo";
import { scenarios } from "../../lib/shenzhen/replay-data.mjs";

type Incident = {
  id:string; scenario:string; status:string; openedAt:string;
  next:{id:string;label:string}|null;
  audit:{action:string;label:string;occurredAt:string}[];
  evidence:{handoff:string;guidance:string;likelyFloor:string|null};
};

export function IncidentArchive({ result, runKey }: { result:Frame|null; runKey:number }) {
  const [records,setRecords]=useState<Incident[]>([]);
  const [selected,setSelected]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const openId=useRef<{key:string;id:string}|null>(null);
  const active=records.find(record=>record.id===selected);
  const canOpen=!!result?.incident;

  function show(record:Incident){
    setRecords(prior=>[record,...prior.filter(x=>x.id!==record.id)].slice(0,20));
    setSelected(record.id);
  }

  async function refresh(signal?:AbortSignal) {
    setError("");
    try{
      const reply=await fetch("/api/shenzhen/incidents",{cache:"no-store",signal});
      if(!reply.ok)throw new Error("Unavailable");
      const data=await reply.json() as {incidents:Incident[]};
      if(!signal?.aborted)setRecords(data.incidents);
    }catch{if(!signal?.aborted)setError("Cloud incident archive unavailable. Try refreshing.");}
  }

  useEffect(()=>{
    const controller=new AbortController();
    void refresh(controller.signal);
    return ()=>controller.abort();
  },[]);

  async function save(action:string){
    if(busy)return;
    const key=runKey+":"+result?.scenario;
    if(action==="open"&&!result?.incident)return;
    if(action==="open" && openId.current?.key!==key)openId.current={key,id:crypto.randomUUID()};
    const id=action==="open"?openId.current?.id:active?.id;
    if(!id)return;
    setBusy(true);setError("");
    try{
      const reply=await fetch("/api/shenzhen/incidents",{method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({id,action,...(action==="open"?{scenario:result?.scenario}:{})}),signal:AbortSignal.timeout(12000)});
      if(!reply.ok)throw new Error("Save failed");
      const data=await reply.json() as {incident:Incident};
      show(data.incident);
    }catch{setError("The save could not be confirmed. Retry to recover the same record.");}
    finally{setBusy(false);}
  }

  function exportIncident(){
    if(!active)return;
    const href=URL.createObjectURL(new Blob([JSON.stringify(active,null,2)],{type:"application/json"}));
    const a=document.createElement("a");a.href=href;a.download="firemask-drill-"+active.id+".json";a.click();
    setTimeout(()=>URL.revokeObjectURL(href),1000);
  }

  return <section className="op-panel" aria-label="Incident archive">
    <div className="sz-section-title"><ClipboardList size={19}/><h2>Incident desk</h2></div>
    <p>Save an SOS exercise in the cloud, then record who was accounted for and when the drill closed.</p>
    <div className="op-actions">
      <button disabled={!canOpen||busy} onClick={()=>void save("open")}>Save replay SOS</button>
      <button disabled={busy} onClick={()=>void refresh()}><History size={14}/> Refresh archive</button>
    </div>
    {error&&<p className="op-error" role="alert">{error}</p>}
    {!canOpen&&<p>Advance the scenario to its SOS to save an exercise.</p>}
    <label className="op-field">Saved exercises
      <select value={selected??""} onChange={e=>setSelected(e.target.value||null)}><option value="">Select an exercise</option>
        {records.map(row=><option key={row.id} value={row.id}>{scenarios.find(s=>s.id===row.scenario)?.name} · {row.status} · {row.openedAt.slice(0,19).replace("T"," ")} UTC</option>)}
      </select>
    </label>
    {active&&<div className="op-incident-box">
      <div className="op-status"><strong>{active.status}</strong><span>EXERCISE</span></div>
      <pre>{active.evidence.handoff}</pre>
      <ol className="sz-timeline">{active.audit.map(row=><li key={row.action}><time>{row.occurredAt.slice(11,19)} UTC</time><span>{row.label}</span></li>)}</ol>
      <div className="op-actions">{active.next&&<button disabled={busy} onClick={()=>void save(active.next!.id)}>{active.next.label}</button>}
        <button onClick={exportIncident}><Download size={14}/> Export exercise</button></div>
    </div>}
  </section>;
}

type FleetData = {
  total:number;rollup:Record<string,number>;matching:number;
  districts:{name:string;total:number;needsAttention:number;sos:number}[];
  rows:{id:string;group:string;state:string;ageSeconds:number;battery:number}[];
  panel:{source:string;eventId:string;kind:string;building:string;at:number}|null;
};

export function FleetDesk({ result, jump }: { result:Frame|null; jump:()=>void }) {
  const [data,setData]=useState<FleetData|null>(null);
  const [state,setState]=useState("");
  const [group,setGroup]=useState("");
  const [search,setSearch]=useState("");
  const [page,setPage]=useState(1);
  const [error,setError]=useState(false);
  const target=result?.scenario??"dropout", step=result?.step??0;
  useEffect(()=>{
    const abort=new AbortController();
    const query=new URLSearchParams({scenario:target,step:String(step),group,state,search,page:String(page)});
    fetch("/api/shenzhen/fleet?"+query,{signal:abort.signal,cache:"no-store"}).then(async res=>{
      if(!res.ok)throw new Error("Fleet unavailable");
      const body=await res.json() as FleetData;
      if(!abort.signal.aborted){setData(body);setError(false);}
    }).catch(()=>{if(!abort.signal.aborted)setError(true);});
    return ()=>abort.abort();
  },[target,step,group,state,page,search]);

  return <section className="op-panel" aria-label="Fleet desk">
    <div className="sz-section-title"><Users size={19}/><h2>Fleet desk</h2></div>
    <p>10,000 simulated masks across 10 Futian groups. Review missing reports, service needs, and the exercise SOS.</p>
    <div className="op-kpis">{data&&Object.entries(data.rollup).map(([key,value])=>
      <button key={key} aria-pressed={state===key} onClick={()=>{setState(state===key?"":key);setPage(1);}}><span>{key}</span><strong>{value.toLocaleString("en-US")}</strong></button>)}</div>
    <div className="op-actions">
      <label className="op-field">Group <select value={group} onChange={e=>{setGroup(e.target.value);setPage(1);}}>
        <option value="">All groups</option>{data?.districts.map(d=><option key={d.name} value={d.name}>{d.name}</option>)}</select></label>
      <label className="op-field">Find mask <input value={search} maxLength={30} onChange={e=>{setSearch(e.target.value.replace(/[^a-zA-Z0-9 -]/g,""));setPage(1);}} placeholder="Device ID"/></label>
    </div>
    {error&&<p className="op-error" role="alert">Fleet request unavailable.</p>}
    {data&&<><div className="op-table"><table><thead><tr><th>Mask</th><th>Group</th><th>Status</th><th>Battery</th><th>Report age</th></tr></thead>
      <tbody>{data.rows.map(row=><tr key={row.id}><td>{row.state==="SOS"?<button onClick={jump}>{row.id}</button>:row.id}</td><td>{row.group}</td><td>{row.state}</td><td>{row.battery}%</td><td>{row.ageSeconds} s</td></tr>)}</tbody></table></div>
      <div className="op-actions"><button disabled={page===1} onClick={()=>setPage(page-1)}>Previous</button>
        <span>{data.matching.toLocaleString("en-US")} matches · Page {data.matching?page:0} of {Math.ceil(data.matching/20)}</span>
        <button disabled={page*20>=data.matching} onClick={()=>setPage(page+1)}>Next</button></div></>}
    <div className="op-feed"><Building2 size={18}/><div><strong>Building fire panel · simulated</strong>
      <p>{data?.panel ? `${data.panel.kind} · ${data.panel.building} · replay ${data.panel.at}s · ${data.panel.eventId}` : "No panel alarm at this point in the replay."}</p>
      <small>The panel identifies an alarm zone. Wearer location comes from the mask’s evidence.</small></div></div>
  </section>;
}

type Context = { source:string; kind:string; fetchedAt:string; events:{id:string;title:string;observedAt:string}[] };
export function SourceDesk(){
  const [context,setContext]=useState<Context|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  async function load(){
    setBusy(true);setError(false);
    try {
      const resp=await fetch("/api/shenzhen/wildfire",{signal:AbortSignal.timeout(10000)});
      if(!resp.ok)throw new Error("Unavailable");
      setContext(await resp.json() as Context);
    } catch {setError(true);}
    finally{setBusy(false);}
  }
  return <section className="op-panel" aria-label="Data sources">
    <div className="sz-section-title"><Shield size={19}/><h2>Data sources</h2></div>
    <div className="op-feed"><Building2 size={18}/><div><strong>Property fire control room</strong><p>Exercise adapter. Request a read-only panel export for a pilot building, with event IDs, alarm zones, timestamps and reset events.</p><a href="https://amr.sz.gov.cn/attachment/1/1566/1566486/9772236.pdf">Shenzhen fire facilities IoT standard</a></div></div>
    <div className="op-feed"><ClipboardList size={18}/><div><strong>Shenzhen 119</strong><p>Partner integration pending. Request a training feed with incident IDs and status changes from the authorized system owner.</p><a href="https://www.sz.gov.cn/cn/xxgk/xwfyr/wqhg/2023050601/zB/content/mpost_10576917.html">Shenzhen dispatch system briefing</a></div></div>
    <div className="op-feed"><Satellite size={18}/><div><strong>Regional wildfire context · NASA EONET</strong><p>Public curated events for a Guangdong coastal window over the last 30 days.</p>
      <button disabled={busy} onClick={()=>void load()}>{busy?"Checking feed…":"Check public feed"}</button>
      {error&&<p role="alert">The feed is unavailable. Try again later.</p>}
      {context&&<><p>{context.kind==="live_query"?"Live query":"Saved source snapshot"} · {context.fetchedAt.slice(0,16).replace("T"," ")} UTC · {context.events.length} events returned</p>
        {context.kind==="saved_snapshot"&&<p>The live query timed out or returned an error.</p>}
        {context.events.length>0&&<ul>{context.events.map(e=><li key={e.id}>{e.title} · {e.observedAt.slice(0,10)}</li>)}</ul>}</>}
      <a href="https://eonet.gsfc.nasa.gov/docs/v3">NASA event feed documentation</a></div></div>
  </section>;
}
