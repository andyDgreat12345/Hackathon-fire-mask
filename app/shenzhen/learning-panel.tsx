"use client";
import {useEffect,useRef,useState} from 'react';
import {BrainCircuit,ClipboardCheck,Download} from 'lucide-react';
import './learning-panel.css';
export type Anomaly={status:string;reason:string;model_version:string;model_scope:string;sample_time:string;score:number|null;threshold:number;unusual:boolean|null;history_samples:number;
  unusual_features:{name:string;value:number;reference_low:number;reference_high:number}[]};
export type Brief={title:string;method:string;facts:{text:string;source:{input_id?:string;device_id:string;stream_id:string;seq:number;sample_time:string}}[];unresolved:string[];suggested_checks:string[]};
type Review={id:string;label:string;note:string;reference:string;hardware_revision:string;training_approved:boolean;origin:string;reviewed_at:string};
type Item={input_id:string;device_id:string;stream_id:string;seq:number;source_mode:string;sample_time:string;firmware_version:string;
  observations:{channel:string;value:number|null;unit:string;state:string}[];analysis:{anomaly?:Anomaly;quality?:{current_status:string};brief?:Brief}|null;latest_review:Review|null;review_history:Review[]};
type Data={can_write:boolean;items:Item[];counts:{reviewed_inputs:number;approved_synthetic:number;approved_physical:number}};
const labels=[['insufficient_evidence','Insufficient evidence'],['normal','Normal variation'],['sensor_warmup','Sensor warm-up'],['sensor_fault','Confirmed sensor fault'],['mapping_error','Mapping / timestamp error'],['transport_delay','Transport delay'],['environmental_change','Environmental change']];
const stamp=(s:string)=>new Date(s).toLocaleTimeString();
const download=(name:string,data:unknown)=>{const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
export function LearningPanel({result}:{result?:{anomaly?:Anomaly;brief?:Brief}|null}){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState<string|null>(null),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0);
 const [pinned,setPinned]=useState<Item|null>(null),[label,setLabel]=useState('insufficient_evidence'),[note,setNote]=useState(''),[reference,setReference]=useState(''),[hardware,setHardware]=useState(''),[approve,setApprove]=useState(false);
 const operation=useRef<{key:string;id:string}|null>(null);
 useEffect(()=>{let active=true,timer:ReturnType<typeof setTimeout>;const controller=new AbortController();
  async function load(){try{const r=await fetch('/api/shenzhen/learning',{cache:'no-store',signal:controller.signal});if(!r.ok)throw new Error('Review queue unavailable.');const next=await r.json() as Data;if(active){setData(next);setError(null);}}
   catch(e){if(active)setError(e instanceof Error?e.message:'Review queue unavailable.');}finally{if(active)timer=setTimeout(()=>void load(),10000);}}
  void load();return()=>{active=false;controller.abort();clearTimeout(timer);};},[refresh]);
 const item=pinned??data?.items[0];const model=result?.anomaly,brief=result?.brief;
 function choose(row:Item){setPinned(row);const r=row.latest_review;setLabel(r?.label??'insufficient_evidence');setNote(r?.note??'');setReference(r?.reference??'');setHardware(r?.hardware_revision??'');setApprove(r?.training_approved??false);operation.current=null;}
 function pin(){if(!pinned&&item)setPinned(item);}
 async function save(e:React.FormEvent){e.preventDefault();if(!item)return;setBusy(true);setError(null);
  const payload={input_id:item.input_id,label,note:note.trim(),reference:reference.trim(),hardware_revision:hardware.trim(),training_approved:approve};
  const key=JSON.stringify(payload);if(operation.current?.key!==key)operation.current={key,id:crypto.randomUUID()};
  try{const r=await fetch('/api/shenzhen/learning',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...payload,operation_id:operation.current.id})});
   if(!r.ok)throw new Error(r.status===422?'Approval needs a reference, hardware revision and a conclusive label.':'Review was not saved. Your draft is retained for retry.');
   const receipt=await r.json() as {review:Review};operation.current=null;setPinned({...item,latest_review:receipt.review});setRefresh(n=>n+1);
  }catch(e){setError(e instanceof Error?e.message:'Review failed.');}finally{setBusy(false);}
 }
 async function exportDataset(){setBusy(true);setError(null);try{let after='0',asOf:string|undefined;const rows:unknown[]=[];
   for(let page=0;page<100;page++){const r=await fetch(`/api/shenzhen/learning?export=1&after=${after}${asOf!==undefined?'&as_of='+asOf:''}`,{cache:'no-store'});if(!r.ok)throw new Error('Dataset export failed.');const next=await r.json() as {as_of_review_id:string;rows:unknown[];has_more:boolean;next_after:string};
    asOf=next.as_of_review_id;rows.push(...next.rows);if(!next.has_more){download('firemask-reviewed-dataset.json',{dataset_version:'mask-reviewed-v1',as_of_review_id:asOf,scope:'Synthetic and physical sources remain explicitly separated per row',rows});return;}
    if(next.next_after===after)throw new Error('Dataset cursor did not advance.');after=next.next_after;}
   throw new Error('Export exceeded the browser page limit.');
  }catch(e){setError(e instanceof Error?e.message:'Export failed.');}finally{setBusy(false);}}
 return <section className="lp-panel" aria-label="Learning and evidence review">
  <div className="cp-evidence-title"><BrainCircuit size={18}/><h3>Learned anomaly model</h3><span className="lp-badge">Synthetic research · shadow mode</span></div>
  {!model?<p>Start a new stream to run the trained anomaly model.</p>:<>
   <div className="lp-model" data-flagged={model.unusual===true}><strong>{model.status==='scored'?(model.unusual?'Unusual pattern for review':'Below the model review threshold'):model.status.replaceAll('_',' ')}</strong>
    <span>Score {model.score===null?'—':model.score.toFixed(3)} · threshold {model.threshold.toFixed(3)} · {model.history_samples} history packets · saved {stamp(model.sample_time)}</span>
    <small>{model.model_version} · {model.reason}</small></div>
   <p className="cp-note">The model scores a data window. This is not a sensor-fault probability or a fire determination. Existing quality rules, floor estimates and SOS handling remain independent.</p>
   {!!model.unusual_features?.length&&<details><summary>Features outside the training reference range</summary><ul>{model.unusual_features.map(f=><li key={f.name}>{f.name.replaceAll('_',' ')}: {f.value.toFixed(3)} (reference {f.reference_low.toFixed(3)}–{f.reference_high.toFixed(3)})</li>)}</ul><p className="cp-note">These differences describe inputs; they do not establish a cause.</p></details>}
  </>}
  {brief&&<details className="lp-brief"><summary>{brief.title} · saved evidence</summary><p className="cp-note">{brief.method}</p>
   <ul>{brief.facts.map((f,i)=><li key={i}><span>{f.text}</span><small>{f.source.device_id} · packet {f.source.seq} · {stamp(f.source.sample_time)}</small></li>)}</ul>
   {brief.suggested_checks.length>0&&<><strong>Suggested checks</strong><ul>{brief.suggested_checks.map(x=><li key={x}>{x}</li>)}</ul></>}
   <ul className="cp-note">{brief.unresolved.map(x=><li key={x}>{x}</li>)}</ul></details>}
  <div className="lp-review-title"><ClipboardCheck size={17}/><h3>Review and label readings</h3><button disabled={!data||busy} onClick={()=>void exportDataset()}><Download size={14}/> Export approved dataset</button></div>
  <p>Review labels are saved with evidence and revision history. Synthetic reviews remain demo data; approving them does not make them physical training data.</p>
  <div className="lp-counts"><span>{data?.counts.reviewed_inputs??0} readings reviewed</span><span>{data?.counts.approved_synthetic??0} synthetic approvals</span><span>{data?.counts.approved_physical??0} physical approvals</span></div>
  {error&&<p className="cp-error" role="alert">{error}</p>}
  <div className="lp-review-grid"><div className="lp-queue" aria-label="Readings to review">
   {!data?.items.length&&<p>No accepted reading is available yet.</p>}
   {data?.items.map(row=><button key={row.input_id} className={item?.input_id===row.input_id?'is-active':''} onClick={()=>choose(row)}>
    <strong>Packet {row.seq} · {row.device_id}</strong><small>{row.source_mode} · {stamp(row.sample_time)} · {row.latest_review?.label.replaceAll('_',' ')??'unreviewed'}</small></button>)}
  </div>{item&&<form className="lp-form" aria-label="Reading review form" onSubmit={e=>void save(e)}>
   <div><strong>Reviewing input {item.input_id} / packet {item.seq}</strong><small>{item.source_mode} · {item.firmware_version}</small></div>
   {pinned&&<button type="button" className="lp-follow" onClick={()=>{setPinned(null);setLabel('insufficient_evidence');setNote('');setReference('');setHardware('');setApprove(false);}}>Follow newest reading</button>}
   <p className="cp-note">{item.observations.map(o=>`${o.channel}: ${o.value===null?o.state:o.value+' '+o.unit}`).join(' · ')}</p>
   <label>Observed label<select aria-label="Observed data label" value={label} onFocus={pin} onChange={e=>setLabel(e.target.value)}>{labels.map(([key,title])=><option key={key} value={key}>{title}</option>)}</select></label>
   <label>Evidence note<textarea aria-label="Review evidence note" required minLength={8} maxLength={1000} value={note} onFocus={pin} onChange={e=>setNote(e.target.value)} placeholder="Describe the observation and how it was checked."/></label>
   <label>Reference capture / calibration ID<input aria-label="Review reference" value={reference} maxLength={500} onFocus={pin} onChange={e=>setReference(e.target.value)}/></label>
   <label>Hardware revision<input aria-label="Review hardware revision" value={hardware} maxLength={100} onFocus={pin} onChange={e=>setHardware(e.target.value)}/></label>
   <label className="lp-approval"><input type="checkbox" checked={approve} onFocus={pin} onChange={e=>setApprove(e.target.checked)}/> Approve this reviewed window for its own source category</label>
   <p className="cp-note">Approval requires a conclusive label, reference and hardware revision. The export includes only scorable, approved windows. Corrections append a new review.</p>
   <button disabled={!data?.can_write||busy||note.trim().length<8||approve&&(label==='insufficient_evidence'||reference.trim().length<8||!hardware.trim())}>Save review for packet {item.seq}</button>
   {item.latest_review&&<small>Latest review {item.latest_review.id} · {item.latest_review.origin.replaceAll('_',' ')} · {stamp(item.latest_review.reviewed_at)}</small>}
   {!!item.review_history?.length&&<details><summary>Recent review history</summary><ul>{item.review_history.map(r=><li key={r.id}>Review {r.id} · {r.label.replaceAll('_',' ')} · {stamp(r.reviewed_at)}<br/>{r.note}</li>)}</ul></details>}
  </form>}</div>
 </section>;
}
