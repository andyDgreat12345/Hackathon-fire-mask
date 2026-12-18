"use client";
import {useEffect,useRef,useState} from 'react';
import {AlertTriangle,BellRing,Check,Cloud,Database,Download,Radio,Square} from 'lucide-react';
import {TwinMap,type MapLayer} from './twin-map';
import {buildings} from '../../lib/shenzhen/replay-data.mjs';
import {projectPipelineSnapshot} from '../../backends/supabase-v2/functions/firemask-v2/projection.mjs';
import './cloud-pipeline.css';
import {LearningPanel,type Anomaly,type Brief} from './learning-panel';

type Estimate={state:string;floors:string[];height:number|null;width:number|null;reason:string|null};
type Known={building_id:string;floors:string[];height:number;width:number;sample_time:string};
type Finding={code:string;severity:'warning'|'info';message:string;recommendation:string;sample_seq:number;sample_time:string;channel:string|null;evidence:Record<string,unknown>};
type Quality={version:string;current_status:string;recent_status:string;baseline_samples:number;baseline_status:string;findings:Finding[];recent_findings:Finding[]};
type Result={device_id:string;stream_id:string;seq:number;sample_time:string;received_at:string;model_version:string;
  current:{building_id:string|null;candidates:string[];estimate:Estimate;baseline:Estimate;likely_floor:string|null};last_known:Known|null;
    observations:{channel:string;value:number|null;unit:string;state:string}[];sos:boolean;quality?:Quality;anomaly?:Anomaly;brief?:Brief};
type Case={id:string;device_id:string;stream_id:string;occurred_at:string;received_at:string;acknowledged_at:string|null;acknowledged_by:string|null;analysis:Result|null;
  workflow_status:'open'|'acknowledged'|'resolved';resolved_at:string|null;outcome:string|null;resolution_note:string|null;
  timeline:{action:string;at:string;actor:string;note:string;outcome?:string}[]};
type Snapshot={can_write:boolean;server_time:string;devices:{input_id:number;seq:number;result:Result;computed_at:string;age_seconds:number;last_known_age_seconds:number|null}[];
  queue:{queued:number;processing:number;done:number;dead:number};cases:Case[];
  run:{run_id:string;stream_id:string;scenario:string;status:string;next_seq:number;started_at:string;last_error:string|null}|null};
const tower=(id:string|null|undefined)=>buildings.find(b=>b.id===id)?.name??'Unknown';
const floors=(values:string[])=>values.length?'Floor'+(values.length>1?'s ':' ')+values.join(' / '):'Unknown';
const stamp=(value:string|null|undefined)=>value?new Date(value).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—';

export function CloudPipeline(){
  const [data,setData]=useState<Snapshot|null>(null),[error,setError]=useState<string|null>(null);
  const [scenario,setScenario]=useState('dropout'),[busy,setBusy]=useState(false),[selected,setSelected]=useState<string|null>(null);
  const [editing,setEditing]=useState<string|null>(null),[outcome,setOutcome]=useState('test_completed'),[note,setNote]=useState('');
  const pendingOperation=useRef<{key:string;id:string}|null>(null);
  const [now,setNow]=useState(Date.now()),[refresh,setRefresh]=useState(0);
  const lastSuccess=useRef(0);
  useEffect(()=>{
    let active=true,timer:ReturnType<typeof setTimeout>;
    const controller=new AbortController();
    async function load(){
      try{
        const response=await fetch('/api/shenzhen/pipeline',{cache:'no-store',signal:controller.signal});
        if(!response.ok)throw new Error(response.status===401?'Sign in to view the cloud stream.':'Cloud connection interrupted.');
        const next=await response.json() as Snapshot;
        if(active){setData(next);setError(null);lastSuccess.current=Date.now();}
      }catch(e){if(active)setError(e instanceof Error?e.message:'Cloud unavailable.');}
      finally{if(active)timer=setTimeout(()=>void load(),2000);}
    }
    void load();
    return()=>{active=false;controller.abort();clearTimeout(timer);};
  },[refresh]);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
  const snapshot=data?projectPipelineSnapshot(data,now) as Snapshot:null;
  const device=snapshot?.devices[0];
  const current=device?.result;
  const selectedCase=snapshot?.cases.find(c=>c.id===selected);
  const evidence=selectedCase?.analysis??current;
  const estimate=evidence?.current.estimate;
  const known=evidence?.last_known;
  const quality=evidence?.quality;
  const hasCurrent=!!estimate?.floors.length;
  const focusedTower=hasCurrent?evidence?.current.building_id:known?.building_id;
  const highlightedFloors=hasCurrent?estimate?.floors:known?.floors;
  const layers:MapLayer[]=focusedTower&&highlightedFloors?.length?[{tower:focusedTower,floors:highlightedFloors,kind:hasCurrent?'current':'last'}]:[];
  const openCases=snapshot?.cases.filter(c=>!c.acknowledged_at)??[];
  const activeRun=snapshot?.run?.status==='running';
  const resolved=snapshot?.cases.filter(c=>c.workflow_status==='resolved')??[];
  async function recordOutcome(c:Case){
    const action=c.workflow_status==='resolved'?'reopen':'resolve';
    const payload={action,case_id:c.id,outcome:action==='resolve'?outcome:null,note:note.trim()};
    const key=JSON.stringify(payload);
    if(pendingOperation.current?.key!==key)pendingOperation.current={key,id:crypto.randomUUID()};
    setBusy(true);setError(null);
    try{
      const response=await fetch('/api/shenzhen/pipeline',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({...payload,operation_id:pendingOperation.current.id})});
      if(!response.ok)throw new Error(response.status===409?'This case changed. Refresh its status before trying again.':'Could not save the outcome. Your note is retained for retry.');
      pendingOperation.current=null;setEditing(null);setNote('');setRefresh(v=>v+1);
    }catch(e){setError(e instanceof Error?e.message:'Could not save outcome.');}
    finally{setBusy(false);}
  }
  function exportLog(){
    if(!snapshot)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify({exported_at:new Date().toISOString(),scope:'Synthetic exercise only; operator outcomes are manually recorded',...snapshot},null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='firemask-incident-log.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function control(action:'start'|'stop'|'ack',caseId?:string){
    setBusy(true);setError(null);
    try{
      const response=await fetch('/api/shenzhen/pipeline',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify(action==='ack'?{action,case_id:caseId}:{action,scenario})});
      if(!response.ok)throw new Error('Cloud action failed. Please retry.');
      if(action==='start')setSelected(null);
      setRefresh(v=>v+1);
    }catch(e){setError(e instanceof Error?e.message:'Action failed.');}
    finally{setBusy(false);}
  }
  return <div className="cloud-pipeline">
    <section className="cp-heading" aria-label="Cloud stream controls">
      <div><p><Cloud size={16}/> AUTOMATIC CLOUD PIPELINE · SIMULATION</p><h2>Mask readings → cloud → map</h2>
        <span>The server sends readings, analyzes them and stores SOS cases. This page follows the saved results.</span></div>
      <div className="cp-controls"><label>Cloud scenario<select aria-label="Cloud scenario" value={scenario} onChange={e=>setScenario(e.target.value)}>
        <option value="dropout">GPS loss during SOS</option><option value="clear">Stable location + SOS</option><option value="ambiguous">Two possible towers</option>
        <option value="quality">Data collection problems + SOS</option>
      </select></label><button disabled={!snapshot?.can_write||busy} onClick={()=>void control('start')}><Radio size={15}/>{activeRun?'Start a new stream':'Start cloud stream'}</button>
        <button className="cp-secondary" disabled={!activeRun||!snapshot?.can_write||busy} onClick={()=>void control('stop')}><Square size={13}/> Stop</button></div>
    </section>
    <div className="cp-connection" role="status"><span className={error?'cp-dot is-warning':'cp-dot'}/>
      {error??(!snapshot?'Connecting to Supabase…':activeRun?'Cloud sender running · page can be closed':snapshot.run?'Stream '+snapshot.run.status:'Ready to start a cloud stream')}
      {snapshot&&<small>Refresh every 2 s · last sync {lastSuccess.current?Math.max(0,Math.floor((now-lastSuccess.current)/1000))+' s ago':'—'}</small>}
    </div>
    {snapshot?.run?.last_error&&<p className="cp-error" role="alert">The sender will retry its saved packet. {snapshot.run.last_error}</p>}
    <section className="cp-stats" aria-label="Cloud results">
      <div><span>Current building</span><strong>{tower(current?.current.building_id)}</strong><small>{current?.device_id??'No accepted report yet'}</small></div>
      <div data-tone={current?.current.estimate.floors.length?'current':'last'}><span>Current possible floors</span><strong>{floors(current?.current.estimate.floors??[])}</strong>
        <small>{current?.current.estimate.reason??(current?'Synthetic model estimate':'Waiting for analysis')}</small></div>
      <div data-tone="sos"><span>Unacknowledged SOS</span><strong>{openCases.length}</strong><small>{resolved.length} resolved by operator · {snapshot?.cases.length??0} persistent cases</small></div>
      <div><span>Reports analyzed</span><strong>{snapshot?.queue.done??0}</strong><small>{snapshot?.queue.queued??0} queued · {snapshot?.queue.processing??0} processing · {snapshot?.queue.dead??0} failed</small></div>
    </section>
    {quality&&<a className="cp-quality-banner" href="#cloud-quality" data-review={quality.recent_status==='review'}>
      <AlertTriangle size={15}/>{quality.recent_status==='review'?'Data review recommended':'Data checks available'}
      <span>{quality.recent_findings.length} recent notices · inspect evidence and suggested checks</span></a>}
    <div className="cp-workspace"><section aria-label="Cloud-driven 3D map">
      <TwinMap result={null} likely={hasCurrent?evidence?.current.likely_floor??null:null} layers={layers}
        highlight={focusedTower?{tower:focusedTower,floors:highlightedFloors??[],stale:!hasCurrent,
          description:(selectedCase?'SOS-time evidence':'Following cloud results')+' · '+(hasCurrent?'Current estimate':'Last known floor')}:undefined}/>
      <p className="cp-map-note">Teal = estimated current floors · Amber = last known floors. Real Futian footprints; fictional tower profiles.</p>
    </section><aside className="cp-evidence" aria-label="Cloud analysis evidence">
      <div className="cp-evidence-title"><Database size={17}/><h3>{selectedCase?'Evidence at SOS':'Latest saved analysis'}</h3></div>
      {selectedCase&&<button className="cp-follow" onClick={()=>setSelected(null)}>Follow current device</button>}
      <dl><dt>Device / sequence</dt><dd>{evidence?evidence.device_id+' / '+evidence.seq:'Waiting for a report'}</dd>
        <dt>{selectedCase?'Building at SOS':'Current building evidence'}</dt><dd>{evidence?.current.candidates.length?evidence.current.candidates.map(tower).join(' / '):'Unknown'}</dd>
        <dt>{selectedCase?'Possible floors at SOS':'Current possible floors'}</dt><dd>{floors(estimate?.floors??[])}</dd>
        <dt>Last known floor</dt><dd>{known?tower(known.building_id)+' · '+floors(known.floors):'No earlier floor evidence'}</dd>
        {known&&<><dt>Last known observation</dt><dd>{stamp(known.sample_time)} · {Math.max(0,Math.floor((now-Date.parse(known.sample_time))/1000))} s old</dd></>}
        <dt>Captured / received</dt><dd>{stamp(evidence?.sample_time)} / {stamp(evidence?.received_at)}</dd>
        <dt>Model / baseline</dt><dd>{evidence?.model_version??'—'}<br/>{floors(evidence?.current.baseline.floors??[])} using median</dd>
        <dt>Mask readings</dt><dd>{evidence?.observations.map(o=><span key={o.channel} className="cp-observation">{o.channel}: {o.value===null?'Unavailable':o.value+' '+o.unit}</span>)??'—'}</dd>
      </dl>
      <p className="cp-note">A floor range is an estimate. SOS stays open through location loss. No motion or mask position confirms evacuation.</p>
    </aside></div>
    <section className="cp-quality" id="cloud-quality" aria-label="Data quality analysis"><div className="cp-evidence-title"><AlertTriangle size={18}/><h3>Data quality and analysis</h3></div>
      {!quality?<p>No diagnostic result is saved for this earlier reading. Start a new cloud stream to run the checks.</p>:<>
        <p>Saved packet {evidence?.seq} · {quality.current_status==='review'?'Review current reading':quality.current_status==='notice'?'Collection notices':'No current review flags'} · baseline {quality.baseline_status==='collecting'?'collecting':quality.baseline_samples+' earlier samples'}.</p>
        <p className="cp-note">Floor estimates use the learned Floor Lab model. These data checks use documented rules and robust statistics. A flag requests review; it does not prove a sensor fault or a fire. Original readings are retained.</p>
        {quality.recent_findings.length===0?<p>No recent diagnostic flags. This does not establish sensor accuracy.</p>:quality.recent_findings.map(f=><details className="cp-quality-item" data-severity={f.severity} key={f.code+':'+f.channel}>
          <summary><span>{f.severity==='warning'?'Review':'Notice'} · {f.message}</span><small>Packet {f.sample_seq} · {stamp(f.sample_time)}</small></summary>
          <p>{f.recommendation}</p><dl>{Object.entries(f.evidence).map(([key,value])=><div key={key}><dt>{key.replaceAll('_',' ')}</dt><dd>{typeof value==='string'?value:JSON.stringify(value)}</dd></div>)}</dl>
        </details>)}
      </>}
    </section>
    <section className="cp-cases" aria-label="Automatic SOS cases"><div className="cp-evidence-title"><BellRing size={18}/><h3>Cloud SOS cases</h3>
      <button className="cp-export" disabled={!snapshot} onClick={exportLog}><Download size={13}/> Download incident log</button></div>
      <p>Received → acknowledged → operator outcome. Exit confirmation is a recorded observation, separate from mask motion or AI location.</p>
      {!snapshot?.cases.length&&<p>No SOS received yet. Each scenario sends its SOS automatically after several samples.</p>}
      {snapshot?.cases.map(c=><article key={c.id} className={selected===c.id?'is-selected':''}>
        <button className="cp-case-select" aria-pressed={selected===c.id} onClick={()=>setSelected(c.id)}><BellRing size={17}/><span><strong>Test SOS · {c.device_id}</strong>
          <small>{stamp(c.occurred_at)} · {c.analysis?floors(c.analysis.current.estimate.floors):'Analysis pending'} at SOS</small></span></button>
        {c.workflow_status==='resolved'?<span className="cp-ack"><Check size={15}/> Resolved · {c.outcome?.replaceAll('_',' ')} {stamp(c.resolved_at)}</span>:c.acknowledged_at?<span className="cp-ack"><Check size={15}/> Acknowledged {stamp(c.acknowledged_at)}</span>:
          <button disabled={!snapshot.can_write||busy} onClick={()=>void control('ack',c.id)}>Acknowledge SOS {c.id}</button>}
        {c.acknowledged_at&&<button disabled={!snapshot.can_write||busy} onClick={()=>{setEditing(editing===c.id?null:c.id);setNote('');}}>
          {c.workflow_status==='resolved'?'Reopen case ':'Record outcome '}{c.id}</button>}
        {editing===c.id&&<form className="cp-outcome" aria-label={'Case outcome '+c.id} onSubmit={e=>{e.preventDefault();void recordOutcome(c);}}>
          {c.workflow_status!=='resolved'&&<label>Observed outcome<select aria-label={'Outcome '+c.id} value={outcome} onChange={e=>setOutcome(e.target.value)}>
            <option value="test_completed">Simulation test completed</option><option value="exit_confirmed">Exit confirmed by operator</option><option value="assistance_completed">Assistance completed by operator</option>
          </select></label>}
          <label>{c.workflow_status==='resolved'?'Reason for reopening':'Evidence / observation'}<textarea aria-label={'Evidence '+c.id} required minLength={8} maxLength={500} value={note} onChange={e=>setNote(e.target.value)} placeholder="Record what was observed, by whom, and when."/></label>
          <button disabled={busy||note.trim().length<8}>{c.workflow_status==='resolved'?'Save reopening':'Save outcome'} {c.id}</button>
        </form>}
        <details className="cp-timeline"><summary>Case {c.id} · {c.workflow_status??(c.acknowledged_at?'acknowledged':'open')} · activity log</summary>
          <ol>{c.timeline?.map((event,i)=><li key={i}><strong>{event.action.replaceAll('_',' ')} · {stamp(event.at)}</strong><span>{event.note}</span><small>{event.actor}</small></li>)}</ol>
        </details>
      </article>)}
    </section>
    <LearningPanel result={evidence}/>
    <p className="cp-note">Streams are bounded to 21–29 samples and expire after five minutes if interrupted. The scheduler retries queued work independently of this page. No factory mask or emergency-service feed is connected.</p>
  </div>;
}
