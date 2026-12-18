"use client";
import {useEffect,useReducer,useRef,useState} from 'react';
import {locateRoom} from '../../lib/operations/office-location.mjs';
import {exerciseReducer} from '../../lib/operations/room-exercise.mjs';
import {models,floorName,roomName} from '../rooms/models';
import type {BuildingModel,Fix,Room,Trial} from '../rooms/models';
import './room-simulation.css';

function OfficeMesh({fix,cut,folder,embedded}:{fix:Fix;cut:number|null;folder:string;embedded?:string}){
 const host=useRef<HTMLDivElement>(null),viewer=useRef<ReturnType<typeof import('./office-viewer.mjs').officeViewer>|null>(null);
 const latest=useRef({cut,fix});latest.current={cut,fix};
 const [status,setStatus]=useState('loading');
 useEffect(()=>{
  let active=true;
  import('./office-viewer.mjs').then(({officeViewer})=>{
   if(!active||!host.current)return;
   viewer.current=officeViewer(host.current,setStatus,folder,embedded);
   viewer.current.update(latest.current.cut,latest.current.fix);
  }).catch(()=>{if(active)setStatus('failed');});
  return()=>{active=false;viewer.current?.dispose();viewer.current=null;};
 },[folder,embedded]);
 useEffect(()=>{viewer.current?.update(cut,fix);},[cut,fix]);
 return <div className="fm-office-view"><div className="fm-office-canvas" ref={host} data-model-state={status}/><div className="fm-office-caption">{status==='loading'?'Opening 3D geometry…':status==='failed'?'3D unavailable. Use the interactive floor plan.':'Drag to orbit · pinch or scroll to zoom'}</div></div>;
}

export function OfficeExample({embedded,initial3D=false}:{embedded?:Record<string,string>;initial3D?:boolean}={}){
 const [id,setId]=useState(models[0].id);
 const [incident,dispatch]=useReducer(exerciseReducer,null);
 const building=models.find(m=>m.id===id)!;
 return <section className="fm-office" aria-label="Imported office model">
  <header className="room-heading"><div><small>Firemask · simulated incident</small><h1>Find the room behind an SOS</h1></div>
  <label>Building model<select disabled={!!incident} title={incident?"Reset the exercise to switch buildings":"Choose a source building"} value={id} onChange={e=>setId(e.target.value)}>{models.map(m=><option value={m.id} key={m.id}>{m.name}</option>)}</select></label></header>
  {building.model.sha256===building.report.sourceSha256?
   <Workspace key={id} building={building} embedded={embedded?.[id]} initial3D={initial3D} incident={incident} dispatch={dispatch}/>:<p role="alert">The model and test data have different source files. Room lookup is unavailable.</p>}
 </section>;
}

function Workspace({building,embedded,initial3D,incident,dispatch}:{building:BuildingModel;embedded?:string;initial3D:boolean;incident:ReturnType<typeof exerciseReducer>;dispatch:(action:{type:string;fix?:Fix})=>void}){
 const {model,report}=building, folder='/models/'+building.id+'/';
 const byRoom=new Map(model.rooms.map(r=>[r.id,r])),byFloor=new Map(model.storeys.map(f=>[f.id,f]));
 const ground=model.storeys.find(s=>s.z===0)??model.storeys[0];
 const first=report.examples.find(e=>e.storey===ground.id&&e.scenario==='Exact model coordinates')??report.examples[0];
 const [floorId,setFloor]=useState(first.storey),[fix,setFix]=useState<Fix>(first.fix),[truth,setTruth]=useState<number|null>(first.truth);
 const [scenario,setScenario]=useState(first.scenario),[cutaway,setCutaway]=useState(true),[showMesh,setShowMesh]=useState(initial3D);
 const current:Fix=incident?.fix??fix, answer=locateRoom(model.rooms,current);
 const floor=byFloor.get(floorId)!,rooms=model.rooms.filter(r=>r.storey===floorId);
 const describe=(id:number)=>roomName(byRoom.get(id)!);
 const floorsFor=(ids:number[])=>model.storeys.filter(s=>ids.some(id=>byRoom.get(id)?.storey===s.id));
 const possibleFloors=floorsFor(answer.ids);
 function selectTrial(t:Trial){setFloor(t.storey);setFix(t.fix);setTruth(t.truth);setScenario(t.scenario);}
 function chooseOrigin(value:string){
  const sample=report.roomSamples?.find(s=>s.roomId===Number(value));if(!sample)return;
  const room=byRoom.get(sample.roomId)!;const [x,y,z]=sample.point;
  selectTrial({scenario:'Exact model coordinates',storey:room.storey,truth:room.id,fix:{x,y,z,radius:0,vertical:0}});
 }
 function manual(next:Fix){setFix(next);setTruth(null);setScenario('Custom fix');}
 function change(key:keyof Fix,value:string){
  if(!value.trim() && (key==='radius'||key==='vertical')){manual({...fix,[key]:null});return;}
  manual({...fix,[key]:value.trim()===''?null:Number(value)});
 }
 const last=incident?.offline&&incident.last?locateRoom(model.rooms,incident.last):null;
 const points=rooms.flatMap(r=>r.loops.flat()),xs=points.map(p=>p[0]),ys=points.map(p=>-p[1]);
 const viewBox=[Math.min(...xs)-1,Math.min(...ys)-1,Math.max(...xs)-Math.min(...xs)+2,Math.max(...ys)-Math.min(...ys)+2];
 const showDot=current.x!==null&&current.y!==null&&possibleFloors.some(f=>f.id===floorId);
 const status=!incident?'Ready to simulate':!incident.open?'Wearer accounted for':incident.acknowledged?'Acknowledged · awaiting outcome':'SOS open';
 return <>
  <p>{building.name} is a public architectural example with {model.storeys.length} storeys and {model.rooms.length} named spaces. All readings use simulated coordinates in the building model.</p>
  <div className="room-control"><strong aria-live="polite">{status}</strong>{!incident?
   <button className="room-primary" onClick={()=>dispatch({type:'start',fix})}>Send simulated SOS</button>:
   <><button disabled={!incident.open||incident.offline||incident.fix.radius>=2&&incident.fix.vertical>=1} onClick={()=>dispatch({type:'widen'})}>Widen uncertainty</button>
    <button disabled={!incident.open||incident.offline} onClick={()=>dispatch({type:'drop'})}>Lose indoor signal</button>
    <button disabled={!incident.open||incident.acknowledged} onClick={()=>dispatch({type:'ack'})}>Acknowledge SOS</button>
    <button disabled={!incident.open||!incident.acknowledged} onClick={()=>dispatch({type:'confirm'})}>Confirm at assembly point</button>
    <button onClick={()=>dispatch({type:'reset'})}>Reset exercise</button></>}
  </div>
  <div className="fm-office-answer" role="status"><strong>{answer.state==='identified'?'Identified room':answer.state==='possible'?'Possible rooms':'Room unknown'}</strong>
   <span>{answer.ids.length?' · '+answer.ids.map(describe).join(' / '):''}</span>
   <p>{possibleFloors.length?'Storey from matching spaces · '+possibleFloors.map(s=>floorName(s)+' ('+s.z+' m)').join(' / '):'Current storey unknown'}</p>
   <small>{answer.reason}.</small>
   {incident?.offline&&!last&&<p>No earlier position was received for this SOS.</p>}
   {last&&<p>Last received at T+{incident.lastAt}s · {last.ids.length?last.ids.map(id=>describe(id)+' ('+floorName(byFloor.get(byRoom.get(id)!.storey)!)+')').join(' / '):'Unknown'}</p>}
  </div>
  <div className="fm-office-row"><label>View a storey<select aria-label="Office storey" value={floorId} onChange={e=>setFloor(Number(e.target.value))}>{model.storeys.map(s=><option key={s.id} value={s.id}>{floorName(s)} · {s.z} m</option>)}</select></label>
   {!incident&&<button onClick={()=>selectTrial(report.crossStoreyExample)}>Try a reading between storeys</button>}
   <button aria-pressed={showMesh} onClick={()=>setShowMesh(!showMesh)}>{showMesh?'Hide 3D building':'Show 3D building'}</button>
   {showMesh&&<button aria-pressed={cutaway} onClick={()=>setCutaway(!cutaway)}>{cutaway?'Show whole building':'Cut away above this floor'}</button>}
  </div>
  <div className={'fm-office-pair'+(showMesh?'':' plan-only')}><div className="fm-office-plan"><h3>{floorName(floor)} · {rooms.length} spaces</h3>
   <svg role="img" aria-label="Interactive IFC room outlines" viewBox={viewBox.join(' ')} onClick={e=>{
    if(incident)return;
    const matrix=e.currentTarget.getScreenCTM();if(!matrix)return;
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
    manual({...fix,x:p.x,y:-p.y,z:floor.z+1.2});
   }}>{rooms.map(r=><path key={r.id} fillRule="evenodd" d={r.loops.map(loop=>'M'+loop.map(p=>p[0]+','+(-p[1])).join(' L')+' Z').join(' ')} fill={answer.ids.includes(r.id)?'#65c2a8':'#dce6e9'} stroke="#436373" strokeWidth=".09"><title>{roomName(r)}</title></path>)}
    {rooms.map(r=><RoomLabel key={r.id} room={r}/>)}
    {showDot&&<g pointerEvents="none"><circle cx={current.x!} cy={-current.y!} r={current.radius} fill="#eb932a55" stroke="#a05e17" strokeWidth=".09"/><circle cx={current.x!} cy={-current.y!} r=".22" fill="#ba3c15"/></g>}</svg>
   <small>{incident?'The orange point is the current simulated fix. Green marks matching spaces on this storey.':'Click the plan to place a simulated fix 1.2 m above this storey.'}</small></div>
   {showMesh&&<OfficeMesh folder={folder} embedded={embedded} fix={current} cut={cutaway?floor.z+1.8:null}/>}
  </div>
  {incident&&<section className="room-history"><h3>Exercise timeline</h3><ol>{incident.events.map((e:{at:number;label:string})=><li key={e.at}><b>T+{e.at}s</b> {e.label}</li>)}</ol><small>Times advance by 10 simulated seconds per action.</small></section>}
  <details className="room-detail"><summary>Choose a room or adjust the reading</summary>
   <fieldset disabled={!!incident}>{incident&&<p>Reset the exercise to change its starting position.</p>}
   <div className="fm-office-row"><label>Simulated starting room<select value={truth??''} onChange={e=>chooseOrigin(e.target.value)}><option value="" disabled>Custom coordinates</option>{model.storeys.map(s=><optgroup key={s.id} label={floorName(s)}>{model.rooms.filter(r=>r.storey===s.id&&report.roomSamples?.some(t=>t.roomId===r.id)).map(r=><option key={r.id} value={r.id}>{roomName(r)}</option>)}</optgroup>)}</select></label>
   <label>Benchmark example<select aria-label="Office reading scenario" value={scenario} onChange={e=>{const t=report.examples.find(x=>x.scenario===e.target.value&&x.storey===floorId)??report.examples.find(x=>x.scenario===e.target.value);if(t)selectTrial(t);}}>
   {report.scores.filter(s=>report.examples.some(e=>e.scenario===s.label)).map(s=><option key={s.label}>{s.label}</option>)}{scenario==='Custom fix'&&<option>Custom fix</option>}</select></label></div>
   <div className="fm-office-inputs">{(['x','y','z','radius','vertical'] as const).map((key,i)=><label key={key}>{['X (m)','Y (m)','Z (m)','XY uncertainty (±m)','Z uncertainty (±m)'][i]}<input type="number" step="any" min={i>=3?0:undefined} value={fix[key]===null?'':Number(fix[key]!.toFixed(4))} onChange={e=>change(key,e.target.value)}/></label>)}</div>
   {truth!==null&&<p>Exercise answer from the IFC space solid · {describe(truth)}</p>}</fieldset>
  </details>
  <details className="room-detail"><summary>Storey elevations and test results</summary>
   <p>Elevations are metres relative to the IFC model datum. A storey name comes from the source membership of each matching room.</p>
   <table><thead><tr><th>Source storey</th><th>Elevation</th><th>Model spaces</th></tr></thead><tbody>{model.storeys.map(s=><tr key={s.id}><td>{floorName(s)} · {s.name}</td><td>{s.z} m</td><td>{model.rooms.filter(r=>r.storey===s.id).length}</td></tr>)}</tbody></table>
   <h3>Room identification scorecard</h3><p>Each row uses {report.points} synthetic positions. Reference answers come from the IFC space solids.</p>
   <div className="fm-office-table"><table><thead><tr>{['Simulated input','Correct room','Wrong room','Candidates only','Unknown'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{report.scores.map(s=><tr key={s.label}><td>{s.label}</td><td>{s.correct}</td><td>{s.wrong}</td><td>{s.possible}</td><td>{s.unknown}</td></tr>)}</tbody></table></div>
   <h3>Storey candidates</h3><p>Each matching room contributes its source storey. A single candidate can still be wrong if the height sensor is biased.</p>
   <div className="fm-office-table"><table><thead><tr>{['Simulated input','Correct single storey','Wrong single storey','Multiple','Unknown'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{report.storeyScores.map(s=><tr key={s.label}><td>{s.label}</td><td>{s.correctSingleCandidate}</td><td>{s.wrongSingleCandidate}</td><td>{s.multiple}</td><td>{s.unknown}</td></tr>)}</tbody></table></div>
   <p>{report.voids.total} outside-space controls gave {report.voids.falseIdentified} false single-room assignments. Physical positioning accuracy remains unmeasured.</p>
  </details>
  <footer className="room-source">{model.author} · <a href={model.source}>Original IFC</a> · <a href="https://www.ifcwiki.org/index.php?title=KIT_IFC_Examples">Reuse terms</a>{!embedded&&<> · <a href={folder+'score.json'}>Test data</a></>}</footer>
 </>;
}
function RoomLabel({room}:{room:Room}){
 const points=room.loops[0],xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
 const x=(Math.min(...xs)+Math.max(...xs))/2,y=(Math.min(...ys)+Math.max(...ys))/2;
 if(!locateRoom([room],{x,y,z:(room.bottom+room.top)/2,radius:0,vertical:0}).ids.length)return null;
 return <text x={x} y={-y} textAnchor="middle" dominantBaseline="central" fontSize=".62" fill="#284653" pointerEvents="none">{room.number}</text>;
}
