import assert from 'node:assert/strict';
import test from 'node:test';
import venue from '../../public/models/escape/whole/venue.json' with {type:'json'};
import {analyzeVenueFeed,resolveExerciseAirAlarm} from '../../lib/operations/venue-feed.mjs';
import {exerciseDetectorEvents} from '../../lib/operations/venue-alarm.mjs';
import {buildVenuePacket,consoleRows} from '../../backends/supabase-v2/functions/firemask-venue-live/packets.mjs';
import {buildVenueSmokeNetwork} from '../../lib/operations/venue-smoke.mjs';
import {buildVenueReview} from '../../lib/operations/venue-review.mjs';

const graph=buildVenueReview(venue);
const time=Date.UTC(2026,11,3,10);
const stamp=new Date(time).toISOString();
const points=[[2030,1632,16],[1680,1540,16],[1680,1572,16],[2845,1506.5,12],[660,1150,0]];
const reports=points.map(([x,y,height],index)=>({
 mask_id:'FM-0'+(index+1),x,y,height,measured_at:stamp,received_at:stamp,height_error:.35,radius:5,heading:90,
 tvoc:45,eco2:475,sensor_ready:true,sos:index===0,fix_valid:true,
}));
const solve=(input,now=time)=>analyzeVenueFeed(venue,graph,input,now);

test('one elevated mask preserves the west route and a nearby peer reroutes SOS east',()=>{
 const single=reports.map(row=>row.mask_id==='FM-02'?{...row,tvoc:735}:row);
 const pair=single.map(row=>row.mask_id==='FM-03'?{...row,tvoc:750}:row);
 const warming=pair.map(row=>row.mask_id==='FM-03'?{...row,sensor_ready:false}:row);
 assert.equal(solve(single).status,'elevated');
 assert.equal(solve(single).readings[0].guidance.gate,'West Gate 10');
 assert.equal(solve(warming).evidenceMasks,0);
 const result=solve(pair);
 assert.equal(result.sourceMode,'synthetic_fixture');
 assert.equal(result.status,'corroborated');
 assert.equal(result.hazardFloor,'4F');
 assert.equal(result.fire,null);
 assert.equal(result.evidenceMasks,2);
 assert.equal(result.assessment.state,'possible');
 assert.deepEqual(result.assessment.elevatedMasks,['FM-02','FM-03']);
 assert.deepEqual(result.assessment.affectedFloors,['4F']);
 assert.equal(result.assessment.probability,null);
 assert.equal(result.evacuation,null);
 assert.equal(result.readings[0].guidance.gate,'East Gate 7');
 assert.equal(result.readings[3].location.label,'East room');
 assert.equal(result.readings[4].location.label,'Hall 3');
});

test('distant or warming devices and equivalent CO₂ cannot substitute for corroborating evidence',()=>{
 const broad=reports.map((row,i)=>({...row,tvoc:i===0||i===3?800:45,eco2:4500}));
 const result=solve(broad);
 assert.equal(result.assessment.state,'air_anomaly');
 assert.deepEqual(result.assessment.elevatedMasks,['FM-01','FM-04']);
 assert.equal(result.assessment.corroboratingMasks,0);
 assert.equal(result.evacuation,null);
 const warming=solve(broad.map(row=>({...row,sensor_ready:row.tvoc===45})));
 assert.equal(warming.assessment.state,'monitoring');
 assert.equal(warming.assessment.reporting,3);
});

test('a retained incident holds panel evacuation and source through clean and expired telemetry',()=>{
 const incident={id:'b6e11857-4d09-4dd4-b6b4-6fa2851c2613',opened_at:stamp};
 const alarmEvents=exerciseDetectorEvents('4F-west',time-15000,true);
 const clean=reports.map(row=>({...row,sos:false}));
 const elapsed=time+20*60*1000;
 const held=analyzeVenueFeed(venue,graph,clean,elapsed,{incident,alarmEvents});
 assert.equal(held.assessment.state,'confirmed');
 assert.equal(held.assessment.reporting,0);
 assert.equal(held.fire.floor,'4F');
 assert.equal(held.incident.id,incident.id);
 assert.ok(held.readings.every(row=>row.emergencyAlert==='evacuate'&&!row.guidance.route));
 const allClear=analyzeVenueFeed(venue,graph,clean,elapsed);
 assert.equal(allClear.evacuation,null);
 assert.equal(allClear.incident,null);
});

test('position loss and stale batches retain SOS while withholding route guidance',()=>{
 const missing=solve(reports.map((row,index)=>index===0?{...row,fix_valid:false}:row));
 const stale=solve(reports,time+33_000);
 for(const result of [missing,stale]){
  assert.equal(result.readings[0].sos,true);
  assert.equal(result.readings[0].fix,null);
  assert.equal(result.readings[0].guidance.route,null);
 }
 assert.equal(stale.status,'waiting');
});

test('only a fresh paired detector report locates the fire and starts the smoke projection',()=>{
 const network=buildVenueSmokeNetwork(venue,graph);
 const smoke={address:'3F-west/smoke',observed_at:new Date(time-45000).toISOString(),state:'alarm'};
 const heat={address:'3F-west/heat',observed_at:new Date(time-40000).toISOString(),state:'alarm'};
 const pending=analyzeVenueFeed(venue,graph,reports,time,{alarmEvents:[smoke],network});
 assert.equal(pending.alarm,'investigating');
 assert.equal(pending.fire,null);
 assert.equal(pending.smoke.rooms.length,0);
 const mismatch=analyzeVenueFeed(venue,graph,reports,time,{alarmEvents:[smoke,{...heat,address:'4F-west/heat'}],network});
 assert.equal(mismatch.fire,null);
 const paired=analyzeVenueFeed(venue,graph,reports,time,{alarmEvents:[smoke,heat],network});
 assert.equal(paired.alarm,'located');
 assert.equal(paired.fire.floor,'3F');
 assert.equal(paired.fire.label,'West room');
 assert.ok(paired.smoke.cells.some(cell=>cell.source==='forecast'&&cell.floor==='3F'));
 assert.equal(analyzeVenueFeed(venue,graph,reports,time+33000,{alarmEvents:[smoke,heat],network}).fire,null);
});

test('the editable air scenario needs a ready TVOC pair on the selected floor',()=>{
 const high=reports.map((row,i)=>({
  ...row,tvoc:i===1||i===2?750:45,eco2:2200,
 }));
 const alarm=resolveExerciseAirAlarm(venue,graph,high,'4F-west');
 assert.deepEqual(alarm.map(event=>event.address),['4F-west/smoke','4F-west/heat']);
 assert.deepEqual(resolveExerciseAirAlarm(venue,graph,high,'4F-west'),alarm);
 assert.deepEqual(resolveExerciseAirAlarm(venue,graph,high,'3F-west'),[]);
 assert.deepEqual(resolveExerciseAirAlarm(venue,graph,high.map((row,i)=>i===2?{...row,sensor_ready:false}:row),'4F-west'),[]);
 assert.deepEqual(resolveExerciseAirAlarm(venue,graph,high.map((row,i)=>i===2?{...row,tvoc:45}:row),'4F-west'),[]);
 assert.equal(resolveExerciseAirAlarm(venue,graph,high,'missing-room'),null);
});

test('a building alarm alerts all five masks and assigns a route from each wearer position',()=>{
 const network=buildVenueSmokeNetwork(venue,graph);
 const batch=consoleRows(0).map(row=>buildVenuePacket(row,stamp));
 const alarmEvents=exerciseDetectorEvents('3F-west',time-10000,true);
 const result=analyzeVenueFeed(venue,graph,batch,time,{alarmEvents,network});
 assert.deepEqual(result.evacuation,{scope:'building',floorCount:8});
 assert.equal(result.readings.filter(mask=>mask.sos).length,0);
 assert.equal(result.readings.filter(mask=>mask.emergencyAlert==='evacuate').length,5);
 assert.deepEqual(result.readings.map(mask=>mask.guidance.phase),['doorway','route','route','doorway','doorway']);
 assert.deepEqual(result.readings.map(mask=>mask.guidance.gate),
  ['West Gate 10','West Gate 10','West Gate 10','East Gate 7','West Gate 10']);
 assert.equal(new Set(result.readings.map(mask=>mask.guidance.route.legs[0].points[0].join(','))).size,5);
 assert.equal(result.readings[4].guidance.cue.kind,'room');
});

test('an active evacuation distinguishes blocked, unknown, and outside masks',()=>{
 const network=buildVenueSmokeNetwork(venue,graph);
 const outside=venue.zones.find(zone=>zone.kind==='outside');
 const origin=venue.zones.find(zone=>zone.id==='4F-west');
 const batch=consoleRows(4).map((row,index)=>buildVenuePacket(index===2?{...row,fixValid:false}:
  index===1?{...row,x:origin.center[0],y:origin.center[1]}:
  index===4?{...row,x:outside.center[0],y:outside.center[1],height:0}:row,stamp));
 const alarmEvents=exerciseDetectorEvents('4F-west',time-10000,true);
 const result=analyzeVenueFeed(venue,graph,batch,time,{alarmEvents,network});
 assert.deepEqual(result.readings.map(mask=>mask.guidance.phase),['route','blocked','unlocated','doorway','outside']);
 for(const mask of result.readings){
  assert.equal(mask.emergencyAlert,'evacuate');
  if(['blocked','unlocated','outside'].includes(mask.guidance.phase))assert.equal(mask.guidance.route,null);
 }
 const stale=analyzeVenueFeed(venue,graph,batch,time+33000,{alarmEvents,network});
 assert.ok(stale.evacuation);
 assert.ok(stale.readings.every(mask=>mask.emergencyAlert==='evacuate'&&!mask.guidance.route));
});

test('a recognized pending detector starts the building alert while withholding turn cues',()=>{
 const batch=consoleRows(0).map(row=>buildVenuePacket(row,stamp));
 const pending=analyzeVenueFeed(venue,graph,batch,time,{alarmEvents:exerciseDetectorEvents('3F-west',time-1000,false)});
 assert.equal(pending.alarm,'investigating');
 assert.equal(pending.fire,null);
 assert.equal(pending.evacuation.floorCount,8);
 assert.ok(pending.readings.every(mask=>mask.guidance.cue.kind==='pending'));
 const unknown=analyzeVenueFeed(venue,graph,batch,time,{alarmEvents:exerciseDetectorEvents('missing',time-1000,false)});
 assert.equal(unknown.evacuation,null);
 const cleared=analyzeVenueFeed(venue,graph,batch,time);
 assert.equal(cleared.evacuation,null);
 assert.ok(cleared.readings.every(mask=>!mask.emergencyAlert&&!mask.guidance));
});
