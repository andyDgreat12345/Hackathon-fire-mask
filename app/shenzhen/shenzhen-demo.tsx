"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, BellRing, ChevronRight, CircleHelp, FlaskConical, Gauge, MapPin, Pause, Play, Radio, RotateCcw, Timer, TriangleAlert } from "lucide-react";
import { buildings, scenarios, benchmark } from "../../lib/shenzhen/replay-data.mjs";
import ingestBenchmark from "../../lib/shenzhen/ingest-benchmark.json";
import { responseBrief } from "../../lib/shenzhen/response.mjs";
import { ExchangeDesk } from "./exchange-desk";
import { SignedSOSDesk } from "./evacuation-desk";
import { EvacuationMap } from "./evacuation-map";
import { CloudPipeline } from './cloud-pipeline';
import {IncidentLab} from './incident-lab';
import { TwinMap } from "./twin-map";
import { FleetDesk, IncidentArchive, SourceDesk } from "./operations-panels";
import "./shenzhen.css";
import "./operations.css";

type Estimate = { state: string; floors: string[]; height: number | null; width: number | null; reason: string | null };
type Fix = { at: number; lon: number; lat: number; horizontal: number; height: number; vertical: number };
type Summary = { emitted: number; covered: number; unknown: number; bands: number };
export type Frame = {
  scenario: string; step: number; method: string;
  frame: { sequence: number; fix: Fix | null; tvoc: number; battery: number };
  location: { signal: string; candidates: string[]; estimate: Estimate };
  lastFix: { fix: Fix; candidates: string[]; estimate: Estimate } | null;
  timeline: { at: number; label: string }[];
  panel: {at:number;zone:string;buildingId:string|null}|null;
  track: (Fix|null)[];
  incident: { id: string; openedAt: number; source: string } | null;
  compare: { median: Summary; ai: Summary }; comparisonStops: number;
};

const fmt = (t: number) => "00:" + String(t).padStart(2, "0");
const name = (id: string) => buildings.find(b => b.id === id)?.name ?? id;
const label = (ids: string[]) => ids.length ? ids.map(name).join(" / ") : "Unknown";
const floorLabel = (floors: string[]) => floors.length ? floors.length === 1 ? "Floor " + floors[0] : "Floors " + floors[0] + "–" + floors.at(-1) : "Unknown";
const formatMs = (value: number) => Math.round(value) + " ms";
const percentile = (values: number[], p: number) => [...values].sort((a,b) => a-b)[Math.ceil(values.length*p)-1];
const round = (v: number) => Number(v.toFixed(2));

export function ShenzhenDemo() {
  const [scenarioId,setScenario]=useState("dropout");
  const [step,setStep]=useState(0);
  const [method,setMethod]=useState<"median"|"ai">("ai");
  const [playing,setPlaying]=useState(false);
  const [result,setResult]=useState<Frame|null>(null);
  const [samples,setSamples]=useState<number[]>([]);
  const [error,setError]=useState(false);
  const [runKey,setRunKey]=useState(0);
  const [desk,setDesk]=useState<"lab"|"cloud"|"map"|"evacuation"|"fleet"|"incidents"|"sources"|"exchange">("lab");
  const requestNumber=useRef(0);
  const scenario=scenarios.find(s=>s.id===scenarioId)!;

  useEffect(()=>{
    if(!['map','fleet','incidents'].includes(desk))return;
    const controller=new AbortController();
    const serial=++requestNumber.current;
    const start=performance.now();
    fetch("/api/shenzhen?"+new URLSearchParams({scenario:scenarioId,step:String(step),method}),{cache:"no-store",signal:controller.signal})
      .then(async response=>{
        if(!response.ok) throw new Error("Replay request failed");
        const data=await response.json() as Frame;
        if(controller.signal.aborted||serial!==requestNumber.current)return;
        setResult(data); setError(false);
        const elapsed=performance.now()-start;
        setSamples(prev=>[...prev.slice(-59),elapsed]);
      }).catch(()=>{if(!controller.signal.aborted){setError(true);setPlaying(false);}});
    return ()=>controller.abort();
  },[scenarioId,step,method,desk]);

  useEffect(()=>{
    if(!playing || result?.step!==step || result?.scenario!==scenarioId) return;
    if(step>=scenario.seconds){setPlaying(false);return;}
    const timeout=setTimeout(()=>setStep(step+1),850);
    return ()=>clearTimeout(timeout);
  },[playing,result,step,scenarioId,scenario.seconds]);

  function reset(id: string) {
    setPlaying(false); setScenario(id); setStep(0); setRunKey(key=>key+1);
  }
  const current=result?.scenario===scenarioId&&result.step===step&&result.method===method?result:null;
  const loading=!current || current.step!==step || current.method!==method;
  const currentIncident=current?.incident;
  const brief=current?responseBrief(current):null;
  const gps=current?.location.signal;
  const floor=current?.location.estimate;
  const lost=gps==="lost";
  const stopped=playing?"Pause":"Play";

  return <div className="sz-shell">
    <header className="sz-top"><a href="/"><ArrowLeft size={16} /> Firemask Cloud</a><span><FlaskConical size={15} /> Simulation</span></header>
    <main className="sz-main">
      <div className="sz-title"><div><p>FIREMASK CLOUD / SHENZHEN</p><h1>Shenzhen rescue operations</h1><div className="sz-subtitle">Evacuation accountability and incident evidence</div></div></div>
      <nav className="op-tabs" aria-label="Operations workspace">
        {([["lab","Incident Lab"],["cloud","Cloud stream"],["evacuation","Incident map"],["map","GPS replay lab"],["fleet","Fleet"],["incidents","Incident desk"],["exchange","Partner exchange"],["sources","Data sources"]] as const).map(([id,title])=>
          <button key={id} aria-pressed={desk===id} onClick={()=>{setPlaying(false);setDesk(id);}}>{title}</button>)}
      </nav>
      {desk==='cloud'&&<CloudPipeline/>}
      {desk==='lab'&&<IncidentLab/>}
      {desk==="map"&&<><div className="sz-scenarios" aria-label="Simulation scenarios">{scenarios.map(s=><button key={s.id} type="button" aria-pressed={s.id===scenarioId} onClick={()=>reset(s.id)}><strong>{s.name}</strong><span>{s.detail}</span><ChevronRight size={16} /></button>)}</div>
      <div className="sz-replay-toolbar">
        <button className="sz-primary" aria-label={stopped} onClick={()=>{if(step>=scenario.seconds){setStep(0);setRunKey(key=>key+1);}setPlaying(!playing);}}>{playing?<Pause size={16}/>:<Play size={16}/>} {stopped}</button>
        <button aria-label="Reset replay" onClick={()=>reset(scenarioId)}><RotateCcw size={16} /></button>
        <label className="sz-scrub"><span>{fmt(step)}</span><input type="range" aria-label="Replay time" value={step} min={0} max={scenario.seconds} onChange={e=>{setPlaying(false);setStep(Number(e.target.value));}}/><span>{fmt(scenario.seconds)}</span></label>
        <button onClick={()=>{setPlaying(false);setStep(scenario.sos);}}>Jump to SOS</button>
        <label className="sz-method">Floor method <select value={method} onChange={e=>setMethod(e.target.value as typeof method)}>
          <option value="median">Floor Lab median</option><option value="ai">Floor Lab AI</option>
        </select></label>
      </div>
      {error && <p className="sz-error" role="alert"><TriangleAlert size={18} /> Replay request failed. Play or select a different replay time to retry.</p>}
      </>}
      {desk==="evacuation"&&<EvacuationMap/>}
      {desk==="incidents"&&<SignedSOSDesk/>}
      {desk==="fleet"&&<FleetDesk result={current} jump={()=>{setDesk("map");setStep(scenario.sos);}}/>}
      <div hidden={desk!=="exchange"}>{desk==="exchange"&&<ExchangeDesk openMap={id=>{
        const target=scenarios.find(s=>s.id===id);
        if(!target)return;
        reset(id);setStep(target.sos);setDesk("map");
      }}/>}</div>
      {desk==="sources"&&<SourceDesk/>}
      <div hidden={desk!=="incidents"}><IncidentArchive result={current} runKey={runKey}/></div>
      {desk==="map"&&<>
      <div className="sz-workspace" aria-busy={loading&&!error}>
        <TwinMap result={current} likely={brief?.likelyFloor??null} />
        <div className="sz-detail">
          <section className="sz-card">
            <div className="sz-section-title"><MapPin size={19} /><h2>Device location</h2></div>
            <div className={"sz-signal"+(lost?" warn":"")}><Radio size={15} />{gps==="fix"?"GPS fix available":gps==="lost"?"GPS fix lost":gps==="ambiguous"?"GPS fix overlaps two towers":"Waiting for report"}</div>
            <dl className="sz-data"><dt>Current building</dt><dd>{label(current?.location.candidates??[])}</dd>
              <dt>{method==="ai"?"AI likely floor":"Median estimate"}</dt><dd className="op-likely">{brief?.likelyFloor?"Floor "+brief.likelyFloor:"Unknown"}</dd>
              <dt>Possible floors</dt><dd>{floorLabel(floor?.floors??[])}</dd>
              <dt>{lost?"Last known fix":"GPS uncertainty"}</dt>
              <dd>{lost&&current?.lastFix ? label(current.lastFix.candidates)+" · "+floorLabel(current.lastFix.estimate.floors)+" · "+(current.step-current.lastFix.fix.at)+" s old" : current?.frame.fix ? "±"+current.frame.fix.horizontal+" m horizontal" : "Unavailable"}</dd></dl>
            {floor?.reason && <p className="sz-note">{floor.reason}</p>}
          </section>
          <section className={"sz-card sz-incident"+(currentIncident?" is-open":"")}>
            <div className="sz-section-title"><BellRing size={19} /><h2>Incident</h2></div>
            {currentIncident ? <><strong className="sz-incident-status">Manual SOS</strong>
            <p>Received at {fmt(currentIncident.openedAt)} during this replay. {lost?"The map shows the last known fix.":""}</p>
            <p className="op-guidance">{brief?.guidance}</p>
            {current?.panel&&<p>Simulated building panel · {current.panel.zone} · {fmt(current.panel.at)}</p>}
            <button onClick={()=>{setPlaying(false);setDesk("incidents");}}>Open incident desk</button></> :
            <p>No SOS at this point in the replay.</p>}
          </section>
        </div>
      </div>
      <div className="sz-panels">
        <section className="sz-card"><div className="sz-section-title"><Radio size={19} /><h2>Mask readings</h2></div>
          <dl className="sz-data"><dt>Report sequence</dt><dd>{current?.frame.sequence ?? "—"}</dd>
          <dt>TVOC</dt><dd>{current ? current.frame.tvoc+" ppb" : "—"}</dd>
          <dt>Battery</dt><dd>{current ? current.frame.battery+"%" : "—"}</dd>
          <dt>Entry-relative height</dt><dd>{current?.frame.fix ? round(current.frame.fix.height)+" m" : "Unavailable"}</dd></dl>
        </section>
        <section className="sz-card"><div className="sz-section-title"><Timer size={19} /><h2>Event timeline</h2></div>
          <ol className="sz-timeline">{(current?.timeline??[]).map(e=><li key={e.at+"-"+e.label}><time>{fmt(e.at)}</time><span>{e.label}</span></li>)}</ol>
        </section>
        <section className="sz-card"><div className="sz-section-title"><Gauge size={19} /><h2>Response time</h2></div>
          <dl className="sz-data"><dt>Browser → response p50</dt><dd>{samples.length?formatMs(percentile(samples,.5)):"—"}</dd>
          <dt>Browser → response p95</dt><dd>{samples.length?formatMs(percentile(samples,.95)):"—"}</dd>
          <dt>Successful requests</dt><dd>{samples.length}</dd></dl>
          <p className="sz-note">Latest 60 requests in this page. Timing includes the browser request and reading the response.</p>
        </section>
      </div>
      <section className="sz-card sz-comparison">
        <div className="sz-section-title"><FlaskConical size={19} /><h2>Median vs AI</h2></div>
        <p>Scenario ground truth · {name(scenario.building)}, floor {scenario.floor}</p>
        <table><thead><tr><th>Replay method</th><th>Truth covered</th><th>Unknown</th><th>Mean floors shown</th></tr></thead><tbody>{current&&(["median","ai"] as const).map(m=>{
          const c=current.compare[m];
          return <tr key={m}><td>{m==="median"?"Causal median":"Floor Lab AI"}</td><td>{c.covered}/{current.comparisonStops} samples</td><td>{c.unknown}</td><td>{c.emitted?(c.bands/c.emitted).toFixed(2):"—"}</td></tr>;
        })}</tbody></table>
        <details><summary>Original Floor Lab held-out and stress results</summary>
          <table><thead><tr><th>Split / method</th><th>Truth covered</th><th>Mean floors shown</th></tr></thead><tbody>{benchmark.map(v=><tr key={v.split+v.method}><td>{v.split==="test"?"Held out":"Stress"} / {v.method.startsWith("ai")?"AI":"Median"}</td><td>{Math.round(v.covered_fraction_all_stops*v.stationary_stops)}/{v.stationary_stops} stops</td><td>{v.mean_candidate_width?.toFixed(2)??"—"}</td></tr>)}</tbody></table>
          <p className="sz-note">Both methods covered 34 of 101 held-out stops and returned unknown at all 49 stress stops. AI narrowed the emitted ranges in the held-out split. All test inputs are simulated.</p>
        </details>
      </section>
      <section className="sz-card sz-comparison">
        <div className="sz-section-title"><Gauge size={19} /><h2>Hosted telemetry check</h2></div>
        <p>Selected frames from these scenarios were signed, uploaded, and read back from the hosted database. One sequential sender measured each request, including network time.</p>
        <table><thead><tr><th>Cloud operation</th><th>Samples</th><th>p50</th><th>p95</th></tr></thead><tbody>{([
          ["Signed upload",ingestBenchmark.upload],["History read",ingestBenchmark.history],["Device snapshot",ingestBenchmark.snapshot],
        ] as const).map(([title,data])=><tr key={title}><td>{title}</td><td>{data.n}</td><td>{formatMs(data.p50_ms)}</td><td>{formatMs(data.p95_ms)}</td></tr>)}</tbody></table>
        <p className="sz-note">An exact retry of each of the three SOS reports left one stored event per incident. These measurements cover telemetry transport and readback. See stored samples in <a href="/">Firemask Cloud</a> under Shenzhen simulated mask.</p>
      </section>

      </>}
      <footer className="sz-footer"><CircleHelp size={15} /> Reports, wearer positions, floor profiles and SOS incidents on this page are simulated.</footer>
    </main>
  </div>;
}
