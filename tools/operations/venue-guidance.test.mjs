import assert from 'node:assert/strict';
import test from 'node:test';
import venue from '../../public/models/escape/whole/venue.json' with {type:'json'};
import {planContainment} from '../../lib/operations/plan-containment.mjs';
import {analyzeVenueAir,simulatedAirReading} from '../../lib/operations/venue-air.mjs';
import {calculateVenueGuidance} from '../../lib/operations/venue-guidance.mjs';
import {buildVenueReview} from '../../lib/operations/venue-review.mjs';
import {pointSegmentDistance,venueRouteTrace} from '../../lib/operations/venue-routing.mjs';
import {basementDrills} from '../../lib/operations/basement-drills.mjs';

const graph=buildVenueReview(venue);
const solve=(floor,point,fire=null,settings={})=>calculateVenueGuidance(venue,graph,
 {x:point[0],y:point[1],height:venue.floors.find(level=>level.id===floor).z,heightError:.35,radius:5},fire,settings);
const zone=id=>venue.zones.find(zone=>zone.id===id);
const west=venue.stairs.find(stair=>stair.id==='west-core').landings['2F'];
const fire={floor:'2F',point:west,radius:80};

test('each mapped room can hand off from a doorway to an exact hallway fix on its own floor',()=>{
 const rooms=venue.zones.filter(room=>!room.kind&&!room.displayOnly);
 assert.equal(rooms.length,37);
 for(const room of rooms){
  const {location,evaluation}=solve(room.floor,room.center);
  assert.equal(location.zone,room.id);
  assert.equal(evaluation.selected,null);
  assert.deepEqual(evaluation.options,[]);
  assert.equal(evaluation.guidance?.phase,'room',room.id);
  const {door,handoff}=evaluation.guidance;
  assert.equal(door.floor,room.floor);
  assert.equal(handoff.floor,room.floor);
  const next=solve(room.floor,handoff.point);
  assert.equal(next.location.label,'Hallway',room.id);
  assert.deepEqual(next.evaluation.selected.legs[0].points[0],handoff.point);
  assert.ok(next.evaluation.selected.outside,room.id);
 }
});

test('an arbitrary 4F hallway pin leads through the eastern stair stack when the 2F west landing burns',()=>{
 const pin=[2030,1632];
 const clear=solve('4F',pin);
 const {location,evaluation}=solve('4F',pin,fire);
 assert.equal(location.label,'Hallway');
 assert.equal(clear.evaluation.selected.gate,10);
 assert.equal(evaluation.selected.gate,7);
 assert.deepEqual(evaluation.selected.legs.map(leg=>leg.floor),['4F','3F','2F','1F']);
 assert.deepEqual(venueRouteTrace(venue,evaluation.selected)[0],[...pin,16]);
 assert.ok(evaluation.selected.legs[0].down.includes('east'));
 const second=evaluation.selected.legs.find(leg=>leg.floor===fire.floor);
 assert.ok(second.points.slice(1).every((end,i)=>pointSegmentDistance(fire.point,second.points[i],end)>fire.radius+5));
 assert.equal(solve('4F',pin,fire,{closedGates:[7]}).evaluation.selected,null);
});

test('a blocked doorway and an unmapped pin withhold directions',()=>{
 const room=zone('4F-central');
 const result=solve(room.floor,room.center);
 const {door}=result.evaluation.guidance;
 const fireAtDoor={floor:room.floor,point:door.point,radius:25};
 const blocked=solve(room.floor,room.center,fireAtDoor);
 assert.equal(blocked.evaluation.guidance?.phase,'room-blocked');
 assert.equal(blocked.evaluation.guidance.handoff,undefined);
 assert.equal(blocked.evaluation.selected,null);
 const unknown=solve('4F',[900,1350]);
 assert.equal(unknown.location.state,'unresolved');
 assert.equal(unknown.evaluation.selected,null);
});

test('public circulation routes start at their pins and the B2 closure drills keep their expected outcomes',()=>{
 for(const id of ['2F-concourse','b1-west-aisle','b2-plaza']){
  const {floor,center}=zone(id);
  const pin=[center[0]+8,center[1]+6];
  const {location,evaluation}=solve(floor,pin);
  assert.equal(location.state,'identified');
  assert.deepEqual(evaluation.selected.legs[0].points[0],pin);
 }
 for(const drill of basementDrills){
  const {floor,center}=zone('b2-plaza');
  assert.equal(solve(floor,center,null,drill).evaluation.selected?.gate??null,drill.gate);
 }
});

test('eleven new room doorways connect to both stair cores without cutting through other rooms',()=>{
 const rooms=venue.zones.filter(zone=>zone.simulatedDoor);
 assert.equal(rooms.length,11);
 assert.equal(rooms.filter(zone=>zone.floor==='5F').length,9);
 for(const room of rooms){
  const routes=venue.routes.filter(route=>route.zone===room.id);
  assert.deepEqual(routes.map(route=>route.gate),[10,7]);
  const doors=graph.links.filter(edge=>edge.kind==='door'&&edge.from===room.label);
  assert.equal(doors.length,1,room.id);
  assert.equal(doors[0].confidence,'exercise');
  assert.match(doors[0].label,/Simulated doorway/);
  const neighbors=venue.zones.filter(zone=>zone.floor===room.floor&&zone.id!==room.id&&!zone.kind);
  for(const route of routes){
   const points=route.legs[0].points;
   for(const [i,end] of points.slice(1).entries()){
    const start=points[i];
    for(let step=0;step<=20;step++){
     const point=start.map((value,axis)=>value+(end[axis]-value)*step/20);
     assert.ok(neighbors.every(zone=>!planContainment([zone.polygon],...point).inside),
      room.id+' at '+point.join(','));
    }
   }
  }
  const {guidance}=solve(room.floor,room.center).evaluation;
  assert.equal(guidance.door.simulated,true);
  const blocked=solve(room.floor,room.center,{floor:room.floor,point:guidance.door.point,radius:8});
  assert.equal(blocked.evaluation.guidance.phase,'room-blocked');
  assert.equal(blocked.evaluation.guidance.handoff,undefined);
 }
});

const floorsAndFires=[
 ['B2','b2-plaza','park-west-plaza'],['B1','b1-b','park-west-street'],
 ['1F','hall-3',null],['2F','2F-concourse','west-core'],
 ['3F','3F-central','central-west'],['4F','4F-central','central-west'],
 ['5F','5F-central','central-west'],['6F','6F-tulip','central-west'],
].map(([floor,origin,stair])=>({floor,origin,point:stair?venue.stairs.find(target=>target.id===stair).landings[floor]:
 venue.gates.find(gate=>gate.id===10).point,radius:floor.startsWith('B')?34:50}));
const closedGates=venue.gates.filter(gate=>gate.routeEvidence).map(gate=>gate.id);

function fromZone(zone,area,settings){
 const first=solve(zone.floor,zone.center,area,settings);
 const handoff=first.evaluation.guidance?.handoff;
 return handoff?solve(handoff.floor,handoff.point,area,settings):first;
}

test('an independently chosen fire on each level forces the expected alternate street gate',()=>{
 for(const {origin,...area} of floorsAndFires){
  const start=zone(origin);
  assert.equal(fromZone(start).evaluation.selected.gate,10,area.floor);
  assert.equal(fromZone(start,area).evaluation.selected.gate,area.floor==='1F'?1:7,area.floor);
 }
});

test('all 51 indoor starts × all 8 fire levels either avoid the hazard or hold; closed gates always hold',()=>{
 const starts=venue.zones.filter(zone=>zone.kind!=='outside');
 assert.equal(starts.length,51);
 for(const start of starts){
  assert.ok(fromZone(start).evaluation.selected,start.id);
  const clear = fromZone(start);
  for(const {origin,...area} of floorsAndFires){
   const result=fromZone(start,area);
   const route=result.evaluation.selected;
   if(route){
    const leg=route.legs.find(leg=>leg.floor===area.floor);
    assert.ok(leg?.points.every((point,i)=>pointSegmentDistance(area.point,leg.points[i-1]??point,point)>area.radius+5)??true,
     start.id+' crosses '+area.floor+' hazard');
    assert.ok(route.outside,start.id);
   }
   assert.equal(result.location.state,'identified',start.id);
   const closed=fromZone(start,area,{closedGates});
   assert.equal(closed.evaluation.selected,null,start.id+' · '+area.floor);
   assert.equal(closed.evaluation.guidance?.handoff,undefined,start.id);
   assert.equal(solve(clear.location.floor,clear.location.point,area,{closedGates}).evaluation.selected,null,start.id+' in hallway');
  }
 }
});

test('fire covering the shared B2 approach cuts off both routes with gates open',()=>{
 const start=zone('b2-plaza');
 const passage=graph.byId.get('b2-plaza-approach');
 const [a,b]=passage.points;
 const point=a.map((value,i)=>(value+b[i])/2);
 const result=fromZone(start,{floor:'B2',point,radius:20});
 assert.equal(result.evaluation.selected,null);
 assert.equal(result.evaluation.options.length,2);
 assert.ok(result.evaluation.options.every(option=>option.state==='danger'));
});

test('simulated air corroboration stays on the floor and changes the route without claiming a fire origin',()=>{
 const start=zone('4F-central');
 const [x,y]=west;
 const west1=simulatedAirReading('one','2F',[x-25,y],'elevated');
 const west2=simulatedAirReading('two','2F',[x+34,y+18],'elevated');
 const candidate=profiles=>analyzeVenueAir(profiles).regions;
 assert.equal(candidate([west1]).length,0);
 assert.equal(candidate([west1,{...west2,id:west1.id}]).length,0);
 assert.equal(candidate([west1,{...west2,floor:'3F'}]).length,0);
 assert.equal(candidate([west1,{...west2,point:[x+300,y]}]).length,0);
 assert.equal(candidate([west1,{...west2,status:'warming'}]).length,0);
 assert.equal(candidate([west1,{...west2,tvoc:45,eco2:9000}]).length,0);
 assert.equal(fromZone(start,null,{smoke:candidate([west1])}).evaluation.selected.gate,10);
 const regions=candidate([west1,west2]);
 assert.equal(regions.length,2);
 assert.ok(regions.every(area=>area.kind==='smoke'&&area.floor==='2F'));
 const reroute=fromZone(start,null,{smoke:regions});
 assert.equal(reroute.evaluation.selected.gate,7);
 assert.ok(reroute.evaluation.blockers.some(item=>item.reason==='Crosses suspected smoke'));
 const combined=fromZone(start,{floor:'1F',point:venue.gates.find(gate=>gate.id===7).point,radius:45},{smoke:regions});
 assert.equal(combined.evaluation.selected,null);
 assert.equal(combined.evaluation.guidance.phase,'room-blocked');
});
