'use client';

import {useState} from 'react';
import type {Connection,ConnectionBlock,ConnectionEdit,ReviewStatus} from './types';

const kinds=[['stairs','Stair flights'],['door','Doors'],['corridor','Corridors'],['exit','Exits'],['outdoor','Outdoor paths']];
const labels:Record<ReviewStatus,string>={pending:'Pending review',reviewed:'Reviewed locally',correction:'Needs correction'};
export function connectionName(edge:Connection,edit?:ConnectionEdit){
 return (edit?.label||edge.label)+' · '+(edge.floors[0]===edge.floors[1]?edge.floors[0]:edge.floors.join(' → '));
}

function ReviewForm({edge,value,save}:{edge:Connection;value?:ConnectionEdit;save:(value:ConnectionEdit|null)=>void}){
 const [draft,setDraft]=useState<ConnectionEdit>(value??{label:edge.label,sheet:edge.document,revision:edge.revision,note:'',status:'pending'});
 return <form className="vr-review-form" onSubmit={e=>{e.preventDefault();save(draft);}}>
  <div className="vr-review-fields">
   <label>Connection label<input required maxLength={90} value={draft.label} onChange={e=>setDraft({...draft,label:e.target.value})}/></label>
   <label>Review status<select value={draft.status} onChange={e=>setDraft({...draft,status:e.target.value as ReviewStatus})}>
    {Object.entries(labels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
   </select></label>
   <label>Drawing / sheet<input maxLength={120} value={draft.sheet} onChange={e=>setDraft({...draft,sheet:e.target.value})}/></label>
   <label>Drawing revision<input maxLength={90} value={draft.revision} onChange={e=>setDraft({...draft,revision:e.target.value})}/></label>
  </div>
  <label>Review note<textarea rows={2} maxLength={500} value={draft.note} onChange={e=>setDraft({...draft,note:e.target.value})}/></label>
  <div className="vr-review-actions">
   <button className="vr-btn" type="submit">Save review</button>
   {value&&<button className="vr-btn" type="button" onClick={()=>save(null)}>Restore source record</button>}
  </div>
 </form>;
}

export function ConnectionReview({edges,edge,edits,reviewMode,setReviewMode,select,blocked,blocker,toggle,save,message}:{
 edges:Connection[];edge:Connection;edits:Record<string,ConnectionEdit>;reviewMode:string;setReviewMode:(mode:'exercise'|'documented')=>void;
 select:(id:string)=>void;blocked:boolean;blocker?:ConnectionBlock;toggle:()=>void;save:(value:ConnectionEdit|null)=>void;message:string;
}){
 const edit=edits[edge.id];
 const excluded=edit?.status==='correction'||(reviewMode==='documented'&&edge.confidence==='exercise');
 return <section className="vr-inspector vr-control" aria-labelledby="vr-review-title">
  <div className="vr-review-head">
   <div><h2 id="vr-review-title">Route review</h2><p>Click a map marker or choose a connection.</p></div>
   <label>Route mode<select value={reviewMode} onChange={e=>setReviewMode(e.target.value as 'exercise'|'documented')}>
    <option value="exercise">Exercise</option><option value="documented">Drawing-supported only</option>
   </select></label>
  </div>
  <label className="vr-connection-select">Connection<select value={edge.id} onChange={e=>select(e.target.value)}>
   {kinds.map(([kind,label])=>{
    const options=edges.filter(item=>item.kind===kind);
    return options.length>0&&<optgroup key={kind} label={label}>{options.map(item=>
     <option key={item.id} value={item.id}>{connectionName(item,edits[item.id])}</option>)}</optgroup>;
   })}
  </select></label>
  <div className="vr-connection-record" data-connection={edge.id}>
   <div className="vr-review-subhead">
    <strong>{connectionName(edge,edit)}</strong>
    <span className={'vr-evidence '+edge.confidence}>{edge.confidence==='drawing'?'Drawing trace':'Exercise connection'}</span>
   </div>
   <p className="vr-connects">{edge.from} <span aria-hidden="true">→</span> {edge.to}</p>
   <p>{edge.basis}</p>
   <dl><div><dt>Drawing</dt><dd><a href={edge.source} target="_blank" rel="noreferrer">{edit?.sheet||edge.document}</a></dd></div>
    <div><dt>Revision</dt><dd>{edit?.revision||edge.revision}</dd></div>
    <div><dt>Review</dt><dd>{labels[edit?.status??'pending']}</dd></div></dl>
   {edit?.note&&<p className="vr-review-note">{edit.note}</p>}
   <div className="vr-review-actions">
    <button className="vr-btn vr-block" onClick={toggle} aria-pressed={blocked}>{blocked?'Reopen connection':'Block connection'}</button>
    {(blocker||excluded)&&<span className="vr-block-caption">{blocker?.reason??(edit?.status==='correction'?'Needs correction':'Exercise edge excluded in this mode')}</span>}
   </div>
  </div>
  <details className="vr-review-details" key={edge.id}><summary>Edit evidence record</summary>
   <ReviewForm key={JSON.stringify(edit)} edge={edge} value={edit} save={save}/>
  </details>
  <p className="vr-review-message" role="status">{message}</p>
 </section>;
}
