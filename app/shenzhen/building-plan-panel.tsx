"use client";
import {useRef, useState} from 'react';
import {IndoorExample} from './indoor-example';
import {planExamples} from '../../lib/operations/map-floors.mjs';

type Building = {
 id: string; name: string; levels: number|null; floor_status: string;
 user_floor_report?: {levels:number; reference:string; uploaded_at?:string}|null;
};
type Props = {
 building: Building; documents: {id:string; filename:string}[];
 canWrite: boolean; onSelect:(id:string)=>void; onUpload:()=>void; onSaved:()=>Promise<void>;
};
export function BuildingPlanPanel({building, documents, canWrite, onSelect, onUpload, onSaved}:Props) {
 const [count,setCount] = useState('');
 const [reference,setReference] = useState('');
 const [documentId,setDocumentId] = useState('');
 const [attested,setAttested] = useState(false);
 const [busy,setBusy] = useState(false);
 const [message,setMessage] = useState('');
 const submission = useRef<{fingerprint:string; id:string}|null>(null);
 const example = planExamples.find(item=>item.id===building.id);
 async function save(event:React.FormEvent) {
  event.preventDefault();
  if (busy) return;
  setBusy(true); setMessage('');
  const fingerprint=JSON.stringify([building.id,count,reference,documentId]);
  if(submission.current?.fingerprint!==fingerprint) submission.current={fingerprint,id:crypto.randomUUID()};
  try {
   const response=await fetch('/api/operations',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({action:'confirm_storeys',building_id:building.id,levels:Number(count),reference,document_id:documentId||null,attested,request_id:submission.current.id})});
   if(!response.ok) throw Error((await response.json() as {error:string}).error);
   await onSaved(); setAttested(false); setMessage('Your above-ground count has been recorded for this footprint.');
  } catch(error) {setMessage(error instanceof Error?error.message:'Could not record the count.');}
  finally {setBusy(false);}
 }
 return <section className="fp-plan-panel" aria-label="Building plans and user confirmation">
  <h2>Building plans</h2>
  <div className="fp-plan-examples"><span>Explore a Futian example</span>{planExamples.map(item=>
   <button key={item.id} aria-pressed={item.id===building.id} onClick={()=>onSelect(item.id)}>{item.name}</button>)}</div>
  {example&&<article className="fp-plan-reference">{example.venue&&<p><b>Whole venue · {example.venue.above} above ground + {example.venue.below} underground</b><br/><a href={example.venue.url} target="_blank" rel="noreferrer">{example.venue.publisher}</a></p>}<strong>{example.labels.join(' · ')}</strong><p>{example.note}</p>
   <a href={example.url} target="_blank" rel="noreferrer">{example.source}</a>{example.alternative&&<a href={example.alternative} target="_blank" rel="noreferrer">{example.alternateTitle}</a>}</article>}
  <div className="fp-plan-controls"><details><summary>Confirm or correct this building’s floor count</summary>
   <form onSubmit={save}><p>Use the above-ground count for <strong>{building.name}</strong> ({building.id}). Count the ground storey once. For a shared podium or several towers, check which footprint the source covers.</p>
    {building.user_floor_report&&<p>Last user report: {building.user_floor_report.levels} above ground · {building.user_floor_report.reference}</p>}
    <label>Above-ground storeys<input required type="number" min="1" max="300" step="1" value={count} onChange={e=>setCount(e.target.value)}/></label>
    <label>How did you check?<input required maxLength={300} placeholder="For example, lobby directory checked today" value={reference} onChange={e=>setReference(e.target.value)}/></label>
    {documents.length>0&&<label>Supporting PDF<select value={documentId} onChange={e=>setDocumentId(e.target.value)}>
     <option value="">No document selected</option>{documents.map(doc=><option key={doc.id} value={doc.id}>{doc.filename}</option>)}</select></label>}
    <label className="fp-attest"><input type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)}/>I checked the selected building and this count.</label>
    <button disabled={!canWrite||busy||!attested}>{busy?'Saving…':'Save user confirmation'}</button>
    <p role="status">{message}</p></form></details>
   <div><button onClick={onUpload}>Attach a private plan PDF</button>{documents.map(doc=><a key={doc.id} target="_blank" rel="noreferrer" href={'/api/operations?view=document&display=inline&id='+doc.id}>{doc.filename}</a>)}</div>
  </div>
 <IndoorExample/>
 </section>;
}
