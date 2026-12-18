'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {buildVenuePacket,consoleRows,contract,venueCoordinate,venuePositionLimits} from '../../backends/supabase-v2/functions/firemask-venue-live/packets.mjs';
import {exerciseDetectorEvents} from '../../lib/operations/venue-alarm.mjs';
import {maskGuidanceLabel,useVenueFeed} from '../venue-operations/use-venue-feed';
import {postVenueRequest} from './send-batch.mjs';
import './venue-console.css';

type AlarmMode='none'|'pending'|'located';
type Room={id:string;floor:string;label:string};
type Receipt={status:string;run_id:string;accepted:number;sequence:number;received_at:string};
const limits={
 tvoc:['TVOC',0,65000,1],eco2:['eCO₂',0,65000,1],x:['Plan X',...venuePositionLimits.x,'any'],
 y:['Plan Y',...venuePositionLimits.y,'any'],height:['Height above entry (m)',-10,30,'any'],heading:['Heading (°)',0,359.99,'any'],
} as const;
type Field=keyof typeof limits;
type MaskRow={id:string;sensorReady:boolean;sos:boolean;fixValid:boolean}&Record<Field,number>;
type Draft=Omit<MaskRow,Field>&Record<Field,string>;
const positionFields=['x','y','height','heading'] as const;
const options=[[0,'Normal feed'],[2,'SOS inside room'],[3,'Single air anomaly'],[4,'Corroborated reroute'],
 [5,'Alarm · source pending'],[6,'Alarm · 3F West room'],[12,'Position dropout'],[16,'FM-01 + FM-04 · elevated air and SOS']] as const;
const defaultRoom='4F-west',presetRoom='3F-west';
const rowsFor=(stage:number)=>{
 const rows=consoleRows(stage===16?0:stage) as MaskRow[];
 if(stage!==16)return rows;
 return rows.map(mask=>mask.id==='FM-01'||mask.id==='FM-04'?{
  ...mask,x:1695,y:mask.id==='FM-01'?1540:1572,height:16,tvoc:735,eco2:2050,sos:true,
 }:mask);
};
const modeFor=(stage:number):AlarmMode=>stage===5?'pending':stage>=6&&stage<=13?'located':'none';
const asDrafts=(rows:MaskRow[]):Draft[]=>rows.map(row=>({
 ...row,x:String(row.x),y:String(row.y),height:String(row.height),heading:String(row.heading),
 tvoc:String(row.tvoc),eco2:String(row.eco2),
}));
function readRow(row:Draft):MaskRow{
 function valueFor(key:Field){
  const [label,min,max,step]=limits[key];
  const value=row[key].trim()===''?NaN:Number(row[key]);
  if(!Number.isFinite(value)||value<min||value>max||step===1&&!Number.isInteger(value)){
   throw Error(row.id+' '+label+' needs '+(step===1?'a whole number':'a number')+' from '+min+' to '+max+'.');
  }
  return value;
 }
 return {...row,x:valueFor('x'),y:valueFor('y'),height:valueFor('height'),heading:valueFor('heading'),
  tvoc:valueFor('tvoc'),eco2:valueFor('eco2')};
}
const errors:Record<string,string>={
 sender_active:'Another sender is active. Pause it or wait 20 seconds after its last batch.',
 sender_changed:'The active sender changed. Review the current feed and try again.',
 run_closed:'This sender run was closed. Send again to start a new run.',
 invalid_packets:'One of the five packets was outside the accepted ranges.',
 invalid_alarm_room:'Choose a modeled room for the exercise alarm.',
 connection_unavailable:'No cloud receipt after three attempts. Check the connection and try again.',
 operator_required:'Sending requires the Firemask operator account.',
 sign_in_required:'Sign in again to send packets.',
 incident_changed:'The evacuation incident changed. Review the current alert.',
 panel_still_reporting:'The simulated panel is still reporting an alarm. Send a batch with Air readings only first.',
 clearance_note_required:'Enter an all-clear note of at least eight characters.',
};
const explain=(code:string)=>errors[code]??'The cloud rejected this operation ('+code+').';
const short=(id:string)=>id.slice(0,8);
const streamRows=(step:number)=>rowsFor(step%16).map((mask,index)=>({
 ...mask,tvoc:mask.tvoc+(step*7+index*3)%9,eco2:mask.eco2+(step*11+index*7)%19,
}));

export function VenueConsole({canSend,rooms}:{canSend:boolean;rooms:Room[]}){
 const [rows,setRows]=useState(()=>asDrafts(rowsFor(0))),[selected,setSelected]=useState('FM-01');
 const [alarmMode,setAlarmMode]=useState<AlarmMode>('none'),[roomId,setRoomId]=useState(defaultRoom);
 const alarmStart=useRef<number|null>(null);
 const [receipt,setReceipt]=useState<Receipt|null>(null),[preview,setPreview]=useState<object|null>(null);
 const [streamMode,setStreamMode]=useState<'idle'|'cycle'|'walk'>('idle');
 const [clearNote,setClearNote]=useState('');
 const [walkProgress,setWalkProgress]=useState('');
 const [sendingNow,setBusy]=useState(false),[controlling,setControlling]=useState(false),[message,setMessage]=useState('');
 const running=streamMode!=='idle';
 const busy=sendingNow||controlling,locked=!canSend||running||busy;
 const session=useRef({id:'',sequence:0});
 const {feed,disconnected,ageSeconds,clockOffsetMs,usableFeed}=useVenueFeed();
 const readBack=Boolean(receipt&&feed?.producer==='console'&&feed.runId===receipt.run_id&&feed.sequence===receipt.sequence);
 const activeRun=feed?.producer==='console'?feed.runId:null;
 const source=disconnected?'Feed unavailable':feed?.producer==='console'?(feed.paused?'Console paused':'Sender console'):'Scheduled feed';
 const row=rows.find(item=>item.id===selected)!;
 const coords=row.x.trim()&&row.y.trim()&&Number.isFinite(Number(row.x))&&Number.isFinite(Number(row.y))?
  venueCoordinate(Number(row.x),Number(row.y)):null;
 const sending=useRef(false);
 const controller=useRef<AbortController|null>(null);

 async function transmit(current:MaskRow[],mode:AlarmMode,room:string){
  if(!canSend||sending.current)return false;
  sending.current=true;setBusy(true);setMessage('');
  const request=new AbortController();
  controller.current=request;
  session.current.id||=crypto.randomUUID();
  const time=Date.now()+clockOffsetMs,now=new Date(time).toISOString();
  let alarms:ReturnType<typeof exerciseDetectorEvents>=[];
  if(mode==='pending'||mode==='located'){
   const start=alarmStart.current??(mode==='pending'?time:time-10000);
   alarmStart.current=start;
   alarms=exerciseDetectorEvents(room,start,mode==='located'&&start+5000<=time);
  }else alarmStart.current=null;
  const body={contract,run_id:session.current.id,sequence:++session.current.sequence,
   packets:current.map(mask=>buildVenuePacket(mask,now)),alarm_events:alarms};
  setPreview(body);
  try{
   const result=await postVenueRequest(body,{signal:request.signal}) as Partial<Receipt>&{error?:string};
   if(result.error==='run_closed')session.current={id:'',sequence:0};
   if(result.accepted!==5||result.run_id!==body.run_id||result.sequence!==body.sequence||!result.received_at||
    (result.status!=='accepted'&&result.status!=='duplicate'))throw Error(result.error??'packet_rejected');
   setReceipt({status:result.status,run_id:result.run_id,accepted:result.accepted,sequence:result.sequence,received_at:result.received_at});
   return true;
  }catch(error){
   if(!request.signal.aborted)setMessage(explain(error instanceof Error?error.message:'connection_unavailable'));
   return false;
  }finally{sending.current=false;controller.current=null;setBusy(false);}
 }
 const transmitLatest=useRef(transmit);transmitLatest.current=transmit;
 useEffect(()=>{
  if(streamMode==='idle')return;
  let active=true,step=0,timer:number;
  let walkthrough:{label:string;rows:MaskRow[]}[]|null=null,walkRoom=presetRoom;
  async function advance(){
   if(!active)return;
   const frame=walkthrough?.[step];
   if(walkthrough&&!frame){setStreamMode('idle');return;}
   const mode=walkthrough?'located':modeFor(step%16);
   const next=frame?.rows??streamRows(step);
   const room=walkthrough?walkRoom:presetRoom;
   step++;
   if(frame&&walkthrough)setWalkProgress(frame.label+' · '+step+' / '+walkthrough.length);
   setRows(asDrafts(next));setAlarmMode(mode);setRoomId(room);
   const sent=await transmitLatest.current(next,mode,room);
   if(!active)return;
   if(sent&&(!walkthrough||step<walkthrough.length))timer=window.setTimeout(()=>void advance(),5000);
   else setStreamMode('idle');
  }
  async function start(){
   try{
    if(streamMode==='walk'){
     const [exercise,model]=await Promise.all([
      import('../../lib/operations/venue-fleet-walk.mjs'),
      import('../../public/models/escape/whole/venue.json'),
     ]);
     if(!active)return;
     walkthrough=exercise.buildVenueWalkthrough(model.default,rowsFor(0));
     walkRoom=exercise.walkthroughAlarmRoom;
    }
    await advance();
   }catch(error){
    if(active){
     setMessage(error instanceof Error?error.message:'The walk could not start.');
     setStreamMode('idle');
    }
   }
  }
  void start();
  return()=>{active=false;window.clearTimeout(timer);};
 },[streamMode]);
 function startStream(mode:'cycle'|'walk'){
  alarmStart.current=null;
  setWalkProgress('');
  setStreamMode(mode);
 }
 useEffect(()=>()=>controller.current?.abort(),[]);
 function pickScenario(scenario:number){
  alarmStart.current=null;setMessage('');setWalkProgress('');setRows(asDrafts(rowsFor(scenario)));
  const mode=modeFor(scenario);
  setAlarmMode(mode);setRoomId(mode==='none'?defaultRoom:presetRoom);
 }
 function update(id:string,patch:Partial<Draft>){
  setRows(current=>current.map(mask=>mask.id===id?{...mask,...patch}:mask));
 }
 function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(locked)return;
  setWalkProgress('');
  try{void transmit(rows.map(readRow),alarmMode,roomId);}
  catch(error){setMessage(error instanceof Error?error.message:'Review the mask readings.');}
 }
 async function control(action:'pause'|'release',runId:string){
  if(!runId)return;
  setControlling(true);setMessage('');
  try{
   const response=await postVenueRequest({action,run_id:runId}) as {status?:string;error?:string};
   if(!['paused','scheduled'].includes(response.status??''))throw Error(response.error??'control_failed');
   if(session.current.id===runId)session.current={id:'',sequence:0};
   alarmStart.current=null;setWalkProgress('');
   setMessage(response.status==='paused'?'Console paused. The wallboard holds the last batch.':'The wallboard is reading the scheduled fixture.');
  }catch(error){setMessage(explain(error instanceof Error?error.message:'control_failed'));}
  finally{setControlling(false);}
 }
 async function recordAllClear(){
  if(locked||!feed?.incident||clearNote.trim().length<8)return;
  setControlling(true);setMessage('');
  try{
   const result=await postVenueRequest({action:'all_clear',incident_id:feed.incident.id,note:clearNote.trim()}) as {status?:string};
   if(result.status!=='cleared')throw Error('control_failed');
   setClearNote('');setAlarmMode('none');alarmStart.current=null;
   setMessage('All-clear recorded. The evacuation alert will close on the next dashboard update.');
  }catch(error){setMessage(explain(error instanceof Error?error.message:'control_failed'));}
  finally{setControlling(false);}
 }
 function pause(){
  setStreamMode('idle');
  controller.current?.abort();
  void control('pause',session.current.id);
 }
 const seen=readBack?usableFeed:null;
 const lastOutcome=seen?.fire?'Fire located · '+seen.fire.floor+' · '+seen.fire.label:
  seen?.alarm==='investigating'?'Alarm received · Source pending':
  seen?.status==='corroborated'?'Corroborated air anomaly · '+seen.hazardFloor:
  seen?.status==='elevated'?'One elevated air reading':seen?'Monitoring air readings':null;
 return <main className="fc-console">
  <header><a href="/response">FIREMASK / Response display</a><span>Synthetic telemetry</span></header>
  <section className="fc-main">
   <h1>Mask sender console</h1>
   <p>Convention Center · Five simulated masks</p>
   {!canSend&&<p role="alert">Sending requires the Firemask operator account.</p>}
   <form noValidate onSubmit={submit}>
    <div className="fc-actions">
     <button className="fc-submit" type="submit" disabled={locked}>Send five packets</button>
     <button type="button" disabled={!canSend||controlling||(!running&&busy)} onClick={()=>{if(running)pause();else startStream('cycle');}}>{running?'Pause sender':'Run automatic cycle'}</button>
     <button type="button" disabled={locked} onClick={()=>startStream('walk')}>Run five-mask walkthrough</button>
     <button type="button" disabled={!canSend||running||busy||!activeRun} onClick={()=>activeRun&&void control('release',activeRun)}>Return to scheduled feed</button>
    </div>
    <div className="fc-delivery" aria-label="Delivery status">
     <div><b>Sender</b><span>{walkProgress||(running?'Running · about every 5 s':busy?'Working':'Manual entry')}</span></div>
     <div><b>Cloud receipt</b><span>{receipt?'Run '+short(receipt.run_id)+' · Batch '+receipt.sequence+' · 5 accepted':'Waiting for a receipt'}</span></div>
     <div><b>Wallboard feed</b><span>{source}{feed?.runId?' · Run '+short(feed.runId):''}{feed?.sequence!=null?' · Batch '+feed.sequence:''}</span>
      <small>{readBack?'Exact batch read back':ageSeconds!==null?ageSeconds+' s since last packet':'Awaiting data'}</small></div>
    </div>
    {message&&<p className="fc-message" role="status">{message}</p>}
    {lastOutcome&&<p className="fc-outcome" role="status"><strong>{lastOutcome}</strong></p>}
    <div className="fc-layout">
     <section aria-label="Mask editor">
      <h2>Mask readings</h2>
      <div className="fc-table-wrap"><table className="fc-table">
       <thead><tr><th scope="col">Mask</th><th scope="col">TVOC <small>ppb</small></th>
        <th scope="col">eCO₂ <small>ppm</small></th><th scope="col">SOS</th><th scope="col">Sensor ready</th></tr></thead>
       <tbody>{rows.map(mask=><tr key={mask.id}>
        <th scope="row"><button className="fc-mask-pick" type="button" aria-pressed={mask.id===selected}
         aria-label={'Position settings for '+mask.id} onClick={()=>setSelected(mask.id)}>{mask.id}</button></th>
        {(['tvoc','eco2'] as const).map(key=><td key={key}><input type="number" inputMode="numeric" step={1}
         min={0} max={65000} value={mask[key]} aria-label={mask.id+' '+limits[key][0]}
         disabled={locked} onChange={event=>update(mask.id,{[key]:event.target.value})}/></td>)}
        <td><input type="checkbox" aria-label={mask.id+' SOS'} checked={mask.sos}
         disabled={locked} onChange={event=>update(mask.id,{sos:event.target.checked})}/></td>
        <td><input type="checkbox" aria-label={mask.id+' sensor ready'} checked={mask.sensorReady}
         disabled={locked} onChange={event=>update(mask.id,{sensorReady:event.target.checked})}/></td>
       </tr>)}</tbody>
      </table></div>
      <details className="fc-details">
       <summary>Position settings · {selected}</summary>
       <div className="fc-fields">
        {positionFields.map(key=>{
         const [label,min,max,step]=limits[key];
         return <label key={key}>{label}<input type="number" min={min} max={max} step={step}
          disabled={locked} value={row[key]} onChange={event=>update(row.id,{[key]:event.target.value})}/></label>;
        })}
       </div>
       <label className="fc-fix"><input type="checkbox" checked={row.fixValid} disabled={locked}
        onChange={event=>update(row.id,{fixValid:event.target.checked})}/> Position available</label>
       {coords&&<div className="fc-coordinate"><b>{coords.latitude.toFixed(7)}° N · {coords.longitude.toFixed(7)}° E</b>
        <span>Estimated coordinates from the venue plan</span></div>}
      </details>
     </section>
     <section aria-label="Building alarm controls">
      <h2>Simulated building alarm</h2>
      <div className="fc-alarm-fields">
       <label>Alarm mode<select value={alarmMode} disabled={locked} onChange={event=>{
        alarmStart.current=null;setAlarmMode(event.target.value as AlarmMode);
       }}>
        <option value="none">Air readings only</option>
        <option value="pending">Send smoke detector report</option>
        <option value="located">Send smoke and heat reports</option>
       </select></label>
       {feed?.incident&&<div className="fc-clearance" role="group" aria-label="Evacuation all-clear">
        <strong>Evacuation remains active</strong>
        <p className="fc-note">After the panel stops reporting, record the operator’s all-clear.</p>
        <label>All-clear note<input value={clearNote} onChange={e=>setClearNote(e.target.value)} maxLength={240} disabled={locked}/></label>
        <div className="fc-actions"><button type="button" disabled={locked||clearNote.trim().length<8} onClick={()=>void recordAllClear()}>Record all-clear</button></div>
       </div>}
       <label>Simulated source room<select value={roomId} disabled={locked||alarmMode==='none'} onChange={event=>{
        alarmStart.current=null;setRoomId(event.target.value);
       }}>
        {rooms.map(room=><option key={room.id} value={room.id}>{room.floor} · {room.label}</option>)}
       </select></label>
      </div>
      <p className="fc-note">Nearby masks with elevated TVOC can flag a possible fire. Simulated detector reports activate the building evacuation.</p>
      <details className="fc-details">
       <summary>Load a preset</summary>
       <div className="fc-actions" aria-label="Packet presets">
        {options.map(([stage,label])=><button type="button" key={stage} disabled={locked} onClick={()=>pickScenario(stage)}>{label}</button>)}
       </div>
      </details>
     </section>
    </div>
    {feed?.evacuation&&<section className="fc-emergency" aria-label="Simulated mask emergency outputs">
     <h2>Building evacuation · all {feed.evacuation.floorCount} levels</h2>
     <ul>{feed.readings.filter(mask=>mask.emergencyAlert==='evacuate').map(mask=><li key={mask.id}>
      <strong>{mask.id}</strong><span>Evacuate{mask.sos?' · SOS':''}</span>
      <small>{maskGuidanceLabel(usableFeed&&mask.fresh?mask.guidance:null)}</small>
     </li>)}</ul>
    </section>}
    {preview&&<details className="fc-details fc-packet"><summary>Sent request</summary><pre>{JSON.stringify(preview,null,2)}</pre></details>}
   </form>
  </section>
 </main>;
}
