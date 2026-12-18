"use client";
import {useEffect,useRef,useState} from 'react';
import {Radio,TriangleAlert} from 'lucide-react';
type Props={building:any;buildings:any[];canWrite:boolean;onSelect:(id:string)=>void;onPrediction:(p:any)=>void;onRecorded:()=>void};
const levels=(r:any)=>r?.state==='estimated'?(r.candidate_labels.length?'Possible labels '+r.candidate_labels.join(' / '):'Approximate storey indices '+r.candidate_storeys.join(' / ')):'Unknown';
export function FloorPrediction({building:b,buildings,canWrite,onSelect,onPrediction,onRecorded}:Props){
 const [scenario,setScenario]=useState('consistent'),[height,setHeight]=useState(10),[uncertainty,setUncertainty]=useState(1),[referenceOffset,setReferenceOffset]=useState(.2);
 const [result,setResult]=useState<any>(null),[error,setError]=useState(''),[pending,setPending]=useState(false),[saving,setSaving]=useState(false),[caseId,setCaseId]=useState('');
 const previous=useRef<any>(null),callback=useRef(onPrediction),recordRequest=useRef<any>(null),requestSerial=useRef(0);callback.current=onPrediction;
 const p=b?.planning_prediction,profileKey=JSON.stringify([b?.id,b?.levels,b?.height_m,b?.floor_profile,b?.profile_uncertainty_m,b?.floor_status,b?.height_conflict,b?.height_count_conflict]);
 const [tick,setTick]=useState(0);
 useEffect(()=>{const t=setInterval(()=>setTick(t=>t+1),5000);return()=>clearInterval(t);},[]);
 useEffect(()=>{setHeight(Math.max(1,Number(((b?.height_m??30)*.3).toFixed(1))));setScenario('consistent');setResult(null);previous.current=null;recordRequest.current=null;setCaseId('');setError('');callback.current(null);},[b?.id]);
 function evidence(sos=false){const at=Date.now()-(scenario==='stale'?20000:0);return {source_mode:'simulation',device_id:'SIM-MASK-01',sample_time:new Date(at).toISOString(),reference_time:new Date(at).toISOString(),
  gps_state:scenario==='gps_loss'?'lost':scenario==='ambiguous'?'ambiguous':'available',calibrated:scenario!=='uncalibrated',datum:'entry_relative_m',sos,
  height_m:height,uncertainty_m:scenario==='wide'?Math.max(30,uncertainty):uncertainty,
  reference_height_m:scenario==='missing_reference'?null:height+(scenario==='conflict'?8:referenceOffset),reference_uncertainty_m:scenario==='missing_reference'?null:1};}
 useEffect(()=>{
  if(!b||!canWrite)return;const abort=new AbortController(),serial=++requestSerial.current;setPending(true);
  const t=setTimeout(()=>{void (async()=>{try{const r=await fetch('/api/operations/prediction',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'evaluate',building_id:b.id,evidence:evidence()}),signal:abort.signal});const d=await r.json() as any;if(!r.ok)throw Error(d.error);if(abort.signal.aborted||serial!==requestSerial.current)return;
   const a=d.analysis;if(a.state==='estimated')previous.current=a;setResult(a);callback.current({...a,last_example:a.state==='unknown'?previous.current:null});setError('');
  }catch(e){if(!abort.signal.aborted){setError(e instanceof Error?e.message:'Prediction unavailable');setResult(null);callback.current(null);}}finally{if(!abort.signal.aborted)setPending(false);}})();},350);
  return()=>{clearTimeout(t);abort.abort();};
 },[profileKey,canWrite,scenario,height,uncertainty,referenceOffset,tick]);
 useEffect(()=>{recordRequest.current=null;setCaseId('');},[profileKey,scenario,height,uncertainty,referenceOffset]);
 async function record(){if(!b)return;setSaving(true);setError('');if(!recordRequest.current)recordRequest.current={action:'record_sos',id:crypto.randomUUID(),building_id:b.id,evidence:evidence(true)};
  try{const r=await fetch('/api/operations/prediction',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(recordRequest.current)}),d=await r.json() as any;if(!r.ok)throw Error(d.error);setCaseId(d.incident.id);onRecorded();}catch(e){setError(e instanceof Error?e.message:'Unable to record SOS');}finally{setSaving(false);}}
 const compatible=buildings.find(x=>x.levels&&x.levels<=20&&x.height_m&&!x.height_conflict&&!x.height_count_conflict);
 return <section className="fp-predictions" aria-label="Building and mask floor predictions"><div className="fp-section-title"><div><p className="fp-eyebrow">Two predictions · two different quantities</p><h2>Building storeys & mask level</h2></div><span className="fp-badge">Research / simulation only</span></div>
 <p>Reported counts remain separate from AI estimates. Mask readings below are generated for an operator-selected building; no physical device, verified GPS match or rescue location is being claimed.</p>
 <label>Selected building<select aria-label="Prediction building" value={b?.id??''} onChange={e=>onSelect(e.target.value)}>{buildings.map(x=><option key={x.id} value={x.id}>{x.name} · {x.id}</option>)}</select></label>
 <div className="fp-prediction-grid"><article className="fp-count-prediction"><h3>Building storey-count prediction</h3><dl><dt>Source-reported count</dt><dd>{b?.levels?`${b.levels} storeys`:'Unavailable'}</dd><dt>AI planning estimate</dt><dd className="fp-prediction-number">{p?.state==='experimental'?`≈ ${p.estimated_storeys} storeys`:'Withheld'}</dd></dl>
 {p?.state==='experimental'?<><p>Research interval: <strong>{p.range.min}–{p.range.max} storeys</strong></p><small>Count of storeys in the building; this is not the floor a person occupies.</small></>:<p>{p?.reason??'Select a building to inspect its prediction.'}</p>}
 <p className="fp-caution">Experimental model: 35/39 held-out source counts covered, with 22.8 candidate storeys on average. Failed its 90% release gate. Operational inferred counts remain Unknown.</p>
 <details><summary>What the model uses</summary><p>Published AI height, footprint area, perimeter and compactness. Counts, names and location IDs are excluded as predictive features. No per-building probability is asserted.</p><pre>{JSON.stringify(p,null,2)}</pre></details></article>
 <article><h3><Radio size={17}/> Simulated person / mask inputs</h3><label>Scenario<select aria-label="Mask prediction scenario" value={scenario} onChange={e=>setScenario(e.target.value)}><option value="consistent">Consistent simulated readings</option><option value="gps_loss">GPS loss</option><option value="ambiguous">Ambiguous building fix</option><option value="conflict">Height channels disagree by 8 m</option><option value="wide">Wide height uncertainty</option><option value="stale">Stale reading</option><option value="uncalibrated">No entry calibration</option><option value="missing_reference">Missing separate height reference</option></select></label>
 <label>Height above entry · m<input aria-label="Simulated height above entry" type="number" min="0" max="1000" step="0.1" value={height} onChange={e=>setHeight(Number(e.target.value))}/></label>
 <label>Declared height uncertainty · ±m<input aria-label="Simulated vertical uncertainty" type="number" min="0" max="100" step="0.1" value={uncertainty} onChange={e=>setUncertainty(Number(e.target.value))}/></label>
 <label>Separate simulated reference offset · m<input aria-label="Simulated reference offset" type="number" min="-100" max="100" step="0.1" value={referenceOffset} onChange={e=>setReferenceOffset(Number(e.target.value))}/></label>
 <small>Calibration and the reference channel are scenario assumptions, not evidence of physical independence. New simulated samples are generated every five seconds while this panel is open.</small>
 {compatible&&compatible.id!==b?.id&&<button onClick={()=>onSelect(compatible.id)}>Use a building with compatible reported data</button>}</article>
 <article className="fp-mask-prediction" aria-live="polite"><h3>Current simulated level</h3><strong className="fp-prediction-number">{result?levels(result):pending?'Analyzing…':'Unknown'}</strong><p>{result?.reason??(canWrite?'Waiting for analysis.':'Operator access is required to generate simulation samples.')}</p>{result?.sample_time&&<small>Sample {new Date(result.sample_time).toLocaleTimeString('en-GB',{timeZone:'Asia/Shanghai'})} · Shenzhen time{pending?' · updating':''}</small>}{result?.profile_method&&<p>{result.profile_method}</p>}
 {result?.candidate_labels?.length>0&&<small>Labels came from an uploaded profile. Their correctness has not been independently established.</small>}
 {result?.state==='unknown'&&previous.current&&<p className="fp-previous"><strong>Previous illustrated range:</strong> {levels(previous.current)}. This is historical simulation evidence, not a current position.</p>}
 {error&&<p role="alert" className="fp-error">{error}</p>}
 <button disabled={!canWrite||saving||!!caseId} onClick={()=>void record()}>{saving?'Recording…':caseId?'Simulated SOS recorded':'Record simulated SOS'}</button>
 <small>SOS can be recorded with an Unknown floor. It creates a labeled simulation in the same incident log, with server-recomputed evidence and public-source context.</small>
 {caseId&&<p role="status">Case {caseId.slice(0,8)} saved. Return to Map & incident log to follow its acknowledgement and outcome.</p>}
 <details><summary>How to improve the floor evidence</summary><p>Upload a referenced floor profile with explicit labels and entry-relative bottom/top elevations. Without one, the calculation uses a uniform-storey hypothesis and ±20% height sensitivity; those assumptions are not verified floor geometry.</p></details></article></div>
 <p className="fp-caution"><TriangleAlert size={16}/> Building-count predictions do not establish wearer location. Height-based storey indices do not establish actual numbered floor labels. No output on this panel is approved for rescue decisions.</p>
 </section>;
}
