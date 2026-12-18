import assert from 'node:assert/strict';
import test from 'node:test';
import venue from '../../public/models/escape/whole/venue.json' with {type:'json'};
import {calculateVenueExercise,fullWalkDuration,fullWalkFire,walkVenueInterval,walkVenueUntilCue} from '../../lib/operations/venue-exercise.mjs';
import {buildVenueAlarmDrill} from '../../lib/operations/venue-alarm-drill.mjs';
import {buildVenueReview,locateVenueMotion,reviewVenueRoutes} from '../../lib/operations/venue-review.mjs';
import {buildVenueSmokeNetwork} from '../../lib/operations/venue-smoke.mjs';
import {calculateVenueVoice,coversVoiceCue,voiceInterrupt} from '../../lib/operations/venue-voice.mjs';

const graph=buildVenueReview(venue);
const network=buildVenueSmokeNetwork(venue,graph);
const heading=(degrees,observedAt=0)=>({degrees,accuracy:8,observedAt});
const hallway={x:2030,y:1632,height:16,heightError:.35,radius:5};
const room=venue.zones.find(zone=>zone.id==='4F-central');
const roomFix={...hallway,x:room.center[0],y:room.center[1]};
const solve=(fix,sample,time=0,fire=null)=>calculateVenueExercise(venue,graph,network,fix,fire,[],time,true,{heading:sample,walkRooms:true});

test('hallway guidance uses compass orientation and stops its distance at the next turn',()=>{
 for(const [degrees,turn] of [[0,'left'],[90,'around'],[180,'right'],[270,'straight']]){
  const cue=solve(hallway,heading(degrees)).voice;
  assert.equal(cue.turn,turn);
  assert.equal(cue.targetBearing,270);
  assert.equal(cue.meters,58);
  assert.equal(cue.gate,10);
  assert.match(cue.text,/forward about 58 meters toward the West upper stairs/);
 }
 assert.equal(solve(hallway,{...heading(300),planNorth:30}).voice.kind,'straight');
});

test('direction commands are withheld when the fix or compass is unreliable',()=>{
 for(const sample of [undefined,heading(270,21),heading(270,0),{...heading(270,20),accuracy:35}]){
  assert.equal(solve(hallway,sample,20).voice.kind,'heading');
 }
 assert.equal(solve(null,heading(270)).voice.kind,'location');
 assert.equal(solve({...hallway,radius:14},heading(270)).voice.kind,'location');
});

test('a blocked doorway replaces room departure voice with an SOS hold',()=>{
 assert.equal(solve(roomFix,undefined).voice.kind,'room');
 const fire={floor:'4F',point:[2110,1630],radius:18};
 const result=solve(roomFix,heading(180,15),15,fire);
 assert.equal(result.voice.kind,'room-hold');
 assert.match(result.voice.text,/SOS/);
 assert.equal(result.evaluation.selected,null);
});

test('a moving wearer gets a U-turn from the same hallway after the mask pair closes the west route',()=>{
 const drill=buildVenueAlarmDrill(venue,network,'3F-west');
 const input={fire:null,readings:drill.readings,useMasks:true,settings:{alarmEvents:drill.events,walkRooms:true}};
 const initial={fix:roomFix,trail:[],distance:0,gate:null,reroutes:0};
 const before=walkVenueInterval(venue,graph,network,initial,input,0,75);
 const after=walkVenueInterval(venue,graph,network,before,input,75,80);
 const cue=(state,time)=>calculateVenueExercise(venue,graph,network,state.fix,null,drill.readings,time,true,
  {...input.settings,walkCursor:state.cursor,heading:heading(state.heading,time)}).voice;
 assert.equal(cue(before,75).gate,10);
 const rerouted=cue(after,80);
 assert.equal(rerouted.gate,7);
 assert.equal(rerouted.turn,'around');
 assert.equal(rerouted.meters,103);
 assert.equal(after.reroutes,1);
});

test('stair instructions name the next landing and reverse when smoke blocks descent',()=>{
 const cursor={edgeId:'central-west-4F',progress:.4,direction:1};
 const location=locateVenueMotion(venue,graph,cursor);
 const cue=smokeFlights=>calculateVenueVoice(venue,
  {location,evaluation:reviewVenueRoutes(venue,graph,location,null,{smokeFlights})},heading(270),0);
 const clear=cue([]);
 assert.equal(clear.stairDirection,'down');
 assert.equal(clear.landing,'3F');
 assert.match(clear.text,/Continue on the West upper stairs down to floor 3/);
 const retreat=cue([{id:cursor.edgeId,from:'3F',to:'4F',fraction:.27,source:'forecast'}]);
 assert.equal(retreat.stairDirection,'up');
 assert.equal(retreat.landing,'4F');
 assert.match(retreat.text,/Turn back.*floor 4 landing/);
});

test('voice pacing keeps the wearer facing the closed route until the replacement is announced',()=>{
 const drill=buildVenueAlarmDrill(venue,network,'3F-west');
 const settings={alarmEvents:drill.events,walkRooms:true,voicePaced:true};
 const input={fire:null,readings:drill.readings,useMasks:true,settings};
 const initial={fix:roomFix,trail:[],distance:0,gate:null,reroutes:0};
 const before=walkVenueInterval(venue,graph,network,initial,input,0,79);
 const after=walkVenueInterval(venue,graph,network,before,input,79,80);
 assert.deepEqual(after.fix,before.fix);
 assert.equal(after.heading,before.heading);
 const snapshot=(state,time)=>calculateVenueExercise(venue,graph,network,state.fix,null,drill.readings,time,true,
  {...settings,walkCursor:state.cursor,heading:heading(state.heading,time)});
 const previous=snapshot(before,79), rerouted=snapshot(after,80);
 const route=result=>({gate:result.evaluation.selected.gate,edges:result.evaluation.selected.edgeIds});
 assert.equal(rerouted.voice.turn,'around');
 assert.equal(voiceInterrupt(route(previous),route(rerouted),rerouted.evaluation.blockers,previous.voice,rerouted.voice),'smoke');
 const forward=snapshot(walkVenueInterval(venue,graph,network,after,input,80,81),81);
 assert.equal(forward.voice.kind,'straight');
 assert.equal(coversVoiceCue(rerouted.voice,forward.voice),true);
});

test('distance changes and stair entry share one cue, while even same-exit smoke changes interrupt',()=>{
 const context={gate:10,edges:['corridor-1','west-stair']};
 const straight={kind:'straight',key:'straight',meters:10};
 assert.equal(coversVoiceCue(straight,{...straight,meters:9}),true);
 assert.equal(voiceInterrupt(context,context,[{id:'nearby',state:'danger'}],straight,straight),null);
 assert.equal(voiceInterrupt(context,{gate:10,edges:['corridor-1','east-stair']},
  [{id:'west-stair',state:'danger'}],straight,straight),'smoke');
 assert.equal(voiceInterrupt(context,{gate:null,edges:[]},[],straight,{kind:'room-hold',key:'room-hold'}),'stop');

 const flight={edgeId:'central-west-4F',direction:1};
 const cue=progress=>{
  const location=locateVenueMotion(venue,graph,{...flight,progress});
  return calculateVenueVoice(venue,{location,evaluation:reviewVenueRoutes(venue,graph,location,null)},heading(270),0);
 };
 assert.equal(cue(0).landing,'3F');
 assert.equal(coversVoiceCue(cue(0),cue(.4)),true);
});

test('the full voice drill reroutes after smoke, announces each descent and reaches the outdoor checkpoint',()=>{
 const input={fire:fullWalkFire,readings:[],useMasks:true,settings:{walkRooms:true,voicePaced:true}};
 let state={fix:roomFix,trail:[],distance:0,gate:null,reroutes:0};
 const solve=(time)=>calculateVenueExercise(venue,graph,network,state.fix,input.fire,[],time,true,
  {...input.settings,walkCursor:state.cursor,heading:heading(state.heading??180,time)});
 let time=0,result=solve(time);
 assert.equal(result.voice.kind,'room');
 const route=result=>({gate:result.evaluation.selected?.gate??null,edges:result.evaluation.selected?.edgeIds??[]});
 const landings=[], gates=new Set(), finalSections=new Set();
 let interruption;
 while(time<fullWalkDuration&&!result.evaluation.outside){
  const next=walkVenueUntilCue(venue,graph,network,state,input,time,Math.min(time+8,fullWalkDuration),result);
  time=next.time;
  state=next.state;
  const updated=solve(time);
  if(voiceInterrupt(route(result),route(updated),updated.evaluation.blockers,result.voice,updated.voice)==='smoke'){
   interruption??={time,from:result.voice.gate,to:updated.voice.gate};
  }
  if(updated.voice.kind==='stairs'&&landings.at(-1)!==updated.voice.landing)landings.push(updated.voice.landing);
  if(updated.voice.gate)gates.add(updated.voice.gate);
  if(updated.voice.section==='exit')assert.match(updated.voice.text,/East Gate 7.*Go through the gate/);
  if(updated.voice.section==='outdoor')assert.match(updated.voice.text,/to the outdoor checkpoint/);
  if(['exit','outdoor'].includes(updated.voice.section))finalSections.add(updated.voice.section);
  result=updated;
 }
 assert.deepEqual(interruption,{time:22,from:10,to:7});
 assert.deepEqual([...gates],[10,7]);
 assert.deepEqual(landings,['3F','2F','1F']);
 assert.deepEqual([...finalSections],['exit','outdoor']);
 assert.equal(result.evaluation.outside,true);
 assert.equal(result.voice.kind,'arrived');
});
