// Verify consistency and representative basemap features before packaging.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {contextStyles} from '../../lib/operations/map-context.mjs';
import {districtFrame,projectMetres} from '../../lib/operations/district-frame.mjs';
const path=new URL('../../public/models/futian-context/',import.meta.url);
const input=readFileSync(new URL('layers.json',path));
const data=JSON.parse(input),source=JSON.parse(readFileSync(new URL('source.json',path)));
assert.equal(createHash('sha256').update(input).digest('hex'),source.datasetSha256);
assert.equal(source.areaQueriedFraction,1);
const [[west,north],[east,south]]=data.bounds;
const frame=districtFrame([],data.bounds);
assert.ok(frame.width>=east-west&&frame.depth>=south-north);
function verifyPoint(p){
  assert.ok(p.every(Number.isFinite)&&p[0]>=west-.2&&p[0]<=east+.2&&p[1]>=north-.2&&p[1]<=south+.2);
}
for(const [key] of data.areas)assert.ok(contextStyles[key]);
for(const [key,,lines] of data.lines){
  assert.ok(contextStyles[key].width>0);
  for(const line of lines)for(const p of line)verifyPoint(p);
}
for(const [,,polys] of data.areas)for(const rings of polys)for(const ring of rings){
  assert.ok(ring.length>=4);
  assert.deepEqual(ring[0],ring.at(-1));
  ring.forEach(verifyPoint);
}
for(const [,,p] of data.places)verifyPoint(p);
for(const [,x,z] of data.trees)verifyPoint([x,z]);
const centers=[[114.061,22.534],[114.017,22.548],[114.055,22.557]];
for(const center of centers){
  const [x,z]=projectMetres(center);
  const isLocal=([px,pz])=>Math.hypot(px-x,pz-z)<500;
  for(const kind of ['street','path']) assert.ok(data.lines.some(([type,,paths])=>type===kind&&paths.some(p=>p.some(isLocal))),JSON.stringify(center)+' '+kind);
}
console.log(JSON.stringify({coverage:source.areaQueriedFraction,windows:source.inputWindows.length,counts:source.counts,verifiedCenters:centers.length}));
