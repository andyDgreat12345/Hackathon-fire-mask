import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {exerciseReducer,missingReading} from '../../lib/operations/room-exercise.mjs';
import {locateRoom} from '../../lib/operations/office-location.mjs';
import {catalogWithUploads,buildingsCSV} from '../../lib/operations/catalog.mjs';
import {floorView} from '../../lib/operations/map-floors.mjs';

for(const id of ['kit-office','kit-house'])test('Replay every selectable IFC room and cross-storey example in '+id,()=>{
 const dir=new URL('../../public/models/'+id+'/',import.meta.url);
 const read=name=>readFileSync(new URL(name,dir));
 const model=JSON.parse(read('rooms.json')),report=JSON.parse(read('score.json'));
 assert.equal(model.sha256,report.sourceSha256);
 assert.equal(model.skipped.length,0);
 assert.deepEqual(gunzipSync(read('office-packed.bin')),read('office.glb'));
 assert.deepEqual(new Set(report.roomSamples.map(s=>s.roomId)),new Set(model.rooms.map(r=>r.id)));
 for(const floor of model.storeys)assert.equal(floor.declaredZ,floor.placementZ);
 for(const s of report.roomSamples){
  const [x,y,z]=s.point;
  assert.deepEqual(locateRoom(model.rooms,{x,y,z,radius:0,vertical:0}).ids,[s.roomId]);
 }
 const example=report.crossStoreyExample;
 const result=locateRoom(model.rooms,example.fix);
 const storeys=[...new Set(result.ids.map(id=>model.rooms.find(r=>r.id===id).storey))].sort();
 assert.deepEqual(storeys,[...example.storeyCandidates].sort());
 assert.ok(storeys.length>1);
 for(const score of report.storeyScores)
  assert.equal(score.total,score.correctSingleCandidate+score.wrongSingleCandidate+score.multiple+score.unknown);
 assert.ok(report.storeyScores.find(s=>s.label.includes('Z bias'))?.wrongSingleCandidate>0 || report.storeyScores.some(s=>s.label.includes('upward')&&s.wrongSingleCandidate>0));
});
test('Widening preserves the coordinate, loss retains the last reading, only a human action closes an acknowledged SOS',()=>{
 const initial={x:4,y:2,z:1.1,radius:0,vertical:0};
 const start=exerciseReducer(null,{type:'start',fix:initial});
 const wide=exerciseReducer(start,{type:'widen'}),lost=exerciseReducer(wide,{type:'drop'});
 assert.deepEqual(wide.fix,{...initial,radius:2,vertical:1});
 assert.deepEqual(lost.last,wide.fix);assert.equal(lost.lastAt,10);
 assert.equal(lost.open,true);assert.equal(lost.fix.z,null);
 assert.equal(exerciseReducer(lost,{type:'confirm'}),lost);
 const acked=exerciseReducer(lost,{type:'ack'});assert.equal(acked.open,true);
 const done=exerciseReducer(acked,{type:'confirm'});assert.equal(done.open,false);assert.equal(done.events.length,5);
 assert.equal(exerciseReducer(done,{type:'drop'}),done);assert.equal(exerciseReducer(done,{type:'reset'}),null);
 const unknown=exerciseReducer(null,{type:'start',fix:missingReading()});
 assert.equal(unknown.open,true);assert.equal(unknown.last,null);assert.equal(unknown.offline,true);
});
test('Venue-scoped counts travel with the map and export without overriding footprint elevations',()=>{
 const buildings=catalogWithUploads();
 for(const [id,above] of [['osm-146862823',6],['osm-456331569',5]]){
  const b=buildings.find(x=>x.id===id);
  assert.equal(b.venue_storeys.above,above);assert.equal(b.venue_storeys.below,2);
  assert.equal(b.venue_storeys.scope,'whole venue');assert.deepEqual(floorView(b).floors,[]);
  assert.ok(buildingsCSV([b]).includes(b.venue_storeys.url));
 }
});
