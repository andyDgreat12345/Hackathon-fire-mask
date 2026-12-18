"use client";

import { useEffect, useState } from "react";
import { ArrowDownToLine, ArrowRight, Building2, ClipboardList, FileCheck2, Radio } from "lucide-react";

const cases=[
  {id:"matched",label:"Same tower"},
  {id:"ambiguous",label:"Two possible towers"},
  {id:"different",label:"Different towers"},
];
const tower=(id:string|null)=>id==="tower-a"?"Demo Tower A":id==="tower-b"?"Demo Tower B":"Unconfirmed";
const time=(value:string)=>value.slice(11,19)+" UTC";
type Exchange = {
  bundle:{
    drill:{id:string;label:string;scenario:string;description:string};
    panel:{id:string;at:string;buildingId:string;panel:string;loop:string;point:string;zone:string;floorLabel:string;state:string};
    dispatch:{id:string;at:string;reportedLocation:string;status:string;report:string;buildingId:string|null};
    mask:{id:string;at:string;device:string;buildingCandidates:string[];likelyFloor:string|null;possibleFloors:string[];fixState:string;lastKnown:{buildingId:string;floors:string[];at:string}|null};
  };
  correlation:{state:"proposed"|"review"|"separate";reason:string};
  packet:Record<string,unknown>|null;
  receipt:{incidentReference:string;status:string;trackingId:string}|null;
};
const initialCase="matched";

export function ExchangeDesk({openMap}:{openMap:(scenario:string)=>void}){
  const [caseId,setCase]=useState(initialCase);
  const [stage,setStage]=useState<"evidence"|"handoff"|"receipt">("evidence");
  const [data,setData]=useState<Exchange|null>(null);
  const [failed,setFailed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const request=new AbortController();
    setBusy(true);setFailed(false);
    fetch("/api/shenzhen/exchange?"+new URLSearchParams({case:caseId,stage}),{cache:"no-store",signal:request.signal})
      .then(async res=>{if(!res.ok)throw new Error("Unavailable");return await res.json() as Exchange;})
      .then(result=>{if(!request.signal.aborted)setData(result);})
      .catch(()=>{if(!request.signal.aborted)setFailed(true);})
      .finally(()=>{if(!request.signal.aborted)setBusy(false);});
    return ()=>request.abort();
  },[caseId,stage,retry]);

  const current=data?.bundle.drill.id===caseId?data:null;
  function choose(id:string){setCase(id);setStage("evidence");setData(null);setFailed(false);setRetry(n=>n+1);}
  function exportExample(){
    if(!current?.packet)return;
    const href=URL.createObjectURL(new Blob([JSON.stringify(current,null,2)+"\n"],{type:"application/json"}));
    const anchor=document.createElement("a");anchor.href=href;anchor.download="firemask-exercise-exchange.json";anchor.click();
    setTimeout(()=>URL.revokeObjectURL(href),1000);
  }
  return <section className="op-panel ex-desk" aria-label="Partner exchange exercise">
    <div className="sz-section-title"><FileCheck2 size={20}/><h2>Partner exchange exercise</h2></div>
    <p>Simulated operator view based on Shenzhen’s public documents. All records, IDs and receipts in this exercise are fictional.</p>
    <div className="op-actions">{cases.map(c=><button key={c.id} aria-pressed={caseId===c.id} onClick={()=>choose(c.id)}>{c.label}</button>)}</div>
    {failed&&<div role="alert" className="op-error">Exercise request failed. <button onClick={()=>setRetry(n=>n+1)}>Retry</button></div>}
    <div aria-busy={busy}>
    {!current&&!failed&&<p>Loading exercise records…</p>}
    {current&&<>
      <p>{current.bundle.drill.description}</p>
      <div className="ex-lanes">
        <article><Building2 size={19}/><h3>Building control</h3><small>Documented data types · simulated record</small>
          <dl><dt>Alarm</dt><dd>{current.bundle.panel.id} · {time(current.bundle.panel.at)}</dd>
          <dt>Building</dt><dd>{tower(current.bundle.panel.buildingId)}</dd>
          <dt>Panel / loop / point</dt><dd>{current.bundle.panel.panel} / {current.bundle.panel.loop} / {current.bundle.panel.point}</dd>
          <dt>Detector zone</dt><dd>{current.bundle.panel.zone} · Floor {current.bundle.panel.floorLabel}</dd></dl>
        </article>
        <article><ClipboardList size={19}/><h3>119 exercise record</h3><small>Proposed fields · simulated record</small>
          <dl><dt>Call reference</dt><dd>{current.bundle.dispatch.id} · {time(current.bundle.dispatch.at)}</dd>
          <dt>Caller location</dt><dd>{current.bundle.dispatch.reportedLocation}</dd>
          <dt>Report</dt><dd>{current.bundle.dispatch.report}</dd>
          <dt>Intake status</dt><dd>Received in exercise</dd></dl>
        </article>
        <article><Radio size={19}/><h3>Firemask SOS</h3><small>Floor Lab model · simulated mask</small>
          <dl><dt>Device</dt><dd>{current.bundle.mask.device} · {time(current.bundle.mask.at)}</dd>
          <dt>Current building evidence</dt><dd>{current.bundle.mask.buildingCandidates.map(tower).join(" / ")||"Unknown"}</dd>
          <dt>Current likely floor</dt><dd>{current.bundle.mask.likelyFloor??"Unknown"}</dd>
          {current.bundle.mask.lastKnown&&current.bundle.mask.fixState==="lost"&&<><dt>Last fix</dt><dd>{tower(current.bundle.mask.lastKnown.buildingId)} · Floors {current.bundle.mask.lastKnown.floors.join("–")} · {time(current.bundle.mask.lastKnown.at)}</dd></>}</dl>
        </article>
      </div>
      <div className={"ex-decision ex-"+current.correlation.state}>
        <strong>{current.correlation.state==="proposed"?"Proposed link":current.correlation.state==="review"?"Operator review required":"Keep as separate records"}</strong>
        <p>{current.correlation.reason}. The detector floor describes equipment location. The wearer’s floor comes from Firemask evidence.</p>
        <div className="op-actions">
          {current.correlation.state==="proposed"&&!current.packet&&<button disabled={busy} onClick={()=>setStage("handoff")}>Approve exercise link</button>}
          {current.packet&&!current.receipt&&<button disabled={busy} onClick={()=>setStage("receipt")}>Run simulated receipt</button>}
          <button onClick={()=>openMap(current.bundle.drill.scenario)}>Inspect SOS on 3D map <ArrowRight size={14}/></button>
        </div>
      </div>
      {current.packet&&<div className="op-incident-box"><strong>Proposed handoff package</strong><pre>{JSON.stringify(current.packet,null,2)}</pre>
        {current.receipt&&<p role="status">Simulated receipt {current.receipt.trackingId} · Received in exercise</p>}
        <button onClick={exportExample}><ArrowDownToLine size={15}/> Export exercise JSON</button></div>}
    </>}
    </div>
    <details className="ex-sources"><summary>Which capabilities are documented?</summary>
      <p>Shenzhen’s building fire IoT standard defines equipment data and platform behavior. Shenzhen’s government briefing describes alarm location assistance, dispatch analysis and visual command. The exercise layout and exchange fields are a Firemask proposal.</p>
      <ul><li><a href="https://amr.sz.gov.cn/attachment/1/1566/1566486/9772236.pdf">Shenzhen building fire IoT standard</a></li>
        <li><a href="https://www.sz.gov.cn/cn/xxgk/xwfyr/wqhg/2023050601/zB/content/mpost_10576917.html">Shenzhen 119 system briefing</a></li>
        <li><a href="https://std.samr.gov.cn/search/stdPage?q=GB%2FT26875">National remote fire-monitoring exchange standards</a></li></ul>
    </details>
  </section>;
}
