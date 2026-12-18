import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {cutawayLevels,museumId,sheetFrame} from '../../lib/operations/cutaway-levels.mjs';
import {venueLayerRegistration,venueLayerPoint} from '../../lib/operations/szcec-layers.mjs';
import {venueId} from '../../lib/operations/venue-plan.mjs';
import {planContainment} from '../../lib/operations/plan-containment.mjs';
import catalog from '../../lib/operations/data/building-catalog.json' with {type:'json'};
const lookup=id=>catalog.records.find(b=>b.id===id);
test('Publisher sheets stay with their own building, datum, pixels and traced zones',async()=>{
 const museum=cutawayLevels(lookup(museumId)),venue=cutawayLevels(lookup(venueId));
 assert.deepEqual(museum.map(l=>l.elevationM),[10,30]);
 assert.deepEqual(venue.map(l=>[l.floor,l.elevationM]),[['1F',0],['2F',7.5]]);
 assert.notDeepEqual(museum[0].walls,museum[1].walls);
 for(const l of [...museum,...venue]){
  assert.ok(l.width>0&&l.height>0);const raster=await readFile(new URL('../../public'+l.image,import.meta.url));
  assert.equal(raster.subarray(8,12).toString(),'WEBP');
 }
 assert.ok(cutawayLevels({id:'unmapped',height_m:60,levels:20}).every(l=>l.image===undefined));
 assert.deepEqual(cutawayLevels({id:'unmapped',height_m:60}),[]);
});
test('Upper concourse leaves exhibition hall open and reference marks register across sheets',()=>{
 const [,upper]=cutawayLevels(lookup(venueId)),p=venueLayerPoint([616,1164],'1F','2F');
 assert.ok(upper.surface.every(loop=>!planContainment([loop],...p).inside));
 const ring=[[90,210],[95,10],[435,15],[430,215],[90,210]];
 const frames=cutawayLevels(lookup(venueId)).map(l=>sheetFrame(venueId,l,ring));
 for(const control of [...venueLayerRegistration.controls,venueLayerRegistration.heldOut]){
  const [a,b]=[frames[0](...control.first),frames[1](...control.second)];
  assert.ok(Math.hypot(a[0]-b[0],a[1]-b[1])<.25);
 }
});
test('Museum registration preserves north-up handedness on both selected sheets',()=>{
 const ring=[[0,100],[0,0],[50,0],[50,100],[0,100]];
 for(const l of cutawayLevels(lookup(museumId))){
  const frame=sheetFrame(museumId,l,ring);
  assert.deepEqual(frame(0,0),[0,0]);assert.deepEqual(frame(l.width,l.height),[50,100]);
  for(const loop of l.walls)for(const p of loop)assert.ok(p[0]>=0&&p[1]>=0&&p[0]<=l.width&&p[1]<=l.height);
 }
});
