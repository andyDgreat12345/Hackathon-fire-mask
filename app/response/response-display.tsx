'use client';

import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {Activity,AlertTriangle,ArrowLeft,Focus,Maximize2,Minimize2,Radio,Volume2} from 'lucide-react';
import {AreaMap} from '../shenzhen/district-view';
import {venueId} from '../../lib/operations/venue-plan.mjs';
import {maskGuidanceLabel,maskRouteColor,useVenueFeed,type Reading} from '../venue-operations/use-venue-feed';
import {NistEvidence} from './nist-evidence';
import '../shenzhen/operations-platform.css';
import './response-display.css';

const VenueBuildingMap=lazy(()=>import('../venue-operations/venue-operations').then(module=>({default:module.VenueBuildingMap})));

const clock=(value:string)=>new Intl.DateTimeFormat('en-GB',{
 timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit',
}).format(new Date(value));
const location=(mask:Reading)=>mask.location.state==='identified'?
 (mask.location.cursor?mask.location.label??'On the route':[mask.location.floor,mask.location.label].filter(Boolean).join(' · ')):'Position uncertain';
const hazards={waiting:'Awaiting fresh readings',monitoring:'Monitoring air readings',elevated:'One elevated air reading',corroborated:'Corroborated air anomaly'};

export function ResponseDisplay({buildings,showVenue=false,showNistReplay=false,judgeMode,feedEndpoint}:{buildings:any[];showVenue?:boolean;showNistReplay?:boolean;judgeMode?:"demo"|"live";feedEndpoint?:string}){
 const {feed,disconnected,ageSeconds,usableFeed:liveFeed}=useVenueFeed(true,feedEndpoint,judgeMode==='demo');
 const [building,setBuilding]=useState(venueId),[focusRequest,setFocusRequest]=useState(0),[mapOnly,setMapOnly]=useState(false);
 const [override,setOverride]=useState(''),[venueOpen,setVenueOpen]=useState(showVenue);
 const dialog=useRef<HTMLDialogElement|null>(null);
 const rows=feed?.readings??[];
 const lastPacket=feed?.lastPacketAt??rows[0]?.receivedAt;
 const paused=feed?.paused===true;
 const stale=ageSeconds!==null&&ageSeconds>32;
 const freshRows=liveFeed?.readings.filter(mask=>mask.fresh)??[];
 const historical=Boolean(judgeMode && feed && !liveFeed);
 const firstSOS=historical?undefined:rows.find(mask=>mask.sos);
 const active=rows.find(mask=>mask.id===override)??firstSOS??rows[0];
 const evacuation=historical?null:feed?.evacuation??null;
 const subject=historical?undefined:(evacuation||active?.sos)?active:firstSOS;
 const guidance=subject?.fresh&&liveFeed?subject.guidance:null;
 const fire=historical?null:(feed?.incident?feed.fire:liveFeed?.fire)??null;
 const assessment=liveFeed?.assessment;
 const possible=assessment?.state==='possible';
 const showAirEvidence=possible||assessment?.state==='air_anomaly';
 const voiceKey=guidance?.cue?.key;
 const voicePath=guidance?.route?.edgeIds?.join(',');
 const freshLocation=Boolean(active?.fresh&&liveFeed);
 const localReplay=feed?.delivery==='local-replay';
 const feedStatus=localReplay?'Offline replay':disconnected?'Connection lost':paused?'Console paused':
  stale&&judgeMode==='live'?'Console offline':stale?'Delayed packets':freshRows.length?
   (judgeMode?'Simulated masks':'Live feed'):'Connecting';
 const source=localReplay?'Local scenario · Retrying cloud':judgeMode==='demo'?'Competition scenario · Supabase':feed?.producer==='console'?'Sender console':feed?'Scheduled fixture':'Awaiting source';
 const sosCount=historical?0:rows.filter(mask=>mask.sos).length;
 const outsideCount=freshRows.filter(mask=>mask.guidance?.phase==='outside').length;
 const emergencyCount=rows.filter(mask=>mask.emergencyAlert==='evacuate').length;
 const severity=fire?'fire':showAirEvidence?'possible':liveFeed?.status??'waiting';
 const panelState=feed?.incident?feed.alarm:liveFeed?.alarm;
 const incidentTitle=historical?'Last recorded batch':fire?'Fire located · '+fire.floor:panelState==='investigating'?'Alarm · source pending':
  panelState==='conflict'?'Alarm · conflicting locations':possible?'Possible fire · correlated VOC':showAirEvidence?'Air anomaly · investigating':
  hazards[liveFeed?.status??'waiting']+(liveFeed?.hazardFloor?' · '+liveFeed.hazardFloor:'');
 function toggleVenue(open:boolean){
  const url=new URL(window.location.href);
  url.searchParams.set('area','futian');
  if(open)url.searchParams.set('view','venue');else url.searchParams.delete('view');
  history.pushState(null,'',url.pathname+url.search);
  setVenueOpen(open);
 }
 function speak(){
  if(!guidance?.cue||typeof speechSynthesis==='undefined')return;
  speechSynthesis.cancel();
  const prefix=subject?.emergencyAlert==='evacuate'?'Building evacuation alert. Convention Center. ':'';
  const message=new SpeechSynthesisUtterance(prefix+guidance.cue.text);
  message.lang='en-US';
  speechSynthesis.speak(message);
 }
 useEffect(()=>{
  const sync=()=>setVenueOpen(new URLSearchParams(window.location.search).get('view')==='venue');
  window.addEventListener('popstate',sync);
  return ()=>window.removeEventListener('popstate',sync);
 },[]);
 useEffect(()=>()=>{if(typeof speechSynthesis!=='undefined')speechSynthesis.cancel();},
  [subject?.id,subject?.emergencyAlert,voiceKey,voicePath,venueOpen]);
 const trigger=()=>{
  setBuilding(venueId);setFocusRequest(value=>value+1);
 };
 function pick(id:string){setOverride(id);if(building!==venueId)trigger();}
 useEffect(()=>{
  if(!mapOnly)return;
  const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setMapOnly(false);};
  window.addEventListener('keydown',close);
  return()=>window.removeEventListener('keydown',close);
 },[mapOnly]);
 return <main className={'rw-page'+(mapOnly?' rw-map-only':'')}>
  <header className="rw-header">
   <div className="rw-heading"><strong>FIREMASK</strong><h1>Futian response</h1></div>
   <div className="rw-status" role="status" data-live={Boolean(freshRows.length)}><Radio size={17}/>
    <span><b>{feedStatus}</b><small>{source}{judgeMode==='demo'&&feed?.sequence!=null?' · '+(feed.sequence%18+1)+'/18':feed?.sequence!=null?' · Batch '+feed.sequence:''}</small></span>
   </div>
   {judgeMode?<nav aria-label="Competition demo">
    <a href="?mode=demo" aria-current={judgeMode==='demo'?'page':undefined}>Competition scenario</a>
    <a href="?mode=live" aria-current={judgeMode==='live'?'page':undefined}>Console feed</a>
    <a href="?mode=demo&replay=nist">NIST tests</a>
    <a href="../">Product</a>
   </nav>:<nav aria-label="Firemask pages"><a href="/futian-skyline">Skyline render</a><a href="/response?area=nanshan">Nanshan live mask</a><a href="/venue-console">Sender console</a><a href="/shenzhen">District records</a></nav>}
  </header>
  <div className="rw-grid">
   <aside className="rw-side rw-incidents" aria-label="Current incident">
    <div className="rw-sidebar-head"><h2>Incident</h2>{sosCount>0&&<span className="rw-badge rw-sos">{sosCount} SOS</span>}</div>
    {evacuation&&<section className="rw-evacuation-order" aria-label="Building evacuation" role="status">
     <AlertTriangle size={18}/><div><strong>Evacuate entire building</strong>
      <p>All {evacuation.floorCount} levels · {emergencyCount} mask alerts</p>
      {feed?.incident&&<p>{judgeMode==='demo'?'Simulated all-clear at 2:40':'Active until operator all-clear'}</p>}
      {outsideCount>0&&<p>{outsideCount} / {emergencyCount} masks reported outside</p>}</div>
    </section>}
    <div className="rw-alert" data-status={severity}>
     {severity==='fire'||showAirEvidence?<AlertTriangle size={21}/>:<Activity size={21}/>}
     <div><strong>{incidentTitle}</strong>
      {historical&&lastPacket?<p>{new Date(lastPacket).toLocaleString('en-GB',{timeZone:'Asia/Shanghai'})} · Shenzhen time. {feed?.incident?'An alarm was open at that time. ':''}Waiting for fresh data.</p>:fire?<p>{fire.label} · Simulated building alarm</p>:showAirEvidence&&assessment?<>
       <p>{assessment.elevatedMasks.join(', ')} · {assessment.elevatedMasks.length} of {assessment.reporting} ready masks</p>
       <p>{assessment.affectedFloors.length?'Elevated VOC · '+assessment.affectedFloors.join(', '):'Location uncertain'} · Source unconfirmed</p>
       <p>Fire probability unavailable</p>
      </>:
       liveFeed?.evidenceMasks?<p>{liveFeed.evidenceMasks} nearby masks corroborate the anomaly.</p>:
       severity==='elevated'?<p>Awaiting a second mask reading.</p>:null}</div>
    </div>
    <section className="rw-guidance" aria-label="Evacuation guidance">
     <h2>Evacuation{subject?' · '+subject.id:''}</h2>
     <strong>{subject?maskGuidanceLabel(guidance):'No active route'}</strong>
     <p>{guidance?.cue.text??(subject?'Waiting for current mask data.':'Guidance appears during an alarm or SOS.')}</p>
     {venueOpen&&guidance?.cue&&<button type="button" className="rw-button" onClick={speak}>
      <Volume2 size={15}/> Play mask guidance</button>}
    </section>
    {(!evacuation||judgeMode)&&<NistEvidence initiallyOpen={showNistReplay} standalone={Boolean(judgeMode)}/>}
   </aside>
   <section className="rw-map" aria-label={venueOpen?'Building detail panel':'District map panel'}>
    <div className="rw-map-actions">
     {venueOpen?<button className="rw-button" type="button" onClick={()=>toggleVenue(false)}>
      <ArrowLeft size={16}/> District map</button>:
      <button className="rw-button" type="button" onClick={trigger}><Focus size={16}/> Convention Center</button>}
     {venueOpen&&<strong>Convention Center</strong>}
     <button className="rw-button" type="button" aria-pressed={mapOnly} onClick={()=>setMapOnly(value=>!value)}>
      {mapOnly?<Minimize2 size={16}/>:<Maximize2 size={16}/>} {mapOnly?'Exit map focus':'Expand map'}</button>
    </div>
    {venueOpen?<Suspense fallback={<div className="rw-building-loading" role="status">Loading building map…</div>}>
     <VenueBuildingMap feed={liveFeed} selected={active?.fresh&&liveFeed?active:undefined} subject={subject}/>
    </Suspense>:<AreaMap records={buildings} selected={building} onSelect={setBuilding} focusRequest={focusRequest}
      telemetry={liveFeed} venueEvacuating={Boolean(evacuation)} compact onOpenVenue={()=>toggleVenue(true)}/>}
   </section>
   <aside className="rw-side rw-fleet" aria-label="Mask fleet">
    <div className="rw-sidebar-head"><h2>Masks</h2><span className="rw-badge">{liveFeed?freshRows.length+(judgeMode?' / 5 masks':' / 5 live'):rows.length?'Last batch: '+rows.length:'Awaiting feed'}</span></div>
    {rows.length===0?<p>Waiting for a stored batch.</p>:rows.map(mask=><button
     type="button" aria-pressed={mask.id===active?.id} key={mask.id} onClick={()=>pick(mask.id)} className="rw-mask">
     <strong>{mask.id}</strong>
     <span data-sos={!historical&&mask.sos} data-emergency={!historical&&mask.emergencyAlert==='evacuate'}>
      {historical?'Last known':mask.emergencyAlert==='evacuate'?(mask.sos?'Evacuate · SOS':'Evacuate'):mask.sos?'SOS':mask.fresh&&liveFeed?'Receiving':'Last known'}</span>
     <small>{mask.fresh&&liveFeed?location(mask):'Position unconfirmed'}</small>
     {!historical&&mask.emergencyAlert==='evacuate'&&<small className="rw-mask-route">
      {liveFeed&&mask.fresh&&mask.guidance?.route&&<i style={{backgroundColor:maskRouteColor(mask.id)}}/>}
      {maskGuidanceLabel(liveFeed&&mask.fresh?mask.guidance:null)}</small>}
    </button>)}
    {active&&<div className="rw-selected"><strong>{active.id} · {freshLocation?location(active):'Last packet'}</strong>
     <span>TVOC {active.air.tvoc} ppb · eCO₂ {active.air.eco2} ppm</span>
     <button type="button" className="rw-button" onClick={()=>dialog.current?.showModal()}>Mask details</button></div>}
   </aside>
  </div>
  <footer className="rw-footer"><strong>{judgeMode==='demo'?'Competition demo · synthetic telemetry':'Synthetic telemetry'}</strong>
   <span>{feed?.runId?'Run '+feed.runId.slice(0,8):'Convention Center'}
    {lastPacket?' · Last batch '+clock(lastPacket)+' CST':''}{ageSeconds!==null&&!historical?' · '+ageSeconds+' s ago':''}</span>
   <span>{judgeMode==='demo'?'Repeating 3-minute scenario · modeled routes':'Modeled routes · Shenzhen time'}</span>
  </footer>
  <dialog ref={dialog} className="rw-dialog" aria-label="Selected mask details">
   <form method="dialog"><button className="rw-button" type="submit">Close</button></form>
   {active&&<><h2>{active.id} · {historical?'Historical packet':active.emergencyAlert==='evacuate'?'Evacuate':active.sos?'SOS':'Latest packet'}</h2>
    <dl><div><dt>Position</dt><dd>{freshLocation?location(active):'Unconfirmed'}</dd></div>
     <div><dt>Elevation</dt><dd>{freshLocation&&active.fix?active.fix.height.toFixed(1)+' m above entry':'Unavailable'}</dd></div>
     <div><dt>Heading</dt><dd>{freshLocation&&active.heading!==null?active.heading+'°':'Unavailable'}</dd></div>
     <div><dt>WGS84 estimate</dt><dd>{freshLocation&&active.fix&&active.latitude!==undefined&&active.longitude!==undefined?
      active.latitude.toFixed(6)+', '+active.longitude.toFixed(6):'Unavailable'}</dd></div>
     <div><dt>TVOC / eCO₂</dt><dd>{active.air.tvoc} ppb / {active.air.eco2} ppm</dd></div>
     <div><dt>Received</dt><dd>{clock(active.receivedAt)} CST</dd></div></dl>
    {freshLocation&&active.guidance&&<p>{active.guidance.reason}</p>}
    {freshLocation&&active.guidance?.route&&<ol>{active.guidance.route.legs.map((leg,index)=>
     <li key={leg.floor+':'+index}>{leg.floor} · {leg.instruction}</li>)}</ol>}
   </>}
  </dialog>
 </main>;
}
