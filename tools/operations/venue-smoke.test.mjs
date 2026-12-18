import assert from 'node:assert/strict';
import test from 'node:test';
import venue from '../../public/models/escape/whole/venue.json' with {type:'json'};
import {simulatedAirReading} from '../../lib/operations/venue-air.mjs';
import {calculateVenueExercise} from '../../lib/operations/venue-exercise.mjs';
import {buildVenueReview} from '../../lib/operations/venue-review.mjs';
import {buildVenueSmokeNetwork} from '../../lib/operations/venue-smoke.mjs';

const graph=buildVenueReview(venue);
const network=buildVenueSmokeNetwork(venue,graph);
const fire={floor:'3F',point:venue.zones.find(zone=>zone.id==='3F-west').center,radius:45};
const fix={x:2030,y:1632,height:16,heightError:.35,radius:5};
const [wx,wy]=venue.stairs.find(stair=>stair.id==='central-west').landings['3F'];
const [ex,ey]=venue.gates.find(gate=>gate.id===7).point;
const packet=(id,floor,point,atSecond)=>({...simulatedAirReading(id,floor,point,'elevated'),atSecond});
const readings=[packet('A','3F',[wx,wy+30],60),packet('B','3F',[wx,wy],65)];
const gatePackets=[packet('C','1F',[ex-30,ey],110),packet('D','1F',[ex-65,ey+18],115)];
const solve=(time,useMasks=true,packets=readings,area=fire,settings={})=>calculateVenueExercise(venue,graph,network,
 fix,area,packets,time,useMasks,settings);
const gate=result=>result.evaluation.selected?.gate??null;
const empty={cells:[],rooms:[],flights:[]};
const elevation=floor=>venue.floors.find(level=>level.id===floor).z;

test('forecast leaves the source room through the hallway and travels upward in the stair by default',()=>{
 const early=solve(0,false).smoke;
 assert.deepEqual(early.rooms.map(room=>room.id),['3F-west']);
 assert.equal(early.cells.length,1);
 assert.equal(early.flights.length,0);
 const hall=solve(60,false).smoke;
 assert.ok(hall.cells.length>early.cells.length);
 assert.ok(hall.cells.some(cell=>cell.floor==='3F'&&cell.point[1]===1630));
 assert.ok(hall.cells.every(cell=>cell.floor==='3F'));
 const crossing=solve(90,false).smoke;
 const up=crossing.flights.find(flight=>flight.id==='central-west-4F');
 assert.equal(up.from,'3F');
 assert.equal(up.to,'4F');
 assert.ok(up.fraction>0&&up.fraction<1);
 assert.ok(crossing.cells.every(cell=>cell.floor==='3F'));
 const later=solve(115,false).smoke;
 assert.ok(later.cells.some(cell=>cell.floor==='4F'));
 assert.ok(later.flights.find(flight=>flight.id==='central-west-4F').fraction===1);
 assert.ok(later.flights.every(flight=>elevation(flight.from)<elevation(flight.to)));
});

test('the second nearby reading reroutes early and rising smoke eventually blocks both routes',()=>{
 assert.equal(solve(59).air.observations.length,0);
 const one=solve(60);
 assert.equal(one.air.observations[0].state,'elevated');
 assert.equal(one.air.regions.length,0);
 assert.equal(gate(one),10);
 const corroborated=solve(65);
 assert.equal(corroborated.air.regions.length,2);
 assert.equal(gate(corroborated),7);
 assert.equal(gate(solve(65,false)),10);
 assert.ok(corroborated.evaluation.blockers.some(block=>block.reason==='Crosses suspected smoke'));
 assert.ok(solve(90).smoke.cells.some(cell=>cell.source==='mask'&&cell.floor==='4F'));
 const caught=solve(135);
 assert.equal(gate(caught),null);
 assert.equal(caught.location.state,'identified');
 assert.equal(gate(solve(135,false)),7);
 assert.equal(gate(solve(0)),10);
});

test('the old gate reports remain unlinked and cannot paint smoke below a 3F fire',()=>{
 const withGate=solve(240,true,[...readings,...gatePackets]);
 const localOnly=solve(240,true,readings);
 assert.deepEqual(withGate.smoke,localOnly.smoke);
 assert.ok(withGate.air.observations.filter(reading=>reading.floor==='1F').every(reading=>reading.state==='unlinked'));
 assert.ok(withGate.air.regions.every(region=>region.floor==='3F'));
 assert.ok(withGate.smoke.cells.every(cell=>elevation(cell.floor)>=elevation(fire.floor)));
});

test('downward transport only occurs when the drill explicitly adds downward airflow',()=>{
 const below=venue.stairs.find(stair=>stair.id==='west-core');
 const source={floor:'2F',point:below.landings['2F'],radius:30};
 assert.equal(solve(55,false,[],source).smoke.cells.some(cell=>cell.floor==='1F'),false);
 const explicit=solve(55,false,[],source,{downwardAirflow:true});
 assert.ok(explicit.smoke.cells.some(cell=>cell.floor==='1F'));
 assert.deepEqual(explicit.smoke.flights.filter(flight=>flight.id==='west-core-2F').map(flight=>[flight.from,flight.to]),[['2F','1F']]);
});

test('without an identified fire, or before ignition, readings remain visible as unlinked VOC alerts',()=>{
 for(const source of [null,{...fire,startedAt:100}]){
  const result=solve(70,true,readings,source);
  assert.deepEqual(result.smoke,empty);
  assert.equal(result.air.regions.length,0);
  assert.ok(result.air.observations.every(reading=>reading.state==='unlinked'));
  assert.equal(gate(result),10);
 }
 const old=solve(165,true,readings,{...fire,startedAt:100});
 assert.equal(old.air.regions.length,0);
 assert.equal(solve(100,false,[],{...fire,startedAt:100}).smoke.rooms[0].id,'3F-west');
});

test('warm-up, unsynchronized, premature and cross-floor samples do not corroborate the report',()=>{
 for(const group of [
  [readings[0],{...readings[1],floor:'4F'}],
  [readings[0],{...readings[1],atSecond:121}],
  [readings[0],{...readings[1],status:'warming'}],
  [packet('C','3F',[2465,1570],60),packet('D','3F',[2465,1540],65)],
 ]){
  const result=solve(125,true,group);
  assert.equal(result.air.regions.length,0);
  assert.ok(result.smoke.cells.every(cell=>cell.source==='forecast'));
 }
});
