import {resolveVenueAlarm} from './venue-alarm.mjs';
import {calculateVenueGuidance} from './venue-guidance.mjs';
import {advanceVenueMotion,venueMotionPosition} from './venue-motion.mjs';
import {calculateVenueVoice,coversVoiceCue,movingBearing,voiceInterrupt} from './venue-voice.mjs';
import {simulateVenueSmoke} from './venue-smoke.mjs';

export const fullWalkDuration=780;
export const fullWalkFire={floor:'4F',point:[1680,1540],radius:30,startedAt:22,spreadStopsAt:36};

export function calculateVenueExercise(model,graph,network,fix,fire,readings,time,useMasks,settings){
 const alarm=resolveVenueAlarm(model,settings.alarmEvents,time);
 const room=alarm?.origin;
 const locatedFire=room?{floor:room.floor,point:room.point,radius:45,startedAt:room.decidedAt,
  label:room.floor+' · '+room.label,source:'alarm'}:null;
 const activeFire=fire&&(fire.startedAt??0)<=time?fire:locatedFire;
 const {air,smoke}=simulateVenueSmoke(network,activeFire,readings,time,useMasks,settings.downwardAirflow);
 const guidance=calculateVenueGuidance(model,graph,fix,activeFire,{...settings,
  smoke:smoke.cells,smokeRooms:smoke.rooms,smokeFlights:smoke.flights,
 });
 if(alarm&&!activeFire){
  const reason=alarm.state==='conflict'?'The alarm reports competing source rooms.':
   alarm.state==='investigating'?'The panel is checking which room triggered the alarm.':
   'Waiting for a building alarm.';
  guidance.evaluation={selected:null,options:[],connections:[],blockers:[],reason};
 }
 const result={...guidance,air,smoke,alarm,fire:activeFire};
 return {...result,voice:model.id?null:calculateVenueVoice(model,result,settings.heading,time)};
}

// Use one-second steps so a walker replans before traversing any newly blocked segment.
export function walkVenueInterval(model,graph,network,state,input,from,to){
 let next={...state,trail:[]};
 for(let time=from+1;time<=to;time++){
  const solution=calculateVenueExercise(model,graph,network,next.fix,input.fire,input.readings,time,input.useMasks,
   {...input.settings,walkCursor:next.cursor,walkRooms:true});
  const doorway=solution.evaluation.guidance?.roomWalk;
  const route=solution.evaluation.selected??doorway;
  if(!route){
   if(solution.evaluation.outside)break;
   continue;
  }
  const rerouted=next.gate!==null&&next.gate!==route.gate;
  if(rerouted)next.reroutes++;
  next.gate=route.gate;
  // Keep the previous position and facing when the new route is first announced.
  if(rerouted&&input.settings.voicePaced)continue;
  const moved=advanceVenueMotion(model,route.travel,1);
  if(!moved)continue;
  next.trail.push(...(next.trail.length?moved.trail.slice(1):moved.trail));
  next.distance+=moved.walked;
  if(input.settings.voicePaced)next.heading=movingBearing(moved.trail,next.heading);
  next.cursor=moved.cursor?{...moved.cursor,roomId:doorway?solution.location.zone:undefined}:undefined;
  const position=next.cursor&&venueMotionPosition(model,graph,next.cursor);
  const [x,y,height]=position?position.at:moved.at;
  next.fix={x,y,height,heightError:.35,radius:5};
  if(position?.outside)break;
 }
 if(!input.settings.voicePaced)next.heading=movingBearing(next.trail,state.heading);
 return next;
}

// Advance uneventful stretches faster while retaining every routing decision and landing.
export function walkVenueUntilCue(model,graph,network,state,input,from,to,prior){
 let next=state,time=from;
 const trail=[];
 const route=result=>({gate:result.evaluation.selected?.gate??null,edges:result.evaluation.selected?.edgeIds??[]});
 for(;time<to;){
  next=walkVenueInterval(model,graph,network,next,input,time,time+1);
  time++;
  trail.push(...(trail.length?next.trail.slice(1):next.trail));
  const result=calculateVenueExercise(model,graph,network,next.fix,input.fire,input.readings,time,input.useMasks,
   {...input.settings,walkCursor:next.cursor,heading:{degrees:next.heading??180,accuracy:8,observedAt:time}});
  if(result.evaluation.outside||!coversVoiceCue(prior.voice,result.voice)||
   voiceInterrupt(route(prior),route(result),result.evaluation.blockers,prior.voice,result.voice))break;
  prior=result;
 }
 return {state:{...next,trail},time};
}
