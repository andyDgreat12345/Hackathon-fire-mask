import assert from 'node:assert/strict';
import test from 'node:test';
import venue from '../../public/models/escape/whole/venue.json' with {type:'json'};
import {calculateVenueExercise,walkVenueInterval} from '../../lib/operations/venue-exercise.mjs';
import {buildVenueAlarmDrill} from '../../lib/operations/venue-alarm-drill.mjs';
import {buildVenueReview,locateVenueMotion,reviewVenueRoutes} from '../../lib/operations/venue-review.mjs';
import {buildVenueSmokeNetwork} from '../../lib/operations/venue-smoke.mjs';
import {venueMotionPosition,advanceVenueMotion} from '../../lib/operations/venue-motion.mjs';
import {planContainment} from '../../lib/operations/plan-containment.mjs';
import {venueRouteTrace} from '../../lib/operations/venue-routing.mjs';

const graph=buildVenueReview(venue);
const network=buildVenueSmokeNetwork(venue,graph);
const clock=buildVenueAlarmDrill(venue,network,'3F-west');
const input={fire:null,readings:clock.readings,useMasks:true,settings:{alarmEvents:clock.events}};
const initial=()=>({fix:{x:2030,y:1632,height:16,heightError:.35,radius:5},trail:[],distance:0,gate:null,reroutes:0});
const advance=(state,from,to)=>walkVenueInterval(venue,graph,network,state,input,from,to);
const evaluate=(state,time)=>calculateVenueExercise(venue,graph,network,state.fix,input.fire,input.readings,time,true,
 {...input.settings,walkCursor:state.cursor});

test('live alarm walker advances along the west hall, then turns at the same position when masks cut the route',()=>{
 const waiting=advance(initial(),0,14);
 assert.equal(waiting.distance,0);
 const before=advance(waiting,14,79);
 assert.equal(evaluate(before,79).evaluation.selected.gate,10);
 assert.ok(before.distance>50);
 const state=evaluate(before,80);
 assert.equal(state.evaluation.selected.gate,7);
 assert.deepEqual(venueRouteTrace(venue,state.evaluation.selected)[0],[before.fix.x,before.fix.y,before.fix.height]);
 const after=advance(before,79,80);
 assert.equal(after.reroutes,1);
 assert.equal(after.cursor.edgeId,before.cursor.edgeId);
 assert.ok(after.cursor.progress<before.cursor.progress);
 const stopped=advance(after,80,160);
 const later=advance(stopped,160,180);
 assert.deepEqual(later.fix,stopped.fix);
 assert.equal(evaluate(later,180).evaluation.selected,null);
 assert.equal(evaluate(later,180).location.state,'identified');
 const replayed=advance(initial(),0,80);
 assert.deepEqual(replayed.fix,after.fix);
});

test('a partially smoke-filled stair can be retraced to a viable landing from exact height',()=>{
 const cursor={edgeId:'central-west-4F',progress:.4,direction:1};
 const location=locateVenueMotion(venue,graph,cursor);
 assert.ok(location.at[2]>12&&location.at[2]<16);
 const plume={id:cursor.edgeId,from:'3F',to:'4F',fraction:.27,source:'forecast'};
 const solved=reviewVenueRoutes(venue,graph,location,null,{smokeFlights:[plume]});
 assert.equal(solved.selected.landing.floor,'4F');
 assert.equal(solved.selected.landing.retreat,true);
 assert.equal(solved.selected.gate,7);
 assert.deepEqual(solved.selected.travel[0].a,location.at);
 const step=advanceVenueMotion(venue,solved.selected.travel,1);
 assert.ok(step.cursor.progress<cursor.progress);
 assert.equal(step.cursor.direction,-1);
 const next=venueMotionPosition(venue,graph,step.cursor);
 assert.ok(next.at[2]>location.at[2]);
 const trapped=locateVenueMotion(venue,graph,{...cursor,progress:.9});
 assert.equal(reviewVenueRoutes(venue,graph,trapped,null,{smokeFlights:[plume]}).selected,null);
});

test('walking finishes at the modeled outdoor checkpoint and invalid link telemetry holds',()=>{
 const cursor={edgeId:'exterior-10',progress:.95};
 const location=locateVenueMotion(venue,graph,cursor);
 const route=reviewVenueRoutes(venue,graph,location,null).selected;
 assert.equal(route.gate,10);
 const walked=advanceVenueMotion(venue,route.travel,15);
 const completed=locateVenueMotion(venue,graph,walked.cursor);
 assert.deepEqual(completed.at,[...venue.outside.find(mark=>mark.gate===10).point,0]);
 assert.equal(reviewVenueRoutes(venue,graph,completed,null).outside,true);
 const missing=locateVenueMotion(venue,graph,{edgeId:'unknown',progress:.5});
 assert.equal(missing.state,'unresolved');
});


const atRoom=room=>{
 const [x,y]=room.center;
 const height=venue.floors.find(level=>level.id===room.floor).z;
 return {...initial(),fix:{x,y,height,heightError:.35,radius:5}};
};
const plain={fire:null,readings:[],useMasks:true,settings:{}};
const solveRoom=(state,scenario,time)=>calculateVenueExercise(venue,graph,network,state.fix,scenario.fire,
 scenario.readings,time,scenario.useMasks,{...scenario.settings,walkCursor:state.cursor,walkRooms:true});
const inside=(room,state)=>planContainment([room.polygon],state.fix.x,state.fix.y).inside;

test('each of 37 room starts walks continuously through a modeled doorway without a handoff input',()=>{
 const rooms=venue.zones.filter(room=>!room.kind&&!room.displayOnly);
 assert.equal(rooms.length,37);
 for(const room of rooms){
  let state=atRoom(room),exited=false;
  const start=solveRoom(state,plain,0);
  assert.equal(start.evaluation.guidance.phase,'room',room.id);
  assert.equal(start.evaluation.selected,null,room.id);
  for(let time=1;time<=240;time++){
   const previous=state.fix;
   state=walkVenueInterval(venue,graph,network,state,plain,time-1,time);
   const moved=Math.hypot(state.fix.x-previous.x,state.fix.y-previous.y)*.165;
   assert.ok(moved<=.881,room.id+' walked farther than one step');
   if(inside(room,state))continue;
   const hallway=solveRoom(state,plain,time);
   assert.equal(hallway.location.state,'identified',room.id);
   assert.equal(hallway.evaluation.guidance,undefined,room.id);
   assert.ok(hallway.evaluation.selected,room.id);
   exited=true;
   break;
  }
  assert.ok(exited,room.id+' never reached a hallway');
 }
});

test('smoke reaching the doorway during an approach holds the tracked wearer inside the room',()=>{
 const room=venue.zones.find(zone=>zone.id==='4F-central');
 const scenario={...plain,fire:{floor:'4F',point:[2110,1630],radius:18}};
 const start=atRoom(room);
 const moving=walkVenueInterval(venue,graph,network,start,scenario,0,4);
 assert.ok(inside(room,moving));
 assert.ok(moving.distance>0);
 const blocked=walkVenueInterval(venue,graph,network,moving,scenario,4,15);
 assert.deepEqual(blocked.fix,moving.fix);
 const result=solveRoom(blocked,scenario,15);
 assert.equal(result.location.state,'identified');
 assert.equal(result.location.zone,room.id);
 assert.equal(result.evaluation.guidance.phase,'room-blocked');
 assert.equal(result.evaluation.selected,null);
 assert.ok(result.smoke.cells.some(cell=>cell.floor==='4F'));
 const fireOnly=calculateVenueExercise(venue,graph,null,blocked.fix,scenario.fire,[],15,true,
  {walkCursor:blocked.cursor,walkRooms:true});
 assert.equal(fireOnly.evaluation.guidance.phase,'room');
 const released=walkVenueInterval(venue,graph,network,blocked,plain,15,40);
 assert.deepEqual(released.trail[0],[blocked.fix.x,blocked.fix.y,blocked.fix.height]);
 assert.equal(inside(room,released),false);
});

test('the default room walk reaches the hallway before the mask-driven reroute',()=>{
 const room=venue.zones.find(zone=>zone.id==='4F-central');
 const before=advance(atRoom(room),0,75);
 const after=advance(before,75,80);
 assert.equal(inside(room,before),false);
 assert.equal(evaluate(before,75).evaluation.selected.gate,10);
 assert.equal(evaluate(after,80).evaluation.selected.gate,7);
 assert.equal(after.reroutes,1);
});
