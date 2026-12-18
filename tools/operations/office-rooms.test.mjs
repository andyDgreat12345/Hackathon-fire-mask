import {gunzipSync} from 'node:zlib';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {locateRoom} from '../../lib/operations/office-location.mjs';
import {mapDivisions} from '../../lib/operations/map-floors.mjs';
import {catalogWithUploads} from '../../lib/operations/catalog.mjs';
const root=new URL('../../public/models/kit-office/',import.meta.url);
const read=name=>JSON.parse(readFileSync(new URL(name,root)));
test('Every current footprint has finite ascending map divisions; unresolved counts stay guide-only',()=>{
 for(const b of catalogWithUploads()){
  const d=mapDivisions(b);
  if(b.height_m==null){assert.equal(d,null);continue;}
  assert.ok(d,b.id);assert.equal(d.heights.length,d.count+1);
  assert.ok(d.heights.every((z,i)=>Number.isFinite(z)&&(!i||z>d.heights[i-1])));
  if(b.plan_scope_review||b.height_conflict||b.height_count_conflict)assert.equal(d.kind,'height-guide');
 }
 assert.equal(mapDivisions({height_m:null}),null);
});
test('Packaged score and room fixture have matching provenance, valid GLB and bias failures',()=>{
 const m=read('rooms.json'),s=read('score.json'),glb=readFileSync(new URL('office.glb',root));
 assert.deepEqual(gunzipSync(readFileSync(new URL('office-packed.bin',root))),glb);
 assert.equal(glb.subarray(0,4).toString(),'glTF');assert.equal(glb.readUInt32LE(8),glb.length);
 assert.equal(m.sha256,s.sourceSha256);assert.equal(m.rooms.length,82);assert.equal(m.storeys.length,5);
 assert.equal(s.points,984);assert.equal(s.scores[0].correct,s.points);assert.ok(s.scores[3].wrong>0);assert.equal(s.voids.falseIdentified,0);
 for(const trial of s.examples){
  const a=locateRoom(m.rooms,trial.fix);
  if(trial.scenario===s.scores[0].label)assert.deepEqual(a.ids,[trial.truth]);
  if(trial.scenario===s.scores.at(-1).label)assert.equal(a.state,'unknown');
 }
});
