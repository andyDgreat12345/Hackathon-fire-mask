import assert from 'node:assert/strict';
import test from 'node:test';
import venue from '../../public/models/escape/whole/venue.json' with {type:'json'};
import {buildVenuePacket,consoleRows,contract,parseVenueBatch,venueCoordinate,venuePositionLimits} from '../../backends/supabase-v2/functions/firemask-venue-live/packets.mjs';
import {exerciseDetectorEvents} from '../../lib/operations/venue-alarm.mjs';
import {resolveExerciseAirAlarm,analyzeVenueFeed} from '../../lib/operations/venue-feed.mjs';
import {buildVenueWalkthrough,walkthroughAlarmRoom} from '../../lib/operations/venue-fleet-walk.mjs';
import {calculateVenueGuidance} from '../../lib/operations/venue-guidance.mjs';
import {matchVenueMotionFix,venueMotionPosition} from '../../lib/operations/venue-motion.mjs';
import {buildVenueReview} from '../../lib/operations/venue-review.mjs';
import {buildVenueSmokeNetwork} from '../../lib/operations/venue-smoke.mjs';

const graph=buildVenueReview(venue),network=buildVenueSmokeNetwork(venue,graph);
const now=Date.UTC(2026,11,4,4);
const runId='8a3c980e-6ba2-46a9-98d0-3a3a6932b54a';
const alarmEvents=exerciseDetectorEvents(walkthroughAlarmRoom,now-15000,true);
const send=(rows,time=now)=>rows.map(row=>buildVenuePacket(row,new Date(time).toISOString()));
const analyze=(packets,time=now)=>analyzeVenueFeed(venue,graph,packets,time,{network,alarmEvents});

test('all five masks guide from their own starts through gates to outdoor checkpoints using raw live packets',()=>{
 const steps=buildVenueWalkthrough(venue,consoleRows(0));
 const expected=[
  ['doorway','route','route','doorway','doorway'],
  ['route','route','route','route','route'],
  ['stairs','stairs','stairs','stairs','route'],
  ['route','route','route','route','route'],
  Array(5).fill('exit'),
  Array(5).fill('outdoor'),
  Array(5).fill('outside'),
 ];
 const result=steps.map(({rows},index)=>{
  const time=now+index*5000,packets=send(rows,time);
  assert.ok(parseVenueBatch({contract,run_id:runId,sequence:index+1,packets,alarm_events:alarmEvents},time));
  const feed=analyze(packets,time);
  assert.equal(feed.evacuation.floorCount,8);
  assert.ok(feed.readings.every(mask=>mask.emergencyAlert==='evacuate'&&!mask.sos));
  assert.deepEqual(feed.readings.map(mask=>mask.guidance.phase),expected[index]);
  return feed.readings.map(mask=>mask.guidance);
 });
 assert.deepEqual(result[2].slice(0,4).map(item=>[item.cue.kind,item.cue.landing]),
  [['stairs','3F'],['stairs','3F'],['stairs','3F'],['stairs','2F']]);
 assert.ok(result[4].every(item=>item.cue.section==='exit'));
 assert.ok(result[5].every(item=>item.cue.section==='outdoor'));
 assert.ok(result[6].every(item=>item.cue.kind==='arrived'&&!item.route));
});

test('the receiver accepts modeled outdoor checkpoints and rejects coordinates beyond the exercise boundary',()=>{
 assert.deepEqual([venuePositionLimits.x[0],venuePositionLimits.y[0],venuePositionLimits.x[1],venuePositionLimits.y[1]],venue.geometryBounds);
 const packets=send(consoleRows(0));
 const batch={contract,run_id:runId,sequence:1,packets};
 for(const {point:[x,y]} of venue.outside){
  packets[0]={...packets[0],x,y,...venueCoordinate(x,y),height:0};
  assert.ok(parseVenueBatch(batch,now));
 }
 const x=venuePositionLimits.x[0]-1,y=packets[0].y;
 packets[0]={...packets[0],x,...venueCoordinate(x,y)};
 assert.equal(parseVenueBatch(batch,now),null);
});

test('a coarse or competing stair fix withholds the path, while a located stair can name a landing without a compass reading',()=>{
 const {at:[x,y,height]}=venueMotionPosition(venue,graph,{edgeId:'central-west-4F',progress:.46});
 const packets=send(consoleRows(0));
 packets[0]={...packets[0],x,y,height};
 const identified=analyze(packets,now+12000).readings[0];
 assert.equal(identified.guidance.phase,'stairs');
 assert.equal(identified.guidance.cue.kind,'stairs');
 assert.equal(identified.guidance.cue.facing,undefined);
 packets[0]={...packets[0],radius:20};
 assert.equal(analyze(packets).readings[0].guidance.phase,'unlocated');
 packets[0]={...packets[0],radius:5,fix_valid:false};
 const lost=analyze(packets).readings[0];
 assert.equal(lost.emergencyAlert,'evacuate');
 assert.equal(lost.guidance.route,null);
 assert.equal(lost.guidance.cue.kind,'location');
 const edge=graph.links.find(item=>item.id==='central-west-4F');
 const conflicting={...graph,links:[...graph.links,{...edge,id:edge.id+'-other'}]};
 const match=matchVenueMotionFix(venue,conflicting,{x,y,height,heightError:.35,radius:5},0);
 assert.equal(match.cursor,null);
});

test('a stair retreat is computed from the received position when smoke blocks the lower span',()=>{
 const {at:[x,y,height]}=venueMotionPosition(venue,graph,{edgeId:'central-west-4F',progress:.46});
 const fix={x,y,height,heightError:.35,radius:5};
 const {cursor}=matchVenueMotionFix(venue,graph,fix,0);
 assert.equal(cursor.direction,1);
 const solution=calculateVenueGuidance(venue,graph,fix,null,{walkCursor:cursor,
  smokeFlights:[{id:cursor.edgeId,from:'3F',to:'4F',fraction:.27,source:'forecast'}]});
 assert.equal(solution.evaluation.selected.landing.floor,'4F');
 assert.equal(solution.evaluation.selected.landing.retreat,true);
 assert.equal(solution.evaluation.selected.gate,7);
});

test('individual air hazards still stop only the wearers whose paths are blocked',()=>{
 const packets=send(consoleRows(4)),events=resolveExerciseAirAlarm(venue,graph,packets,'4F-west');
 const feed=analyzeVenueFeed(venue,graph,packets,now,{network,alarmEvents:events});
 assert.equal(feed.readings[0].guidance.gate,'East Gate 7');
 assert.deepEqual(feed.readings.filter(item=>item.guidance.phase==='blocked').map(item=>item.id),['FM-02','FM-03']);
 assert.ok(feed.readings.filter(item=>item.guidance.phase==='blocked').every(item=>!item.guidance.route));
});
