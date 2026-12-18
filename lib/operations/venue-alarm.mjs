// Exercise panel addresses bind each detector to the modeled room that contains it.
const pairingWindow=25;
const comparisonWindow=5;
const devices=['smoke','heat'];
export const venueAlarmAreas=model=>model.zones.filter(zone=>zone.kind!=='outside'&&!zone.displayOnly);
export const venueDetectorAddress=(room,kind)=>room+'/'+kind;

export function exerciseDetectorEvents(room,start,includeHeat){
 const report=(kind,observed)=>({address:venueDetectorAddress(room,kind),
  observed_at:new Date(observed).toISOString(),state:/** @type {const} */ ('alarm')});
 const smoke=report('smoke',start);
 return includeHeat?[smoke,report('heat',start+5000)]:[smoke];
}

export function resolveVenueAlarm(model,events,time){
 if(!events?.length)return null;
 const registry=new Map(venueAlarmAreas(model)
  .flatMap(room=>devices.map(kind=>[venueDetectorAddress(room.id,kind),{room,kind}])));
 const seen=events.filter(event=>event.atSecond<=time).sort((a,b)=>a.atSecond-b.atSecond);
 const observations=[],latest=new Map(),pairs=new Map();
 let alarmRaised=false;
 for(const event of seen){
  const detector=registry.get(event.address);
  const room=detector?.room;
  observations.push({...event,kind:detector?.kind??null,floor:room?.floor??null,room:room?.label??null});
  if(event.state!=='alarm')continue;
  alarmRaised=true;
  if(!detector||pairs.has(room.id))continue;
  const opposite=detector.kind==='smoke'?'heat':'smoke';
  const previous=latest.get(venueDetectorAddress(room.id,opposite));
  if(previous!==undefined&&event.atSecond-previous<=pairingWindow)pairs.set(room.id,{room,at:event.atSecond});
  latest.set(event.address,event.atSecond);
 }
 const first=pairs.values().next().value;
 const decidedAt=first?first.at+comparisonWindow:Infinity;
 if(!alarmRaised)return {state:'monitoring',observations,origin:null,candidates:[]};
 if(time<decidedAt)return {state:'investigating',observations,origin:null,candidates:[]};
 const candidates=[...pairs.values()].filter(item=>item.at<=decidedAt).map(({room})=>({
  id:room.id,label:room.label,floor:room.floor,point:room.center,
 }));
 if(candidates.length>1)return {state:'conflict',observations,origin:null,candidates};
 return {state:'located',observations,origin:{...candidates[0],decidedAt},candidates};
}
