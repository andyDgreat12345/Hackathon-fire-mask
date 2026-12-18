import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planContainment} from '../../lib/operations/plan-containment.mjs';
import {escapeRoute,routePrompts} from '../../lib/operations/escape-route.mjs';
import {convention,venuePoint,checkConventionRegistration} from '../../lib/operations/convention-escape.mjs';
import sheet from '../../public/models/escape/szcec-hall-3.json' with {type:'json'};

test('Hall 3 reroutes via a separate door, withholds when neither gate is available and names the right gate',()=>{
 const west=escapeRoute(convention,1);
 assert.deepEqual(west.edges.map(e=>e.id),['hall-west-door','west-10']);
 assert.match(routePrompts(convention,west).join(' '),/west doorway.*Gate 10/);
 const north=escapeRoute(convention,1,['west-10']);
 assert.deepEqual(north.edges.map(e=>e.id),['hall-north-door','north-1']);
 assert.match(routePrompts(convention,north).join(' '),/north doorway.*Gate 1/);
 assert.equal(escapeRoute(convention,1,['west-10','north-1']),null);
 assert.deepEqual(routePrompts(convention,null),[]);
});
test('Published doorway paths meet their thresholds and the held-out sheet alignment is reproducible',()=>{
 assert.equal(checkConventionRegistration().length,5);
 assert.ok(Math.max(...checkConventionRegistration())<=sheet.registration.maxCheckErrorPx);
 for(const edge of convention.edges){
  assert.ok(edge.path.some(p=>p.every((n,i)=>n===edge.points[0][i])));
  if(edge.kind==='door'){
   const [interior,xterior]=edge.rooms.map(id=>convention.rooms.find(r=>r.id===id));
   assert.ok(planContainment(interior.loops,...edge.path[0]).inside);
   assert.ok(planContainment(xterior.loops,...edge.path.at(-1)).inside);
  }else{
   const [x,y]=sheet.edges.find(e=>e.id===edge.id).publishedArrow;
   const [px,py]=sheet.edges.find(e=>e.id===edge.id).sourcePoint;
   assert.ok(Math.hypot(px*sheet.registration.scale[0]+sheet.registration.offset[0]-x,
    py*sheet.registration.scale[1]+sheet.registration.offset[1]-y)<1);
  }
 }
 assert.deepEqual(convention.startPoint,venuePoint(sheet.start.point));
});
test('All four offline voice cues contain AAC media',()=>{
 for(const id of ['west-10','north-1','blocked','unknown']){
  const audio=readFileSync(new URL('../../public/models/escape/szcec-voice/'+id+'.m4a',import.meta.url));
  assert.ok(audio.length>3000);
  assert.equal(audio.subarray(4,8).toString(),'ftyp');
 }
});

test('A mapped fire denies every predetermined path that intersects its perimeter', async ()=>{
 const {hazardBlockedEdges}=await import('../../lib/operations/convention-escape.mjs');
 const {default:scenarios}=await import('../../public/models/escape/szcec-fire-scenarios.json',{with:{type:'json'}});
 const result=id=>escapeRoute(convention,convention.start,hazardBlockedEdges(scenarios.find(s=>s.id===id).rect));
 assert.equal(result('clear').exit.id,'west-10');
 assert.equal(result('west').exit.id,'north-1');
 assert.equal(result('north').exit.id,'west-10');
 assert.equal(result('central'),null);
 assert.deepEqual(hazardBlockedEdges([482,1273,482,1273]),['hall-west-door']);
});
