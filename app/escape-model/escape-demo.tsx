"use client";
import {useEffect,useMemo,useRef,useState} from 'react';
import house from '../../public/models/escape/kit-house.json';
import office from '../../public/models/escape/kit-office.json';
import hazards from '../../public/models/escape/szcec-fire-scenarios.json';
import {convention,checkConventionRegistration,hazardBlockedEdges,venuePoint} from '../../lib/operations/convention-escape.mjs';
import venueSources from '../../public/models/escape/szcec-hall-3.json';
import {escapeRoute,routePrompts} from '../../lib/operations/escape-route.mjs';
import './escape-demo.css';

const models={venue:convention,house,office};
type ModelKey=keyof typeof models;
const publishedChoices=[
 {label:'West Gate 10',edges:['hall-west-door','west-10']},
 {label:'North Gate 1',edges:['hall-north-door','north-1']}
];
const title={venue:'Convention Center · Hall 3',house:'KIT two-storey house',office:'KIT five-storey office'};
const pathFor=(key:ModelKey)=>'/models/kit-'+key+'/';
const floorStarting=(model:typeof models[ModelKey])=>model.rooms.find(r=>r.id===model.start)!.storey;
const stepName=(edge:{kind:string;label:string})=>edge.kind==='stairs'?'Staircase · '+edge.label:edge.label;

export function EscapeDemo({embedded,voiceClips}:{embedded?:Record<string,string>;voiceClips?:Record<string,string>}){
 const [key,setKey]=useState<ModelKey>('venue');
 const model=models[key];
 const [floorId,setFloor]=useState(floorStarting(convention)),[start,setStart]=useState(convention.start);
 const [blocked,setBlocked]=useState<string[]>([]),[status,setStatus]=useState('loading');
 const [hazardId,setHazard]=useState('clear');
 const [fix,setFix]=useState(true),[audioStatus,setAudioStatus]=useState('');
 const playing=useRef<HTMLAudioElement|null>(null);
 const host=useRef<HTMLDivElement>(null),viewer=useRef<any>(null),updateOverlay=useRef<any>(null);
 const floor=model.storeys.find(f=>f.id===floorId)??model.storeys[0];
 const hazard=key==='venue'?(hazards.find(s=>s.id===hazardId)??hazards[0]):hazards[0];
 const dueToFire=useMemo(()=>hazardBlockedEdges(hazard.rect),[hazard]);
 const unavailable=useMemo(()=>[...new Set([...blocked,...dueToFire])],[blocked,dueToFire]);
 const volume=useMemo(()=>{
  if(!hazard.rect)return null;
  const [x1,y1,x2,y2]=hazard.rect;
  return [venuePoint([x1,y1]),venuePoint([x2,y2])];
 },[hazard]);
 const route=useMemo(()=>fix?escapeRoute(model,start,unavailable):null,[model,start,unavailable,fix]);
 const initial=useMemo(()=>escapeRoute(model,start),[model,start]);
 const prompts=routePrompts(model,route);
 useEffect(()=>{
  let alive=true;setStatus('loading');
  void Promise.all([import('../shenzhen/office-viewer.mjs'),import('./overlay.mjs'),key==='venue'?import('./venue-geometry.mjs'):null]).then(([v,o,g])=>{
   if(!alive||!host.current)return;
   updateOverlay.current=o.escapeOverlay;
   try{viewer.current=v.officeViewer(host.current,(next:string)=>{if(alive)setStatus(next);},pathFor(key),embedded?.[key],g?.venueArchitecture);}
   catch{setStatus('failed');}
  }).catch(()=>{if(alive)setStatus('failed');});
  return()=>{alive=false;viewer.current?.dispose();viewer.current=null;window.speechSynthesis?.cancel();playing.current?.pause();};
 },[key,embedded]);
 useEffect(()=>{
  if(status!=='ready'||!viewer.current||!updateOverlay.current)return;
  const higher=model.storeys[model.storeys.indexOf(floor)+1];
  viewer.current.update(key==='venue'?8:higher?Math.min(floor.z+1.5,higher.z-.1):floor.z+1.5,null);
  viewer.current.replaceOverlay(updateOverlay.current(model,floor,route,unavailable,fix?start:null,volume));
 },[status,model,floor,route,unavailable,start,fix,key,volume]);
 useEffect(()=>{window.speechSynthesis?.cancel();playing.current?.pause();playing.current=null;setAudioStatus('');},[key,start,fix,unavailable]);
 function select(next:ModelKey){
  setKey(next);setBlocked([]);setHazard('clear');setFix(true);setStart(models[next].start);setFloor(floorStarting(models[next]));
 }
 function changeRoom(id:number){
  setStart(id);setFloor(model.rooms.find(r=>r.id===id)!.storey);
 }
 function speak(){
  if(key==='venue'){
   playing.current?.pause();
   const clip=!fix?'unknown':route?.exit.id||'blocked';
   const player=new Audio(voiceClips?.[clip]??'/models/escape/szcec-voice/'+clip+'.m4a');
   playing.current=player;
   player.onended=()=>{if(playing.current===player)setAudioStatus('Voice preview finished.');};
   setAudioStatus('Playing the simulated voice prompts.');
   void player.play().catch(()=>{if(playing.current===player)setAudioStatus('Audio playback failed. Read the prompts below.');});
   return;
  }
  if(!window.speechSynthesis){setAudioStatus('Speech playback unavailable in this browser.');return;}
  window.speechSynthesis.cancel();
  const text=route?prompts.join(' '):fix?'No reviewed exit route in this scenario.':'Location uncertain. Turn instructions paused.';
  const prompt=new SpeechSynthesisUtterance('Simulation. '+text);
  prompt.lang='en-US';prompt.rate=.92;
  prompt.onerror=()=>setAudioStatus('Speech playback unavailable. The prompt text is shown below.');
  prompt.onend=()=>setAudioStatus('Voice preview finished.');
  setAudioStatus('Playing the simulated voice prompts.');
  window.speechSynthesis.speak(prompt);
 }
 const closures=model.edges.filter(e=>e.kind==='stairs'||e.kind==='exit');
 const visibleRooms=model.rooms.filter(r=>r.storey===floor.id&&(key!=='venue'||r.id===model.start));
 return <section className="escape-demo" aria-label="3D evacuation model">
  <header className="escape-header"><p>Firemask · Evacuation simulation</p><h1>From floor plan to escape route</h1>
  <p>Mark where the simulated fire is. Firemask checks the published escape paths and voices the eligible route.</p></header>
  <div className="escape-body">
   <div className="escape-main">
    <div className="escape-controls">
     <label>Building<select aria-label="Building" value={key} onChange={e=>select(e.target.value as ModelKey)}>{Object.entries(title).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
     <label>View floor<select value={floor.id} onChange={e=>setFloor(Number(e.target.value))}>{model.storeys.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
    </div>
    <div className="escape-view" data-view={status} ref={host} aria-label="Interactive 3D building cutaway">
     {status!=='ready'&&<p>{status==='failed'?'3D view unavailable. The floor, connector and route controls still work.':'Loading 3D geometry…'}</p>}
    </div>
    <div className="escape-key"><span><i style={{background:'#66aaff'}}/>Starting room</span><span><i style={{background:'#55e8bf'}}/>Route</span><span><i style={{background:'#ff7759'}}/>{key==='venue'?'Danger area / blocked':'Blocked'}</span><span><i style={{background:'#ffe094'}}/>Exercise exit</span></div>
    <details className="escape-source"><summary>Source model and routing review</summary>
     {key==='venue'?<>
      <p>The venue's 1F plan supplies the walls and two doorway locations. The personnel diagram supplies the two routes. Five landmarks held out of the sheet alignment differed by at most {Math.max(...checkConventionRegistration()).toFixed(1)} pixels on the published drawing. Wall heights and walking paths are illustrative.</p>
      <p><a href={venueSources.floorPlan.url}>Venue floor plan</a> · <a href={venueSources.personnelMap.url}>Personnel escape drawing</a> · <a href={venueSources.safetyMap.url}>Fire-safety drawing</a></p>
     </>:<><p>{model.author}. {model.storeys.length} storeys, {model.rooms.length} spaces, {model.doors.length} doors, and {model.stairs.length} stairs from the IFC. {model.unlinked.length} door connections withheld.</p>
     <p>Door connections use IFC space boundaries. Stair landings and exercise exits were selected for this model. The view highlights the sequence of connected rooms. Door availability is controlled by the exercise.</p>
     <p><a href={model.source}>Original IFC</a> · <a href="https://www.ifcwiki.org/index.php?title=KIT_IFC_Examples">KIT model catalogue</a></p></>}
    </details>
   </div>
   <aside className="escape-panel">
    <label>Simulated start<select value={start} onChange={e=>changeRoom(Number(e.target.value))}>
     {model.storeys.map(f=><optgroup key={f.id} label={f.label}>{model.rooms.filter(r=>r.storey===f.id&&(key!=='venue'||r.id===model.start)).map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</optgroup>)}
    </select></label>
    <label className="escape-check"><input type="checkbox" checked={fix} onChange={e=>setFix(e.target.checked)}/> Room location available</label>
    {key==='venue'&&<label>Reported fire location
     <select aria-label="Reported fire location" value={hazardId} onChange={e=>setHazard(e.target.value)}>
      {hazards.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}
     </select>
    </label>}
    <label>Block a connector<select value="" onChange={e=>{const id=e.target.value;if(id)setBlocked(old=>[...old,id]);}}>
     <option value="">Choose an exit or stair</option>{closures.filter(edge=>!blocked.includes(edge.id)).map(edge=><option key={edge.id} value={edge.id}>{stepName(edge)}</option>)}
    </select></label>
    {blocked.length>0&&<div className="escape-blocks">{blocked.map(id=><button key={id} type="button" onClick={()=>setBlocked(old=>old.filter(edge=>edge!==id))}>Reopen {stepName(closures.find(e=>e.id===id)!)}</button>)}</div>}
    <div className={'escape-result '+(route?'':'is-unavailable')} aria-live="polite">
     <p>SOS active · Simulation</p><h2>{!fix?'Location uncertain':route?route.exit.label:'No reviewed route available'}</h2>
     {route?<p>{route.edges.length} connections · {initial?.exit.id!==route.exit.id?'Rerouted to an alternate exit':key==='venue'?'Selected exercise route':'Fewest available connections'}</p>:<p>{fix?(key==='venue'?'Both published paths are unavailable in this scenario.':'The model has no continuous reviewed path to an open exit in this scenario.'):'Turn instructions paused until location is available.'}</p>}
    </div>
    {key==='venue'&&<section className="escape-path-check" aria-label="Published route checks">
     <h3>Published route checks</h3>
     {publishedChoices.map(path=>{
      const danger=path.edges.some(id=>dueToFire.includes(id));
      const closed=path.edges.some(id=>blocked.includes(id));
      return <div key={path.label} data-blocked={danger||closed}><b>{path.label}</b><span>
       {danger?'Crosses marked danger area':closed?'Closed for this exercise':'Avoids marked danger area'}
      </span></div>;
     })}
    </section>}
    <button type="button" className="escape-voice" onClick={speak}>Play mask voice preview</button>
    {audioStatus&&<p role="status" className="escape-audio">{audioStatus}</p>}
    {prompts.length>0&&<ol className="escape-steps">{prompts.map((prompt:string,index:number)=><li key={route!.edges[index].id}>{prompt}</li>)}</ol>}
    <details className="escape-source"><summary>Rooms on {floor.label.toLowerCase()}</summary>
     <ul>{visibleRooms.map(r=><li key={r.id}><button type="button" onClick={()=>changeRoom(r.id)}>{r.label}</button></li>)}</ul>
    </details>
   </aside>
  </div>
  <p className="escape-footer">Training model. The exercise does not use a live fire, a live location fix, or a field-verified evacuation plan.</p>
 </section>;
}
