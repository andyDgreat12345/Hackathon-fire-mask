"use client";

import { useEffect, useRef, useState } from "react";
import { BellRing, ClipboardList } from "lucide-react";
import { assistedEvidence, floorRange, summarizeFloorRanges } from "../../lib/shenzhen/evacuation.mjs";
import { drillCases, drillQuestion, scoringStops } from "../../lib/shenzhen/drill-cases.mjs";

type Case = {id:string;device_id:string;stream_id:string;event_id:string;occurred_at:string|null;received_at:string;position:{fix_valid:boolean}|null;acknowledged_at:string|null};
type Trial = {id:string;view:"raw"|"assisted";answer:string;correct:boolean;ms:number};

function download(data:unknown) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)], {type:"application/json"}));
  const link=document.createElement("a");
  link.href=url; link.download="firemask-evacuation-drill.json"; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}


export function SignedSOSDesk() {
  const [cases,setCases]=useState<Case[]>([]);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [receipt,setReceipt]=useState<{stream_id:string;server_received_at:string}|null>(null);
  const pending=useRef<{run:string;time:string}|null>(null);
  const [notice,setNotice]=useState("");
  const newestRead=useRef(0);
  const [ready,setReady]=useState(false);

  async function refresh(signal?:AbortSignal) {
    const read=++newestRead.current;
    try {
      const response=await fetch("/api/shenzhen/evacuation",{signal,cache:"no-store"});
      if (!response.ok) throw new Error("unavailable");
      const data=await response.json() as {cases:Case[]};
      if (signal?.aborted || read!==newestRead.current) return;
      setCases(data.cases); setReady(true); setError("");
    } catch { if(!signal?.aborted && read===newestRead.current)setError("Signed incident records are unavailable. Refresh to retry."); }
  }
  useEffect(()=>{
    const controller=new AbortController();
    void refresh(controller.signal);
    const timer=setInterval(()=>void refresh(controller.signal),5000);
    return ()=>{clearInterval(timer);controller.abort();};
  },[]);

  async function act(action:"test"|"ack", id?:string) {
    setBusy(true);setNotice("");
    if (action==="test") pending.current ??= {run:crypto.randomUUID(),time:new Date().toISOString()};
    try {
      const response=await fetch("/api/shenzhen/evacuation",{method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({action,id,...(action==="test"?pending.current:{})}),signal:AbortSignal.timeout(13000)});
      if (!response.ok) throw new Error("unconfirmed");
      const data=await response.json() as {receipt:{stream_id:string;server_received_at:string}};
      if(action==="test"){setReceipt(data.receipt);pending.current=null;}
      else setNotice("Operator acknowledgement recorded.");
      await refresh();
    } catch {
      setNotice(action==="test"?"Receipt unconfirmed. Send again to retry the same event.":"Acknowledgement unconfirmed. You can retry.");
    } finally { setBusy(false); }
  }
  const visible=receipt && cases.some(row=>row.stream_id===receipt.stream_id);
  return <section className="op-panel evac-section" aria-label="Signed SOS incidents">
    <div className="sz-section-title"><BellRing size={18}/><h2>Signed SOS incidents</h2></div>
    <p>The test sends a simulated mask SOS with no GPS fix. The receiver opens a case automatically.</p>
    <div className="op-actions"><button type="button" onClick={()=>void act("test")} disabled={busy||!ready}>Send signed test SOS</button>
      <button type="button" onClick={()=>void refresh()} disabled={busy}>Refresh signed incidents</button></div>
    {receipt && <p role="status">Cloud received at {new Date(receipt.server_received_at).toLocaleTimeString()} · {visible?"Visible in this desk":"Waiting for case readback"}</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="op-error" role="alert">{error}</p>}
    {ready && !cases.length && <p>No signed incidents yet.</p>}
    {cases.length>0 && <div className="op-table"><table><thead><tr><th>Case</th><th>Mask</th><th>Location at SOS</th><th>Cloud receipt</th><th>Operator</th></tr></thead><tbody>
      {cases.map(row=><tr key={row.id}><td>{row.id}</td><td>{row.device_id}</td><td>{row.position?.fix_valid?"Fix recorded":"Current fix unknown"}</td>
        <td>{new Date(row.received_at).toLocaleTimeString()}</td><td>{row.acknowledged_at?`Acknowledged ${new Date(row.acknowledged_at).toLocaleTimeString()}`:
          <button type="button" disabled={busy} onClick={()=>void act("ack",row.id)}>Acknowledge SOS {row.id}</button>}</td></tr>)}
    </tbody></table></div>}
  </section>;
}

export function BlindedDrill() {
  const [trials,setTrials]=useState<Trial[]>([]);
  const [order,setOrder]=useState<"raw"|"assisted">("raw");
  const [started,setStarted]=useState<number|null>(null);
  const item=drillCases[trials.length];
  const view=trials.length%2===0?order:order==="raw"?"assisted":"raw";
  const done=!item;
  const stats=summarizeFloorRanges(scoringStops.map(row=>({...row,floors:floorRange(row.height,row.spread)})));
  function submit(answer:string) {
    if (!item || started===null) return;
    setTrials([...trials,{id:item.id,view,answer,correct:answer===item.expected,ms:Math.round(performance.now()-started)}]);
    setStarted(null);
  }
  return <section className="op-panel evac-section">
    <div className="sz-section-title"><ClipboardList size={18}/><h2>Timed triage drill</h2></div>
    <p>Alternate the starting view across volunteers. A facilitator’s scripted facts determine the answer key.</p>
    {!done && <><div className="op-actions">
      <label>Starting view <select value={order} disabled={started!==null||trials.length>0} onChange={e=>setOrder(e.target.value as "raw"|"assisted")}><option value="raw">Source records</option><option value="assisted">Fused assessment</option></select></label>
      {started===null && <button type="button" onClick={()=>setStarted(performance.now())}>Start case {trials.length+1} of {drillCases.length}</button>}
    </div>
    {started!==null && <div className="op-incident-box"><strong>{item.title} · {view==="raw"?"Source records":"Fused assessment"}</strong><p>{view==="raw"?item.raw:assistedEvidence(item.id)}</p><p>{drillQuestion}</p>
      <div className="op-actions">{item.choices.map(answer=><button key={answer} onClick={()=>submit(answer)}>{answer}</button>)}</div></div>}</>}
    {done && <><div className="op-table"><table><thead><tr><th>View</th><th>Correct</th><th>Median time on correct answers</th></tr></thead><tbody>{(["raw","assisted"] as const).map(mode=>{
      const items=trials.filter(t=>t.view===mode);
      const times=items.filter(t=>t.correct).map(t=>t.ms).sort((a,b)=>a-b);
      const middle=times.length?((times[Math.floor((times.length-1)/2)]+times[Math.floor(times.length/2)])/2000).toFixed(2)+" s":"—";
      return <tr key={mode}><td>{mode==="raw"?"Source records":"Fused assessment"}</td><td>{times.length}/{items.length}</td><td>{middle}</td></tr>;
    })}</tbody></table></div>
    <p>Volunteer results apply to this simulated drill. Alternate view order and pool results across volunteers to compare the same cases.</p>
    <div className="op-actions"><button onClick={()=>download({source:"synthetic_evacuation",answerKey:"tower-b-v1",startingView:order,trials,floorRanges:stats})}>Export drill results</button>
      <button onClick={()=>{setTrials([]);setStarted(null);}}>Restart drill</button></div></>}
    <details><summary>Floor range benchmark · six synthetic stops</summary>
      <p>{stats.covered}/{stats.total} stops covered overall · {stats.covered}/{stats.emitted} of emitted ranges covered the true floor · {stats.unknown} unknown · {stats.missed} emitted ranges missed · {stats.meanWidth?.toFixed(2)??"—"} floors per emitted range</p>
    </details>
  </section>;
}
