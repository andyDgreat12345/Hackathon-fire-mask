"use client";
import {useEffect,useRef,useState} from 'react';
import {BellRing,Download,FlaskConical,Radio,ShieldAlert,Square} from 'lucide-react';
import {TwinMap,type MapLayer,type MaskMarker} from './twin-map';
import {buildings} from '../../lib/shenzhen/replay-data.mjs';
import {projectLabSnapshot} from '../../backends/supabase-v2/functions/firemask-v2/lab-fusion.mjs';
import './incident-lab.css';
type Estimate={floors:string[];height:number|null;reason:string|null};
type Known={building_id:string;floors:string[];sample_time:string;seq:number};
type Source={kind:string;source_id:string;sample_time:string;floor?:string;building_id?:string;note?:string;height_m?:number;uncertainty_m?:number;checkpoint_id?:string;range_count?:number};
type Calibration={state:string;reason:string;offset_m?:number|null;tolerance_m?:number|null;model_offset_m?:number|null;reference?:Source|null};
type Checkpoint={state:string;reason:string;observed_floors:string[];references:Source[];proof_state?:string;
 placement?:{offset_upper_m?:number;allowed_m?:number;radius_m?:number;reason?:string}|null;
 proximity?:{distance_upper_m?:number;near_limit_m?:number;radio_tag_id?:string;radius_m?:number;reason?:string}|null};
type Authentication={state:string;mask:{valid:boolean;key_id?:string;reason:string};anchors:{valid:boolean;checked:number;invalid:number;signers:string[];failures?:{anchor_id:string;reason:string}[]}};
type BuildingObserver={state:string;reason:string;observer_id?:string;visual_tag_id?:string;zone_id?:string;observed_at?:string;observed_floors?:string[]};
type Fusion={current:{building_id:string|null;estimate:Estimate};last_known:Known|null;conflict:boolean;evidence:Source[];calibration?:Calibration;checkpoint?:Checkpoint;authentication?:Authentication;building_observer?:BuildingObserver};
type Device={device_id:string;input_id:number|null;seq:number|null;sample_time:string|null;received_at:string|null;computed_at:string|null;fusion:Fusion|null;
 mask_estimate:Estimate|null;age_seconds:number|null;analysis_pending:boolean;exit_observation:Source|null};
type SOS={case_id:number;device_id:string;occurred_at:string;received_at:string;acknowledged_at:string|null;fusion:Fusion|null};
type Run={run_id:string;scenario:string;mask_count:number;next_tick:number;status:string;started_at:string;finished_at:string|null;last_error:string|null};
type Snapshot={can_write:boolean;server_time:string;run:Run|null;runs:Run[];devices:Device[];cases:SOS[];
 queue:{outbox:number;queued:number;done:number;dead:number;received:number};scorecard_available:boolean;historical:boolean;view_time:string;
 unverified_sos?:{input_id:number;device_id:string;seq:number;received_at:string;reason:string}[]};
type Timing={n:number;p50_ms:number|null;p95_ms:number|null;max_ms:number|null};
type Score={version:string;scope:string;oracle_provenance:string;checks:{name:string;passed:boolean;detail:unknown}[];passed_checks:number;total_checks:number;complete:boolean;
 floors:{scored:number;emitted:number;covered:number;wrong:number;unknown:number;coverage_all:number;coverage_when_emitted:number;mean_floors_shown:number;gps_expected_unknown:number;gps_correct_unknown:number;conflict_expected_unknown:number;conflict_correct_unknown:number};
 sos:{expected:number;received:number;missing:string[];duplicates:number;offline_cases:number;premature:number};
 timing:{capture_to_receipt:Timing;receipt_to_analysis:Timing;capture_to_analysis:Timing;interpretation:string};not_measured:string[];failures:unknown[]};
const floorText=(floors?:string[])=>floors?.length?'Floor'+(floors.length>1?'s ':' ')+floors.join(' / '):'Unknown';
const time=(s:string|null|undefined)=>s?new Date(s).toLocaleTimeString():'—';
const pct=(x:number|null)=>x===null?'—':(x*100).toFixed(1)+'%';
const ms=(x:number|null)=>x===null?'—':x>=1000?(x/1000).toFixed(2)+' s':Math.round(x)+' ms';
const saveJSON=(name:string,value:unknown)=>{const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};

export function IncidentLab(){
 const [data,setData]=useState<Snapshot|null>(null),[error,setError]=useState<string|null>(null),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0);
 const [count,setCount]=useState(35),[scenario,setScenario]=useState('combined'),[runId,setRunId]=useState(''),[selected,setSelected]=useState('LAB-01');
 const [filter,setFilter]=useState('all'),[floor,setFloor]=useState(''),[search,setSearch]=useState(''),[now,setNow]=useState(Date.now());
 const [score,setScore]=useState<Score|null>(null),[scoreBusy,setScoreBusy]=useState(false);
 const operation=useRef<{key:string;id:string}|null>(null),lastSync=useRef(0);
 useEffect(()=>{let active=true,timer:ReturnType<typeof setTimeout>;const c=new AbortController();
  async function load(){try{const r=await fetch('/api/shenzhen/lab'+(runId?'?run_id='+runId:''),{cache:'no-store',signal:c.signal});
   if(!r.ok)throw new Error(r.status===401?'Sign in to open Incident Lab.':'Incident Lab connection interrupted.');
   const value=await r.json() as Snapshot;if(active){setData(value);lastSync.current=Date.now();setError(null);}}
   catch(e){if(active)setError(e instanceof Error?e.message:'Lab unavailable.');}finally{if(active)timer=setTimeout(()=>void load(),2000);}}
  void load();return()=>{active=false;c.abort();clearTimeout(timer);};},[runId,refresh]);
 useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t);},[]);
 useEffect(()=>{setScore(null);},[data?.run?.run_id]);
 const snapshot=data?projectLabSnapshot(data,now) as Snapshot:null,run=snapshot?.run;
 const active=run&&['running','draining'].includes(run.status);
 const devices=snapshot?.devices??[],cases=snapshot?.cases??[];
 const chosen=devices.find(d=>d.device_id===selected),fusion=chosen?.fusion;
 const current=fusion?.current.estimate.floors??[],known=fusion?.last_known;
 const sosIds=new Set(cases.filter(c=>!c.acknowledged_at).map(c=>c.device_id));
 const conflicts=devices.filter(d=>d.fusion?.conflict),unknown=devices.filter(d=>!d.fusion?.current.estimate.floors.length);
 const exited=devices.filter(d=>d.exit_observation);
 const supported=devices.filter(d=>d.fusion?.calibration?.state==='supported');
 const heightIssues=devices.filter(d=>d.fusion?.calibration&&d.fusion.calibration.state!=='supported'&&d.fusion.calibration.state!=='position_unavailable');
 const checkpointSupported=devices.filter(d=>d.fusion?.checkpoint?.state==='supported');
 const checkpointIssues=devices.filter(d=>d.fusion?.checkpoint&&d.fusion.checkpoint.state!=='supported'&&d.fusion.checkpoint.state!=='position_unavailable');
 const authIssues=devices.filter(d=>d.fusion?.authentication&&d.fusion.authentication.state!=='supported');
 const observerIssues=devices.filter(d=>d.fusion?.building_observer&&d.fusion.building_observer.state!=='supported'&&d.fusion.building_observer.state!=='position_unavailable');
 const observerSupported=devices.filter(d=>d.fusion?.building_observer?.state==='supported');
 const firstIssue=observerIssues[0]??authIssues[0]??checkpointIssues[0]??heightIssues[0];
 const signedMasks=devices.filter(d=>d.fusion?.authentication?.mask.valid),signedRanges=devices.filter(d=>d.fusion?.authentication?.anchors.valid);
 const markers:MaskMarker[]=devices.flatMap(d=>{
  const f=d.fusion,live=f?.current.estimate.floors??[],last=f?.last_known;
  const tower=live.length?f?.current.building_id:last?.building_id,levels=live.length?live:last?.floors;
  if(!tower||!levels?.length)return [];
  return [{id:d.device_id,tower,floor:levels[0],status:sosIds.has(d.device_id)?'sos':f?.conflict?'conflict':d.exit_observation?'exit':live.length?'current':'last',selected:d.device_id===selected}];
 });
 const layers:MapLayer[]=[{tower:'tower-a',floors:run?['5']:[],kind:'alarm'},...devices.flatMap(d=>{
  const f=d.fusion;if(!f)return [];const live=f.current.estimate.floors.length>0;
  const tower=live?f.current.building_id:f.last_known?.building_id,levels=live?f.current.estimate.floors:f.last_known?.floors;
  const bands:MapLayer[]=tower&&levels?.length?[{tower,floors:levels,kind:live?'current':'last'}]:[];
  if(f.conflict){
   if(f.current.building_id&&d.mask_estimate?.floors.length)bands.push({tower:f.current.building_id,floors:d.mask_estimate.floors,kind:'fault'});
   for(const source of f.evidence)if(source.kind==='floor_beacon'&&source.building_id&&source.floor)bands.push({tower:source.building_id,floors:[source.floor],kind:'fault'});
   if(f.current.building_id&&f.checkpoint?.observed_floors.length)bands.push({tower:f.current.building_id,floors:f.checkpoint.observed_floors,kind:'fault'});
  }
  return bands;
 })];
 const filtered=devices.filter(d=>!search||d.device_id.toLowerCase().includes(search.toLowerCase())).filter(d=>
  filter==='all'||filter==='sos'&&sosIds.has(d.device_id)||filter==='review'&&(d.fusion?.conflict||!d.fusion?.current.estimate.floors.length)||filter==='exit'&&d.exit_observation)
  .filter(d=>!floor||d.fusion?.current.estimate.floors.includes(floor)||!d.fusion?.current.estimate.floors.length&&d.fusion?.last_known?.floors.includes(floor))
  .sort((a,b)=>Number(sosIds.has(b.device_id))-Number(sosIds.has(a.device_id))||a.device_id.localeCompare(b.device_id));
 async function mutate(payload:Record<string,unknown>){
  const key=JSON.stringify(payload);if(operation.current?.key!==key)operation.current={key,id:crypto.randomUUID()};
  setBusy(true);setError(null);
  try{const r=await fetch('/api/shenzhen/lab',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...payload,operation_id:operation.current.id})});
   if(!r.ok)throw new Error(r.status===409?'A Lab run is already active or the operation changed. Stop the active run before starting another.':'Lab action failed. Retry preserves the operation ID.');
   const result=await r.json() as {run_id:string};operation.current=null;
   if(payload.action==='start'){setRunId(result.run_id);setScore(null);setSelected('LAB-01');setFloor('');setFilter('all');}
   setRefresh(v=>v+1);
  }catch(e){setError(e instanceof Error?e.message:'Action failed.');}finally{setBusy(false);}
 }
 async function loadScore(){if(!run)return;setScoreBusy(true);try{const r=await fetch('/api/shenzhen/lab?report=1&run_id='+run.run_id,{cache:'no-store'});
  if(!r.ok)throw new Error('Scorecard unavailable.');const body=await r.json() as {scorecard:Score|null};if(!body.scorecard)throw new Error('The scorecard is generated after intake and analysis finish.');setScore(body.scorecard);
 }catch(e){setError(e instanceof Error?e.message:'Scorecard unavailable.');}finally{setScoreBusy(false);}}
 return <div className="incident-lab">
  <section className="il-heading" aria-label="Incident Lab controls"><div><p><FlaskConical size={16}/> INCIDENT LAB · SYNTHETIC EXERCISE</p>
   <h2>One building. Every mask. One incident.</h2><span>Automatic cloud analysis with separate device outboxes, evidence fusion and a held-back scorecard.</span></div>
   <div className="il-controls"><label>Masks<select aria-label="Lab mask count" value={count} onChange={e=>setCount(Number(e.target.value))}><option>20</option><option>35</option><option>50</option></select></label>
    <label>Exercise<select aria-label="Lab scenario" value={scenario} onChange={e=>setScenario(e.target.value)}><option value="combined">GPS loss + offline SOS + conflicts</option><option value="independent_checks">Authorized false data + independent building checks</option><option value="device_auth">Mask + anchor authentication</option><option value="placement_proximity">Checkpoint placement + mask identity + replay</option><option value="common_height_bias">Shared +8 m bias + floor checkpoint faults</option><option value="height_calibration">Height calibration · +8 m / missing / stale / mismatch</option><option value="gps_loss">GPS loss</option><option value="offline_sos">Offline SOS</option><option value="conflicting">Conflicting readings</option></select></label>
    <button disabled={!snapshot?.can_write||busy||!!active} onClick={()=>void mutate({action:'start',scenario,mask_count:count})}><Radio size={16}/> Start Incident Lab</button>
    <button className="il-secondary" disabled={!active||busy||!snapshot?.can_write} onClick={()=>void mutate({action:'stop',scenario,mask_count:count})}><Square size={14}/> Stop run</button></div>
  </section>
  <div className="il-status" role="status">{error??(!snapshot?'Connecting to Incident Lab…':run?`${run.mask_count} masks · ${run.status} · frame ${run.next_tick}/24`:'Ready for a new exercise')}
   <span>{snapshot?.historical?'Recorded end state at '+time(snapshot.view_time):'Automatic refresh · last sync '+(lastSync.current?Math.max(0,Math.floor((now-lastSync.current)/1000))+' s ago':'—')}</span></div>
  {error&&<p className="il-error" role="alert">{error}</p>}{run?.last_error&&<p className="il-error">Worker reported {run.last_error}. Persisted jobs remain available for recovery.</p>}
  <section className="il-stats" aria-label="Incident Lab overview">
   <button onClick={()=>{setFloor('');setFilter('all');}}><span>Building panel alarm</span><strong>{run?'Tower A · Floor 5':'Waiting'}</strong><small>Separate simulated panel source</small></button>
   <button data-tone="sos" onClick={()=>{setFloor('');setFilter('sos');}}><span>Received, unacknowledged SOS</span><strong>{sosIds.size}</strong><small>{cases.length} persistent cases · queued SOS is not yet visible</small></button>
   <button data-tone="unknown" onClick={()=>{setFloor('');setFilter('review');}}><span>Location needs review</span><strong>{unknown.length}</strong><small>{conflicts.length} conflicting · current floor withheld</small></button>
   <button data-tone="exit" onClick={()=>{setFloor('');setFilter('exit');}}><span>Observer-confirmed exits</span><strong>{exited.length}</strong><small>Scripted person observations; mask motion is not confirmation</small></button>
  </section>
  {run&&<div className="il-height-status" data-warning={!!firstIssue} role="status"><strong>Checks at capture: height {supported.length}/{devices.length} · floor checkpoint {checkpointSupported.length}/{devices.length} supported</strong>
   <span>Signed masks: {signedMasks.length}/{devices.length} · signed anchor evidence: {signedRanges.length}/{devices.length}. Building observations: {observerSupported.length}/{devices.length} corroborated. Current floors also require a fresh optical-zone observation from a separate feed. All observers and credentials are simulated; physical independence is unvalidated.</span>
   {firstIssue&&<button onClick={()=>{setSelected(firstIssue.device_id);setFilter('review');setFloor('');}}>Inspect {firstIssue.device_id} reference warning</button>}</div>}
  <div className="il-floor-overview" aria-label="Building floor overview"><strong>Tower A</strong>{buildings[0].floors.map(f=>{
   const n=devices.filter(d=>d.fusion?.current.estimate.floors.includes(f.label)).length;
   return <button key={f.label} data-alarm={!!run&&f.label==='5'} aria-pressed={floor===f.label} onClick={()=>setFloor(floor===f.label?'':f.label)}>
    <span>Floor {f.label}{run&&f.label==='5'?' · alarm':''}</span><strong>{n}</strong><small>candidate masks</small></button>;
  })}</div>
  <div className="il-workspace"><div className="il-map"><TwinMap result={null} likely={null} layers={layers} markers={markers} onMaskSelect={setSelected}
    onFloorSelect={(tower,level)=>{if(tower==='tower-a')setFloor(level);}} highlight={run?{tower:'tower-a',floors:current.length?current:known?.floors??[],stale:!current.length,
     description:selected+' · '+(current.length?floorText(current):'current unknown; last known '+floorText(known?.floors))}:undefined}/>
    <p className="il-legend">Teal: current floor bands · Amber: last known · Red: received SOS / panel alarm · Purple: conflict · Green: exit observation. Markers anchor to a candidate band; inspect the full range below.</p>
   </div><aside className="il-evidence" aria-label="Selected mask evidence"><h3>{selected} · evidence</h3>
    <div className="il-current"><span>Current possible floors</span><strong>{floorText(current)}</strong><small>{fusion?.current.estimate.reason??(chosen?.seq?'Saved model estimate':'Waiting for a received reading')}</small></div>
    {fusion?.authentication&&<div className="il-calibration" data-warning={fusion.authentication.state!=='supported'}><strong>Device authentication: {fusion.authentication.state.replaceAll('_',' ')}</strong>
     <small>Mask: {fusion.authentication.mask.valid?'signature verified':'not authenticated'} · {fusion.authentication.mask.reason}</small>
     {fusion.authentication.mask.key_id&&<small>Mask key: {fusion.authentication.mask.key_id}</small>}
     <small>Anchors: {fusion.authentication.anchors.checked} range signatures checked · {fusion.authentication.anchors.invalid} invalid</small>
     <small>Verified anchor identities: {fusion.authentication.anchors.signers.join(', ')||'None'}</small>
     {fusion.authentication.anchors.failures?.map((f,i)=><small key={i}>{f.anchor_id}: {f.reason}</small>)}
     <small>A valid signature proves possession of an exercise key; it does not prove the measurement or radio proximity.</small></div>}
    {fusion?.building_observer&&<div className="il-calibration" data-warning={fusion.building_observer.state!=='supported'}><strong>Independent building check: {fusion.building_observer.state.replaceAll('_',' ')}</strong>
     <small>{fusion.building_observer.reason}</small><small>{fusion.building_observer.observer_id} · {fusion.building_observer.visual_tag_id}</small>
     <small>{fusion.building_observer.zone_id} · observed {floorText(fusion.building_observer.observed_floors)} · {time(fusion.building_observer.observed_at)}</small>
     <small>Separate server feed; packet-provided observations cannot substitute. Still a software simulation.</small></div>}
    {fusion?.calibration&&<div className="il-calibration" data-warning={fusion.calibration.state!=='supported'}><strong>Height reference: {fusion.calibration.state.replaceAll('_',' ')}</strong><small>{fusion.calibration.reason}</small>
     {fusion.calibration.offset_m!=null&&<small>Mask − reference: {fusion.calibration.offset_m.toFixed(2)} m · allowed ±{fusion.calibration.tolerance_m?.toFixed(2)} m</small>}
     {fusion.calibration.reference&&<small>{fusion.calibration.reference.source_id} · {time(fusion.calibration.reference.sample_time)}</small>}</div>}
    {fusion?.checkpoint&&<div className="il-calibration" data-warning={fusion.checkpoint.state!=='supported'}><strong>Floor checkpoint: {fusion.checkpoint.state.replaceAll('_',' ')}</strong>
     <small>{fusion.checkpoint.reason}</small><small>Observed label: {floorText(fusion.checkpoint.observed_floors)} · independent of height calculations</small>
     {fusion.checkpoint.placement?.offset_upper_m!=null&&<small>Placement offset bound: {fusion.checkpoint.placement.offset_upper_m.toFixed(2)} m / {fusion.checkpoint.placement.allowed_m?.toFixed(2)} m limit</small>}
     {fusion.checkpoint.proximity?.distance_upper_m!=null&&<small>Mask distance bound: {fusion.checkpoint.proximity.distance_upper_m.toFixed(2)} m / {fusion.checkpoint.proximity.near_limit_m?.toFixed(2)} m limit · {fusion.checkpoint.proximity.radio_tag_id}</small>}
     {fusion.checkpoint.proof_state&&<small>Placement / mask proof: {fusion.checkpoint.proof_state.replaceAll('_',' ')} · simulated range-error bounds</small>}
     {fusion.checkpoint.references.map((s,i)=><small key={i}>{s.checkpoint_id} · {time(s.sample_time)}</small>)}</div>}
    <dl><dt>Last-known floor</dt><dd>{floorText(known?.floors)}{known&&<small>Packet {known.seq} · {time(known.sample_time)}</small>}</dd>
     <dt>Unchecked model output · diagnostic only</dt><dd>{floorText(chosen?.mask_estimate?.floors)}<small>Not a supported location until all checks, including the separate building observer, pass.</small></dd><dt>Source evidence</dt><dd>{fusion?.evidence.length?fusion.evidence.map((s,i)=><div key={i}>{s.source_id}{s.floor?' · floor '+s.floor:''}{s.height_m!=null?' · '+s.height_m.toFixed(2)+' m':''}{s.checkpoint_id?' · '+s.checkpoint_id:''}{s.range_count!=null?' · '+s.range_count+' anchor ranges':''}<small>{s.kind} · {time(s.sample_time)}</small></div>):'No additional source in this packet'}</dd>
     <dt>Captured / received</dt><dd>{time(chosen?.sample_time)} / {time(chosen?.received_at)}</dd><dt>Packet / input</dt><dd>{chosen?.seq??'—'} / {chosen?.input_id??'—'}{chosen?.analysis_pending&&<small>Newer analysis pending</small>}</dd>
     <dt>Person status</dt><dd>{chosen?.exit_observation?'Exit confirmed by scripted exercise observer':'Unconfirmed'}{chosen?.exit_observation&&<small>{chosen.exit_observation.note} · {time(chosen.exit_observation.sample_time)}</small>}</dd></dl>
    <p>GPS loss retains prior evidence. Conflicting sources withhold a current floor. Neither mask location nor movement proves a person is trapped or rescued.</p>
   </aside></div>
  <section className="il-roster" aria-label="Incident mask roster"><div className="il-section-head"><h3>Mask roster</h3><span>{filtered.length} shown / {devices.length} assigned</span>
   <label>View<select aria-label="Mask status filter" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All masks</option><option value="sos">Unacknowledged SOS</option><option value="review">Location needs review</option><option value="exit">Confirmed exits</option></select></label>
   <label>Find mask<input aria-label="Find mask" value={search} onChange={e=>setSearch(e.target.value)} placeholder="LAB-07"/></label>
   {floor&&<button onClick={()=>setFloor('')}>Clear floor {floor} filter</button>}</div>
   <div className="il-mask-grid">{filtered.map(d=><button key={d.device_id} aria-pressed={selected===d.device_id} data-tone={sosIds.has(d.device_id)?'sos':d.fusion?.conflict?'conflict':!d.fusion?.current.estimate.floors.length?'unknown':'current'} onClick={()=>setSelected(d.device_id)}>
    <strong>{d.device_id}{sosIds.has(d.device_id)&&<BellRing size={15}/>}</strong><span>{floorText(d.fusion?.current.estimate.floors)}</span>
    {!d.fusion?.current.estimate.floors.length&&<small>Last: {floorText(d.fusion?.last_known?.floors)}</small>}
    <small>{d.fusion?.conflict?'Conflicting evidence':d.fusion?.building_observer&&d.fusion.building_observer.state!=='supported'?d.fusion.building_observer.state.replaceAll('_',' '):d.fusion?.calibration&&d.fusion.calibration.state!=='supported'?d.fusion.calibration.state.replaceAll('_',' '):d.exit_observation?'Person exit confirmed':d.sample_time?time(d.sample_time):'No received reading'}</small></button>)}</div>
   {!filtered.length&&<p>No masks match this filter.</p>}</section>
  <section className="il-cases" aria-label="Incident Lab SOS cases"><div className="il-section-head"><h3><BellRing size={18}/> Received SOS</h3><span>{cases.length} durable cases</span></div>
   {!!snapshot?.unverified_sos?.length&&<div className="il-error" role="alert"><strong>{snapshot.unverified_sos.length} unverified SOS reports held for review</strong><p>These packets failed mask authentication and have not opened trusted SOS cases.</p>{snapshot.unverified_sos.map(r=><button key={r.input_id} onClick={()=>setSelected(r.device_id)}>{r.device_id} · packet {r.seq} · {r.reason}</button>)}</div>}
   {!cases.length&&<p>No SOS has reached the cloud. An SOS pressed while offline cannot be shown before reconnection.</p>}
   <div className="il-case-grid">{cases.map(c=><article key={c.case_id}><button onClick={()=>setSelected(c.device_id)}><strong>{c.device_id} · SOS</strong><span>At receipt: {floorText(c.fusion?.current.estimate.floors)}</span>
    <small>Last known: {floorText(c.fusion?.last_known?.floors)}</small><small>Pressed {time(c.occurred_at)} · received {time(c.received_at)}</small></button>
    {c.acknowledged_at?<span>Acknowledged {time(c.acknowledged_at)}</span>:<button disabled={!snapshot?.can_write||busy} onClick={()=>void mutate({action:'ack',case_id:String(c.case_id),note:'Operator reviewed this simulated Incident Lab SOS.'})}>Acknowledge {c.device_id}</button>}</article>)}</div>
  </section>
  <section className="il-score" aria-label="Independent Incident Lab scorecard"><div className="il-section-head"><h3><ShieldAlert size={18}/> Independent scorecard</h3>
   <button disabled={!snapshot?.scorecard_available||scoreBusy} onClick={()=>void loadScore()}>{scoreBusy?'Loading…':'Reveal scorecard'}</button>
   {score&&<button onClick={()=>saveJSON('firemask-incident-lab-scorecard.json',score)}><Download size={15}/> Download scorecard</button>}</div>
   <p>The evaluator uses a separately authored answer key. It does not use model predictions as the correct answers. Same engineering author; no external independent review.</p>
   {score&&score.version!=='incident-lab-scorecard-v6'&&<p className="il-error">Legacy scorecard: this saved run predates independent building checks. Its original results are preserved; its uncorroborated floor positions are withheld from the map.</p>}
   {!score&&<p>{snapshot?.scorecard_available?'The run has finished. Reveal results when ready.':'The scorecard is generated after the bounded run and its analysis finish.'}</p>}
   {score&&<><div className="il-score-summary"><strong>{score.passed_checks}/{score.total_checks} software checks passed</strong><span>{score.complete?'All expected readings scored':'Incomplete data — inspect checks'}</span></div>
    <div className="il-score-metrics"><div><span>Truth inside emitted range</span><strong>{score.floors.covered}/{score.floors.emitted}</strong><small>{pct(score.floors.coverage_when_emitted)} when an estimate is emitted</small></div>
     <div><span>Mean range width</span><strong>{score.floors.mean_floors_shown?.toFixed(2)??'—'} floors</strong><small>{score.floors.unknown}/{score.floors.scored} unknown · {score.floors.wrong} wrong ranges</small></div>
     <div><span>SOS received / expected</span><strong>{score.sos.received}/{score.sos.expected}</strong><small>{score.sos.duplicates} duplicates · {score.sos.premature} premature offline cases</small></div>
     <div><span>GPS / conflict abstentions</span><strong>{score.floors.gps_correct_unknown}/{score.floors.gps_expected_unknown} · {score.floors.conflict_correct_unknown}/{score.floors.conflict_expected_unknown}</strong><small>Correct unknown responses</small></div></div>
    <div className="il-timing-scroll"><table><thead><tr><th>Measured software interval</th><th>Samples</th><th>p50</th><th>p95</th><th>Maximum</th></tr></thead><tbody>{[
     ['Capture → receipt',score.timing.capture_to_receipt],['Receipt → analysis',score.timing.receipt_to_analysis],['Capture → analysis',score.timing.capture_to_analysis]
    ].map(([name,t])=>{const v=t as Timing;return <tr key={name as string}><td>{name as string}</td><td>{v.n}</td><td>{ms(v.p50_ms)}</td><td>{ms(v.p95_ms)}</td><td>{ms(v.max_ms)}</td></tr>;})}</tbody></table></div>
    <p>{score.timing.interpretation}</p><div className="il-checks">{score.checks.map(c=><details key={c.name} data-pass={c.passed}><summary>{c.passed?'Pass':'FAIL'} · {c.name.replaceAll('_',' ')}</summary><pre>{JSON.stringify(c.detail,null,2)}</pre></details>)}</div>
    <p>{score.scope}</p><p>Not measured: {score.not_measured.join(' · ')}.</p></>}
  </section>
  <div className="il-footer"><span>Cloud intake: {snapshot?.queue.received??0} readings · {snapshot?.queue.done??0} analyzed · {snapshot?.queue.queued??0} queued · {snapshot?.queue.dead??0} failed.</span>
   <span>Simulator instrumentation only: {snapshot?.queue.outbox??0} readings in device outboxes. Their SOS contents are withheld from the incident desk until receipt.</span>
   <span>Fictional Tower A and floor profiles on real Futian footprints. Masks and anchors use real Ed25519 signatures with software-generated exercise keys. Fixture private keys are colocated in the cloud simulator; no physical key storage, radio authentication or relay resistance has been validated. Authorized signers can still sign false data. No factory mask or real 119 feed is connected.</span>
   {!!snapshot?.runs.length&&<label>Saved exercise<select aria-label="Saved Incident Lab run" value={runId} onChange={e=>{setRunId(e.target.value);setScore(null);setFloor('');}}><option value="">Latest exercise</option>{snapshot.runs.map(r=><option key={r.run_id} value={r.run_id}>{time(r.started_at)} · {r.mask_count} masks · {r.scenario} · {r.status}</option>)}</select></label>}
  </div>
 </div>;
}
