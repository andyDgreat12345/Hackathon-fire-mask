import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import test from 'node:test';
import {checkVenueRoutes,identifyVenueLocation,venueRoutePrompt,venueRouteTrace,venueFlightPath,visibleVenueFloors} from '../../lib/operations/venue-routing.mjs';
import {venueLayerPoint} from '../../lib/operations/szcec-layers.mjs';

const root=new URL('../../public/',import.meta.url);
const model=JSON.parse(readFileSync(new URL('models/escape/whole/venue.json',root),'utf8'));
const fix=([x,y],height=0,radius=20,heightError=.3)=>({x,y,height,radius,heightError});
const solve=(point,fire=null,closed=[])=>checkVenueRoutes(model,identifyVenueLocation(model,point),fire,closed);
const gate=(id)=>model.gates.find(g=>g.id===id);

test('trace covers nine 1F halls, eight evidenced gates, and retains 2 and 5 as display-only markers',()=>{
 const halls=model.zones.filter(z=>z.floor==='1F'&&z.id.startsWith('hall-'));
 assert.equal(halls.length,9);
 assert.equal(model.gates.length,10);
 assert.equal(model.routes.filter(r=>!r.provisional).length,14);
 assert.deepEqual(model.gates.filter(g=>!g.routeEvidence).map(g=>g.id),[2,5]);
 assert.equal(new Set(model.routes.map(r=>r.id)).size,model.routes.length);
 assert.equal(model.routes.length,74);
 for(const hall of halls){
  const pos=identifyVenueLocation(model,fix(hall.center));
  assert.equal(pos.zone,hall.id);
  assert.ok(checkVenueRoutes(model,pos,null).selected);
 }
 for(const route of model.routes){
  const last=route.legs.at(-1);
  assert.equal(last.floor,'1F');
  assert.deepEqual(last.points.at(-1),gate(route.gate).point);
  assert.ok(gate(route.gate).routeEvidence);
  if(!model.zones.find(zone=>zone.id===route.zone).simulatedDoor)
   assert.ok(statSync(new URL('models/escape/whole/voice/'+route.id+'.m4a',root)).size>1024);
 }
});

const independentPoints=[
 {hall:3,where:[710,1190],pair:[10,1]},
 {hall:2,where:[835,2120],pair:[9,10]},
 {hall:8,where:[3420,1190],pair:[7,6]},
 {hall:9,where:[3290,2140],pair:[7,8]},
];
for(const {hall,where,pair:[a,b]} of independentPoints){
 test('independent Hall '+hall+' sample reroutes away from each gate closure',()=>{
  const position=fix(where);
  const location=identifyVenueLocation(model,position);
  assert.equal(location.zone,'hall-'+hall);
  const initial=solve(position);
  for(const [blocked,expected] of [[a,b],[b,a]]){
   const result=solve(position,null,[blocked]);
   assert.equal(result.selected.gate,expected);
   assert.equal(result.options.find(r=>r.gate===blocked).state,'closed');
  }
  const distance=route=>route.legs.reduce((sum,leg)=>sum+leg.points.reduce((total,p,i)=>
   i===0?total:total+Math.hypot(p[0]-leg.points[i-1][0],p[1]-leg.points[i-1][1]),0),0);
  assert.equal(distance(initial.selected),Math.min(...initial.options.map(distance)));
 });
}

test('off-center fire overlap rejects Hall 9 south route on 1F only',()=>{
 const point=fix([3290,2140]);
 const fire={floor:'1F',point:[2870,2780],radius:45};
 const same=solve(point,fire), different=solve(point,{...fire,floor:'2F'});
 assert.equal(same.options.find(r=>r.gate===8).state,'danger');
 assert.equal(same.selected.gate,7);
 assert.equal(different.options.find(r=>r.gate===8).state,'eligible');
 assert.equal(different.selected.gate,solve(point).selected.gate);
});

test('ambiguous hall, conflicting height evidence and lost fix suppress route without guessing',()=>{
 const cases=[
  [fix([843,1180],0,40),['1F'],['hall-3','hall-4']],
  [fix([710,1190],3.75,20,5),['1F','2F'],[]],
  [null,[],[]],
 ];
 for(const [reading,floors,zones] of cases){
  const pos=identifyVenueLocation(model,reading);
  assert.equal(pos.state,'unresolved');
  assert.deepEqual(pos.floors,floors);
  assert.deepEqual(pos.zones,zones);
  assert.equal(checkVenueRoutes(model,pos,null).selected,null);
  assert.match(venueRoutePrompt(model,pos,null),/Location uncertain/);
 }
});

test('same XY on 2F cannot match 1F Hall 3 and public concourse uses explicit provisional stairs',()=>{
 const lower=identifyVenueLocation(model,fix([710,1190]));
 const upper=identifyVenueLocation(model,fix([710,1190],7.5));
 assert.equal(lower.zone,'hall-3');
 assert.notEqual(upper.zone,'hall-3');
 for(const [native,expectedZone] of [[[2310,1775],'2F-concourse'],[[2180,1310],'2F-north']]){
  const position=fix(venueLayerPoint(native,'2F','1F'),7.5,15);
  const location=identifyVenueLocation(model,position);
  assert.equal(location.zone,expectedZone);
  const fire={floor:'2F',point:model.stairs[0].landings['2F'],radius:80};
  const result=solve(position,fire);
  assert.equal(result.selected.stair,'east-core');
  assert.ok(result.selected.provisional);
  assert.deepEqual(result.selected.legs.map(l=>l.floor),['2F','1F']);
  for(const scenario of [
   {floor:'2F',point:model.stairs[1].landings['2F'],radius:80},
   {floor:'1F',point:model.stairs[1].landings['1F'],radius:80},
  ]){
   const eastBlocked=solve(position,scenario);
   assert.equal(eastBlocked.options.find(r=>r.stair==='east-core').state,'danger');
   assert.equal(eastBlocked.selected.stair,'west-core');
  }
 }
});

test('direct hazard or all gate closures with known location show no modeled path',()=>{
 const fix3=fix([710,1190]);
 const location=identifyVenueLocation(model,fix3);
 for(const result of [solve(fix3,{floor:'1F',point:[710,1190],radius:60}),solve(fix3,null,[1,10])]){
  assert.equal(location.zone,'hall-3');
  assert.equal(result.selected,null);
  assert.equal(result.options.length,2);
  assert.match(venueRoutePrompt(model,location,null),/No clear modeled route/);
 }
});

test('each upper-floor route joins adjacent storeys only via matched stair landings',()=>{
 for(const route of model.routes.filter(r=>r.legs.length>1)){
  for(const [i,leg] of route.legs.slice(0,-1).entries()){
   const next=route.legs[i+1];
   const flight=model.flights.find(f=>f.id===leg.down);
   assert.equal(flight.mode,'stairs');
   assert.equal(flight.from,leg.floor);
   assert.equal(flight.to,next.floor);
   assert.equal(Number(flight.from[0])-Number(flight.to[0]),1);
   const path=venueFlightPath(model,flight);
   assert.deepEqual(path[0].slice(0,2),leg.points.at(-1));
   assert.deepEqual(path.at(-1).slice(0,2),next.points[0]);
   assert.ok(path.some(([,,z])=>z>path.at(-1)[2]&&z<path[0][2]));
  }
  const trace=venueRouteTrace(model,route);
  assert.deepEqual(trace.at(-1),[...gate(route.gate).point,0]);
  assert.ok(trace.every((point,i)=>i===0||point[2]<=trace[i-1][2]));
 }
});

test('4F route responds to 2F stair and ground-gate hazards with floors above the wearer excluded',()=>{
 const zone=model.zones.find(z=>z.id==='4F-central');
 const reading=fix(zone.center,16,15);
 assert.equal(identifyVenueLocation(model,reading).zone,'4F-central');
 assert.equal(solve(reading).selected.gate,10);
 const westBlocked={floor:'2F',point:model.stairs[0].landings['2F'],radius:80};
 const reroute=solve(reading,westBlocked);
 assert.equal(reroute.selected.gate,7);
 assert.deepEqual(reroute.selected.legs.map(l=>l.floor),['4F','3F','2F','1F']);
 assert.equal(reroute.options.find(r=>r.gate===10).blockedOn,'2F');
 assert.equal(solve(reading,{...westBlocked,floor:'5F'}).selected.gate,10);
 assert.equal(solve(reading,{floor:'1F',point:gate(7).point,radius:65}).selected.gate,10);
 assert.equal(solve(reading,westBlocked,[7]).selected,null);
 assert.deepEqual(visibleVenueFloors(model,'4F','4F',true),['1F','2F','3F','4F']);
 assert.deepEqual(visibleVenueFloors(model,'2F','4F',true),['1F','2F','3F','4F']);
 assert.deepEqual(visibleVenueFloors(model,'5F','4F',true),['5F']);
});

test('all 5F and 6F meeting rooms resolve and have an exercise route',()=>{
 const rooms=model.zones.filter(zone=>['5F','6F'].includes(zone.floor));
 assert.equal(rooms.length,16);
 for(const zone of rooms){
  const id=zone.id;
  const floor=model.floors.find(f=>f.id===zone.floor);
  const reading=fix(zone.center,floor.z,12);
  const result=solve(reading);
  assert.equal(identifyVenueLocation(model,reading).zone,id);
  assert.ok(result.selected?.provisional);
  assert.equal(result.selected?.legs.length,Number(zone.floor[0]));
 }
});
