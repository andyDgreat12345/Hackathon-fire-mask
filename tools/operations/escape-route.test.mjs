import assert from 'node:assert/strict';
import test from 'node:test';
import house from '../../public/models/escape/kit-house.json' with {type:'json'};
import office from '../../public/models/escape/kit-office.json' with {type:'json'};
import houseBim from '../../public/models/kit-house/rooms.json' with {type:'json'};
import officeBim from '../../public/models/kit-office/rooms.json' with {type:'json'};
import {escapeRoute,routePrompts} from '../../lib/operations/escape-route.mjs';
test('House connects the upper gallery to an exercise door, reroutes and withholds when blocked',()=>{
 const start=house.start,original=escapeRoute(house,start);
 assert.deepEqual(original.edges.map(e=>e.id),['stairs-14502','door-31079']);
 assert.match(routePrompts(house,original)[0],/down to the ground floor/);
 const alternate=escapeRoute(house,start,['door-31079']);
 assert.deepEqual(alternate.edges.map(e=>e.id),['stairs-14502','opening-77324','door-27013']);
 assert.equal(escapeRoute(house,start,['door-27013','door-31079']),null);
 assert.equal(escapeRoute(house,start,['stairs-14502']),null);
 assert.equal(escapeRoute(house,-1),null);
});
test('Office connects multiple storeys and source evidence supports every routed door',()=>{
 const route=escapeRoute(office,office.start);
 assert.deepEqual(route.edges.map(e=>e.id),['stairs-124264','stairs-58306','door-90012']);
 assert.equal(escapeRoute(office,office.start,['stairs-58306']),null);
 for(const [model,source] of [[house,houseBim],[office,officeBim]]){
  assert.equal(model.sha256,source.sha256);
  for(const edge of model.edges){
   assert.ok(edge.rooms.every(id=>model.rooms.some(room=>room.id===id)));
   if(edge.kind==='door'){
    const feature=model.doors.find(door=>'door-'+door.id===edge.id);
    assert.ok(edge.rooms.every(room=>feature.boundaries.some(b=>b.space===room&&!b.external)));
   }
  }
 }
});
