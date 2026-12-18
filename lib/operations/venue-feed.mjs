import {analyzeVenueAir,exerciseTvocElevated} from './venue-air.mjs';
import {calculateVenueGuidance} from './venue-guidance.mjs';
import {exerciseDetectorEvents,resolveVenueAlarm,venueAlarmAreas} from './venue-alarm.mjs';
import {simulateVenueSmoke} from './venue-smoke.mjs';
import {matchVenueMotionFix} from './venue-motion.mjs';
import {calculateVenueVoice} from './venue-voice.mjs';

const freshSeconds=32;

function sampleVenueBatch(model,graph,reports,now){
 const current=now/1000;
 const devices=reports.map(report=>{
  const age=Math.max(0,current-Date.parse(report.measured_at)/1000);
  const fresh=age<=freshSeconds;
  const fix=fresh&&report.fix_valid?{x:report.x,y:report.y,height:report.height,heightError:report.height_error,radius:report.radius}:null;
  const motion=matchVenueMotionFix(model,graph,fix,age<=6?report.heading:undefined);
  const walkCursor=motion?.cursor??undefined;
  const routingFix=motion&&!walkCursor?null:fix;
  const {location}=calculateVenueGuidance(model,graph,routingFix,null,{walkCursor});
  const room=model.zones.find(zone=>zone.id===location.zone);
  return {report,fix,routingFix,walkCursor,motionKind:motion?.kind,location:{
   ...location,label:location.label??room?.label,
   ...(motion&&!walkCursor?{floors:motion.floors,reason:'Several modeled stairs or gates match the fix.'}:{}),
  },fresh,age};
 });
 const samples=devices.flatMap(({report,location,fix,age})=>location.state==='identified'&&fix&&!location.cursor?[{
  id:report.mask_id,floor:location.floor,point:[fix.x,fix.y],atSecond:current-age,
  tvoc:report.tvoc,eco2:report.eco2,status:report.sensor_ready?'ready':'warming',
 }]:[]);
 return {devices,samples};
}

// The chosen room belongs to the exercise setup. Its identity is separate from
// the same-floor evidence used to decide whether the exercise should start.
export function resolveExerciseAirAlarm(model,graph,reports,roomId){
 const room=venueAlarmAreas(model).find(zone=>zone.id===roomId);
 if(!room)return null;
 const measuredAt=Math.max(...reports.map(report=>Date.parse(report.measured_at)));
 const {samples}=sampleVenueBatch(model,graph,reports,measuredAt);
 const air=analyzeVenueAir(samples,measuredAt/1000);
 const corroborated=air.regions.some(region=>region.floor===room.floor);
 return corroborated?exerciseDetectorEvents(room.id,measuredAt-10000,true):[];
}

// Detector addresses supply the source room. Mask chemistry contributes smoke evidence.
/**
 * @param {any} model
 * @param {any} graph
 * @param {any[]} reports
 * @param {number} now
 * @param {{alarmEvents?:{address:string,observed_at:string,state:'alarm'|'trouble'}[],incident?:{id:string,opened_at:string}|null,network?:ReturnType<typeof import('./venue-smoke.mjs').buildVenueSmokeNetwork>|null}} [options]
 */
export function analyzeVenueFeed(model,graph,reports,now,{alarmEvents=[],incident=null,network=null}={}){
 const current=now/1000;
 const {devices,samples}=sampleVenueBatch(model,graph,reports,now);
 const air=analyzeVenueAir(samples,current);
 // Nearby independent devices can corroborate an anomaly. eCO₂ is displayed
 // for context. It is derived from the VOC sensor and does not add a vote.
 const events=alarmEvents.flatMap(({address,observed_at,state})=>{
  const age=now-Date.parse(observed_at);
  return age>=0&&(incident||age<=240000)?[{address,atSecond:Date.parse(observed_at)/1000,state}]:[];
 });
 const alarm=resolveVenueAlarm(model,events,current);
 const evacuation=alarm?.observations.some(event=>event.kind&&event.state==='alarm')?
  {scope:'building',floorCount:model.floors.length}:null;
 const origin=incident||devices.some(item=>item.fresh)?alarm?.origin:null;
 const fire=origin?{floor:origin.floor,point:origin.point,radius:45,startedAt:origin.decidedAt,
  label:origin.label,source:'alarm'}:null;
 const forecast=fire&&network?simulateVenueSmoke(network,fire,samples,current).smoke:{cells:[],rooms:[],flights:[]};
 const observed=air.regions.map(region=>({...region,source:'mask'}));
 const smoke={...forecast,cells:[...forecast.cells,...observed]};
 const routing={smoke:smoke.cells,smokeRooms:smoke.rooms,smokeFlights:smoke.flights,planRoomRoute:!!evacuation};
 const readings=devices.map(({report,fix,routingFix,walkCursor,motionKind,location,fresh,age})=>{
  const airState=air.observations.find(item=>item.id===report.mask_id)?.state??'unknown';
  let guidance=null;
  if(report.sos||evacuation){
   const solution=calculateVenueGuidance(model,graph,routingFix,fire,{...routing,walkCursor});
   const {evaluation}=solution;
   const route=evaluation.selected??evaluation.guidance?.planned??null;
   const door=evaluation.guidance?.door??null;
   const phase=evaluation.outside?'outside':location.state!=='identified'?'unlocated':
    door?'doorway':route?(motionKind??'route'):'blocked';
   let cue=calculateVenueVoice(model,solution,{degrees:report.heading,accuracy:8,observedAt:current-age},current);
   if(evacuation&&!fire&&(door||route))cue={
    kind:'pending',key:'source-unconfirmed',text:'Building evacuation alert. The fire location is unconfirmed. Follow the building evacuation instructions.',
   };
   if(evacuation&&!report.sos&&phase==='blocked')cue={
    kind:'hold',key:'evacuation-route-blocked',text:'The model has no clear route from your location. Building evacuation alert remains active.',
   };
   if(evacuation&&phase==='outside')cue={
    kind:'arrived',key:'outside-position',text:'Your mask reports a position outside the building.',
   };
   const reason=report.sos?evaluation.reason:evaluation.reason.replace(' SOS remains active.','');
   guidance={phase,route,door,alternatives:evaluation.selected?evaluation.options.filter(option=>option.state==='eligible'&&
     option.id!==evaluation.selected.id).slice(0,2):[],
    cue,reason,gate:route?model.gates.find(gate=>gate.id===route.gate)?.label??null:null};
  }
  return {id:report.mask_id,measuredAt:report.measured_at,receivedAt:report.received_at,fresh,fix,location,latitude:report.latitude,longitude:report.longitude,
   air:{tvoc:report.tvoc,eco2:report.eco2,state:airState},sos:report.sos,emergencyAlert:evacuation?'evacuate':null,heading:fix?report.heading:null,guidance};
 });
 const floor=observed[0]?.floor;
 const elevated=air.observations.filter(item=>item.state==='elevated').length;
 const ready=devices.filter(({fresh,report})=>fresh&&report.sensor_ready);
 const anomalies=ready.filter(({report})=>exerciseTvocElevated(report.tvoc));
 const floors=[...new Set(air.observations.filter(reading=>
  reading.state==='elevated'||reading.state==='possible-smoke').map(reading=>reading.floor))];
 const assessment={
  state:fire?'confirmed':evacuation?'panel_alarm':observed.length?'possible':anomalies.length?'air_anomaly':'monitoring',
  probability:null,
  reporting:ready.length,
  elevatedMasks:anomalies.map(({report})=>report.mask_id),
  affectedFloors:floors,
  corroboratingMasks:observed.length,
 };
 return {sourceMode:'synthetic_fixture',generatedAt:new Date(now).toISOString(),readings,
  status:observed.length?'corroborated':elevated?'elevated':readings.some(device=>device.fresh)?'monitoring':'waiting',
  hazardFloor:floor??null,smoke,evidenceMasks:observed.length,fire,alarm:alarm?.state??null,evacuation,
  assessment,incident:incident?{id:incident.id,openedAt:incident.opened_at}:null};
}
