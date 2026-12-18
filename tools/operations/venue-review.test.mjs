import assert from 'node:assert/strict';
import test from 'node:test';
import venue from '../../public/models/escape/whole/venue.json' with {type:'json'};
import house from '../../public/models/escape/whole/review-house.json' with {type:'json'};
import {basementDrills} from '../../lib/operations/basement-drills.mjs';
import {buildVenueReview,reviewVenueRoutes} from '../../lib/operations/venue-review.mjs';
import {identifyVenueLocation,venueRouteTrace} from '../../lib/operations/venue-routing.mjs';

const graph=buildVenueReview(venue);
const find=(model,id)=>model.zones.find(zone=>zone.id===id);
function locate(model,id,point=null){
 const zone=find(model,id);
 const height=model.floors.find(f=>f.id===zone.floor).z;
 const [x,y]=point??zone.center;
 return identifyVenueLocation(model,{x,y,height,heightError:.3,radius:20});
}
const gallery=locate(venue,'4F-central');

test('independent Hall 3 holdout reroutes through the other published arrow after either terminal closes',()=>{
 const location=locate(venue,'hall-3',[710,1190]);
 assert.equal(location.zone,'hall-3');
 for(const [closed,expected] of [[1,10],[10,1]]){
  const result=reviewVenueRoutes(venue,graph,location,null,{closedGates:[closed]});
  assert.equal(result.selected.gate,expected);
  const calledOut=result.options.find(option=>option.gate===closed);
  const blocked=graph.byId.get(calledOut.blocker);
  assert.equal(blocked.kind,'exit');
  assert.equal(blocked.gate,closed);
  assert.equal(blocked.confidence,'drawing');
 }
 assert.equal(reviewVenueRoutes(venue,graph,location,null,{closedGates:[1,10]}).selected,null);
 assert.equal(reviewVenueRoutes(venue,graph,location,null,{mode:'documented'}).selected,null);
});

test('4F routes are continuous stair descents and either individual flight can be blocked',()=>{
 const cases=[
  {closedLinks:[],gate:10},{closedLinks:['central-west-4F'],gate:7},
  {closedLinks:['central-east-4F'],gate:10},
 ];
 for(const {closedLinks,gate} of cases){
  const result=reviewVenueRoutes(venue,graph,gallery,null,{closedLinks});
  assert.equal(result.selected.gate,gate);
  assert.deepEqual(result.selected.legs.map(l=>l.floor),['4F','3F','2F','1F']);
  assert.ok(closedLinks.every(id=>!result.selected.edgeIds.includes(id)));
  if(closedLinks.length)assert.ok(result.blockers.some(block=>block.id===closedLinks[0]&&block.state==='closed'));
  const trace=venueRouteTrace(venue,result.selected);
  assert.deepEqual(trace[0],[...gallery.point,16]);
  assert.deepEqual(trace.at(-1),[...venue.outside.find(g=>g.gate===gate).point,0]);
  assert.ok(trace.slice(1).every((point,i)=>point[2]<=trace[i][2]));
 }
 const both=reviewVenueRoutes(venue,graph,gallery,null,{closedLinks:['central-west-4F','central-east-4F']});
 assert.equal(both.selected,null);
 assert.equal(both.blockers.length,2);
});

test('source mode withholds the reconstructed route even after local review approval',()=>{
 const edge=graph.byId.get('central-east-4F');
 assert.equal(edge.confidence,'exercise');
 const result=reviewVenueRoutes(venue,graph,gallery,null,{mode:'documented',edits:{[edge.id]:{status:'reviewed'}}});
 assert.equal(result.selected,null);
 assert.ok(result.options.every(option=>option.state==='unmapped'));
 const change=reviewVenueRoutes(venue,graph,gallery,null,{edits:{'central-west-4F':{status:'correction'}}});
 assert.equal(change.selected.gate,7);
 assert.ok(change.blockers.some(item=>item.reason==='Needs correction'&&item.id==='central-west-4F'));
});

test('fire at a lower landing changes a route and identifies the affected floor and connection',()=>{
 const core=venue.stairs.find(s=>s.id==='west-core');
 const fire={floor:'2F',point:core.landings['2F'],radius:80};
 const r=reviewVenueRoutes(venue,graph,gallery,fire);
 assert.equal(r.selected.gate,7);
 assert.ok(r.blockers.some(b=>b.state==='danger'&&b.floor==='2F'));
 assert.equal(reviewVenueRoutes(venue,graph,gallery,fire,{closedGates:[7]}).selected,null);
 assert.equal(reviewVenueRoutes(venue,graph,{state:'unresolved'},fire).selected,null);
});

test('search rebuilds a path to the same exit through a different branch',()=>{
 const place=[[0,0],[0,20],[20,20],[20,0]];
 const model={zones:[{id:'room',floor:'1F',label:'Room',center:[5,5],polygon:place}],
  floors:[{id:'1F',z:0}],gates:[{id:1,label:'Exit'}],flights:[],routes:[],unitMeters:1};
 const connection=(id,a,b,gate)=>({id,kind:gate?'exit':'corridor',label:id,floors:['1F','1F'],points:[a,b],confidence:'drawing',gate});
 model.reviewLinks=[
  connection('short',[5,5],[15,5]),connection('detour',[5,5],[12,12]),
  connection('join',[12,12],[15,5]),connection('exit',[15,5],[21,5],1),
 ];
 const network=buildVenueReview(model);
 const where={state:'identified',zone:'room',point:[5,5],radius:0};
 const clear=reviewVenueRoutes(model,network,where,null,{mode:'documented'});
 const detour=reviewVenueRoutes(model,network,where,null,{closedLinks:['short']});
 assert.deepEqual(clear.selected.edgeIds,['short','exit']);
 assert.deepEqual(detour.selected.edgeIds,['detour','join','exit']);
 assert.ok(detour.selected.length>clear.selected.length);
 assert.deepEqual(detour.blockers.map(b=>b.id),['short']);
});

test('IFC house routes through the modeled spiral stair and reroutes at a source-traced exterior door',()=>{
 const topology=buildVenueReview(house);
 const location=locate(house,'room-76214');
 const initial=reviewVenueRoutes(house,topology,location,null);
 assert.equal(house.gates.find(g=>g.id===initial.selected.gate).label,'Terrace door');
 assert.ok(initial.selected.edgeIds.includes('stairs-14502-2F'));
 assert.equal(topology.byId.get('door-31079').confidence,'drawing');
 const diverted=reviewVenueRoutes(house,topology,location,null,{closedLinks:['door-31079']});
 assert.equal(house.gates.find(g=>g.id===diverted.selected.gate).label,'Front door');
 assert.ok(diverted.selected.edgeIds.includes('opening-77324'));
 assert.equal(reviewVenueRoutes(house,topology,location,null,{closedLinks:['stairs-14502-2F']}).selected,null);
});

test('documented exterior arrow is distinct from a provisional stair-to-gate discharge',()=>{
 const result=reviewVenueRoutes(venue,graph,gallery,null,{closedLinks:['west-core-2F']});
 const edges=result.selected.edgeIds.map(id=>graph.byId.get(id));
 assert.equal(result.selected.gate,7);
 assert.equal(edges.at(-1).kind,'outdoor');
 assert.equal(edges.at(-2).kind,'exit');
 assert.equal(edges.at(-2).confidence,'drawing');
 assert.equal(edges.at(-3).kind,'corridor');
 assert.equal(edges.at(-3).confidence,'exercise');
 assert.equal(reviewVenueRoutes(venue,graph,gallery,null,{closedLinks:['west-core-2F',edges.at(-2).id]}).selected,null);
});

test('B1 parking zones and the B2 exercise plaza have continuous upward stair and outdoor paths',()=>{
 for(const id of ['b1-a','b1-b','b1-c','b1-d','b1-e','b2-plaza','b2-south']){
  const who=locate(venue,id);
  const solved=reviewVenueRoutes(venue,graph,who,null);
  assert.equal(who.zone,id);
  assert.ok(solved.selected?.outside);
  assert.equal(solved.options.length,2);
  const expected=id.startsWith('b1')?['B1','1F']:['B2','B1','1F'];
  assert.deepEqual(solved.selected.legs.map(leg=>leg.floor),expected);
  assert.ok(solved.selected.legs.slice(0,-1).every(leg=>graph.byId.get(leg.down).kind==='stairs'));
  const trace=venueRouteTrace(venue,solved.selected);
  assert.ok(trace.slice(1).every((vertex,i)=>vertex[2]>=trace[i][2]));
  assert.deepEqual(trace.at(-1),[...solved.selected.outside.point,0]);
 }
});

test('B2 stair, B1 landing and outdoor fire independently cause a reroute',()=>{
 const who=locate(venue,'b2-plaza',[2080,940]);
 const stair=(id,floor)=>venue.stairs.find(s=>s.id===id).landings[floor];
 const cases=[
  {floor:'B2',point:stair('park-west-plaza','B2'),radius:34},
  {floor:'B1',point:stair('park-west-street','B1'),radius:34},
  {floor:'1F',point:[48,1686.5],radius:31},
 ];
 assert.equal(reviewVenueRoutes(venue,graph,who,null).selected.gate,10);
 for(const area of cases){
  const result=reviewVenueRoutes(venue,graph,who,area);
  assert.equal(result.selected.gate,7);
  assert.ok(result.blockers.some(issue=>issue.floor===area.floor&&issue.state==='danger'));
  const eastGateAlsoClosed=reviewVenueRoutes(venue,graph,who,area,{closedGates:[7]});
  if(area.floor==='B2'){
   assert.equal(eastGateAlsoClosed.selected.gate,10);
   assert.ok(eastGateAlsoClosed.selected.edgeIds.includes('park-east-plaza'));
   assert.ok(eastGateAlsoClosed.selected.edgeIds.includes('park-west-street'));
  }else assert.equal(eastGateAlsoClosed.selected,null);
 }
 assert.deepEqual(reviewVenueRoutes(venue,graph,who,cases[2]).blockers.map(item=>item.id),['exterior-10']);
 assert.equal(reviewVenueRoutes(venue,graph,who,null,{mode:'documented'}).selected,null);
});

test('an outdoor wearer stays outside and an unmapped underground position withholds directions',()=>{
 const outside=locate(venue,'outside-east',[4220,1660]);
 assert.equal(outside.zone,'outside-east');
 const noRoute=reviewVenueRoutes(venue,graph,outside,{floor:'1F',point:[4220,1660],radius:35});
 assert.equal(noRoute.selected,null);
 assert.equal(noRoute.outside,true);
 assert.match(noRoute.reason,/overlaps/);
 const gap=locate(venue,'b2-plaza',[1870,600]);
 assert.equal(gap.state,'unresolved');
 assert.equal(reviewVenueRoutes(venue,graph,gap,null).selected,null);
});

test('guided basement scenarios calculate the expected street exits and retain the B2 fix when cut off',()=>{
 const location=locate(venue,'b2-plaza');
 for(const drill of basementDrills){
  assert.ok(graph.byId.has(drill.focus),drill.id);
  const result=reviewVenueRoutes(venue,graph,location,null,drill);
  assert.equal(result.selected?.gate??null,drill.gate,drill.id);
  assert.equal(location.zone,'b2-plaza');
  if(result.selected){
   assert.deepEqual(result.selected.legs.map(leg=>leg.floor),['B2','B1','1F']);
   assert.ok(result.selected.outside);
   assert.ok(drill.closedLinks.every(id=>!result.selected.edgeIds.includes(id)));
   if(drill.id==='crossover'){
    assert.ok(result.selected.edgeIds.includes('park-east-plaza'));
    assert.ok(result.selected.edgeIds.includes('park-west-street'));
   }
  }else{
   assert.equal(result.options.length,2);
   assert.ok(result.options.every(route=>route.blocker==='b2-plaza-approach'));
  }
 }
});
