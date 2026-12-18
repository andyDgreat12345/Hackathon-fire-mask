import assert from 'node:assert/strict';
import test from 'node:test';
import venue from '../../public/models/escape/whole/venue.json' with {type:'json'};
import {buildVenueAlarmDrill} from '../../lib/operations/venue-alarm-drill.mjs';
import {resolveVenueAlarm,venueAlarmAreas,venueDetectorAddress} from '../../lib/operations/venue-alarm.mjs';
import {simulatedAirReading} from '../../lib/operations/venue-air.mjs';
import {calculateVenueExercise} from '../../lib/operations/venue-exercise.mjs';
import {buildVenueReview} from '../../lib/operations/venue-review.mjs';
import {buildVenueSmokeNetwork} from '../../lib/operations/venue-smoke.mjs';

const west=venue.zones.find(zone=>zone.id==='3F-west');
const graph=buildVenueReview(venue);
const network=buildVenueSmokeNetwork(venue,graph);
const fix={x:2030,y:1632,height:16,heightError:.35,radius:5};
const event=(room,kind,atSecond,state='alarm')=>({address:venueDetectorAddress(room,kind),atSecond,state});
const westEvents=[event(west.id,'smoke',5),event(west.id,'heat',10)];
const raw=(id,point,atSecond)=>({...simulatedAirReading(id,'3F',point,'elevated'),atSecond});
const readings=[raw('A',[1680,1570],75),raw('B',[1680,1540],80)];
const solve=(time,alarmEvents=westEvents,useMasks=true,override=null)=>calculateVenueExercise(
 venue,graph,network,fix,override,readings,time,useMasks,{alarmEvents},
);
const selected=result=>result.evaluation.selected?.gate??null;

test('the automatic alarm resolves its addressed room and initiates smoke only after location',()=>{
 for(const [time,state] of [[0,'monitoring'],[5,'investigating'],[10,'investigating'],[14,'investigating']]){
  const result=solve(time);
  assert.equal(result.alarm.state,state);
  assert.equal(result.fire,null);
  assert.deepEqual(result.smoke.cells,[]);
  assert.equal(selected(result),null);
  assert.equal(result.location.state,'identified');
 }
 const located=solve(15);
 assert.equal(located.alarm.state,'located');
 assert.deepEqual(located.alarm.observations.map(report=>[report.kind,report.floor,report.room]),
  [['smoke','3F','West room'],['heat','3F','West room']]);
 assert.equal(located.alarm.origin.id,west.id);
 assert.deepEqual(located.fire.point,west.center);
 assert.equal(located.fire.startedAt,15);
 assert.equal(located.fire.source,'alarm');
 assert.equal(located.smoke.rooms[0].id,west.id);
 assert.equal(selected(located),10);
});

test('alarm mode changes routes as nearby masks corroborate smoke, then preserves an SOS fix when paths close',()=>{
 assert.equal(solve(75).air.regions.length,0);
 assert.equal(selected(solve(75)),10);
 const updated=solve(80);
 assert.equal(updated.air.regions.length,2);
 assert.equal(selected(updated),7);
 assert.equal(selected(solve(80,westEvents,false)),10);
 const closed=solve(150);
 assert.equal(selected(closed),null);
 assert.equal(closed.location.state,'identified');
 assert.ok(closed.smoke.cells.every(cell=>['3F','4F','5F','6F'].includes(cell.floor)));
 assert.equal(solve(0).fire,null);
});

test('repeat, unmapped, late, trouble and cross-room signals cannot identify the source',()=>{
 for(const bad of [
  event(west.id,'smoke',10),
  event('missing-room','heat',10),
  event(west.id,'heat',60),
  event(west.id,'heat',10,'trouble'),
  event('3F-east','heat',10),
 ]){
  const result=solve(70,[westEvents[0],bad]);
  assert.equal(result.alarm.state,'investigating');
  assert.deepEqual(result.smoke.cells,[]);
  assert.equal(result.fire,null);
 }
});

test('competing rooms in the same window keep the origin open and later pairs leave the earlier decision in place',()=>{
 const competing=[...westEvents,event('3F-east','smoke',7),event('3F-east','heat',12)];
 const result=solve(80,competing);
 assert.equal(result.alarm.state,'conflict');
 assert.deepEqual(result.alarm.candidates.map(room=>room.id),['3F-west','3F-east']);
 assert.equal(result.fire,null);
 assert.equal(result.air.regions.length,0);
 assert.equal(selected(result),null);
 const later=resolveVenueAlarm(venue,[...westEvents,event('3F-east','smoke',22),event('3F-east','heat',30)],80);
 assert.equal(later.origin.id,west.id);
 const custom={floor:west.floor,point:west.center,radius:30,startedAt:20};
 assert.deepEqual(solve(30,[],true,custom).fire,custom);
});


test('every modeled indoor origin on B2 through 6F is located by detector events and receives local corroboration',()=>{
 const areas=venueAlarmAreas(venue);
 assert.equal(areas.length,51);
 assert.deepEqual(new Set(areas.map(area=>area.floor)),new Set(['B2','B1','1F','2F','3F','4F','5F','6F']));
 for(const area of areas){
  const drill=buildVenueAlarmDrill(venue,network,area.id);
  const snapshot=(time)=>calculateVenueExercise(venue,graph,network,fix,null,drill.readings,time,true,{alarmEvents:drill.events});
  const early=snapshot(drill.locatedAt-5);
  assert.equal(early.alarm.state,'investigating',area.id);
  assert.equal(early.fire,null,area.id);
  const identified=snapshot(drill.locatedAt);
  assert.equal(identified.alarm.origin.id,area.id);
  assert.equal(identified.fire.floor,area.floor);
  assert.deepEqual(identified.fire.point,area.center);
  assert.ok(drill.readings.length>=2,area.id);
  assert.ok(drill.readings.every(reading=>reading.atSecond>drill.locatedAt&&reading.floor===area.floor),area.id);
  const first=snapshot(drill.firstPair);
  assert.ok(first.air.regions.length>=2,area.id);
  const complete=snapshot(240);
  assert.equal(complete.air.regions.length,drill.readings.length,area.id);
  assert.ok(complete.smoke.cells.length>0,area.id);
 }
 assert.equal(buildVenueAlarmDrill(venue,network,'outside-east'),null);
});

test('selectable Hall 3 and B2 scenarios update routes differently once their synthetic masks report',()=>{
 const schedule=id=>buildVenueAlarmDrill(venue,network,id);
 const result=(input,fix,time,useMasks)=>calculateVenueExercise(
  venue,graph,network,fix,null,input.readings,time,useMasks,{alarmEvents:input.events},
 );
 const hall=schedule('hall-3');
 assert.equal(selected(result(hall,fix,100,true)),7);
 assert.equal(selected(result(hall,fix,100,false)),10);
 const basement=schedule('b2-plaza');
 const basementFix={x:2230,y:1173,height:-7.5,heightError:.35,radius:5};
 assert.equal(selected(result(basement,basementFix,basement.firstPair,false)),7);
 assert.equal(selected(result(basement,basementFix,basement.firstPair,true)),null);
});
