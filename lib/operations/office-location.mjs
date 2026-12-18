import {planContainment} from './plan-containment.mjs';
import {Box3} from 'three/src/math/Box3.js';
import {Ray} from 'three/src/math/Ray.js';
import {Triangle} from 'three/src/math/Triangle.js';
import {Vector3} from 'three/src/math/Vector3.js';
const bodyCache = new WeakMap();
function slopedBody(room, fix) {
  let triangles=bodyCache.get(room);
  if (!triangles) {
    triangles=room.body.map(t=>new Triangle(...t.map(p=>new Vector3(...p))));
    bodyCache.set(room,triangles);
  }
  const centre=new Vector3(fix.x,fix.y,fix.z);
  // A box encloses the declared horizontal disk. At a sloping face this can
  // abstain conservatively. Closed mesh parity uses an oblique ray.
  const delta=new Vector3(fix.radius+1e-7,fix.radius+1e-7,fix.vertical+1e-7);
  const box=new Box3(centre.clone().sub(delta),centre.clone().add(delta));
  if(triangles.some(t=>box.intersectsTriangle(t))) return 'possible';
  const ray=new Ray(centre,new Vector3(1,.123,.257).normalize()),hits=new Set();
  for(const t of triangles){
    const hit=ray.intersectTriangle(t.a,t.b,t.c,false,new Vector3());
    if(hit)hits.add(Math.round(hit.distanceTo(centre)*1e6));
  }
  return hits.size%2?'inside':'outside';
}
// Local model metres. Indoor XY uncertainty is a disk; Z is an independent interval.
export function locateRoom(rooms, fix) {
  const {x,y,z,radius,vertical}=fix;
  if(![x,y,z,radius,vertical].every(Number.isFinite)||radius<0||vertical<0)
    return {state:'unknown',ids:[],reason:'Missing or invalid position evidence'};
  const hits=[];
  for(const room of rooms){
    if(z+vertical<room.bottom||z-vertical>room.top) continue;
    const {inside,distance}=planContainment(room.loops,x,y);
    if(!inside&&distance>radius+1e-6) continue;
    const volume=room.body ? slopedBody(room,fix) : 'inside';
    if(volume==='outside')continue;
    hits.push({id:room.id,contained:volume==='inside'&&inside&&distance>radius+1e-6&&z-vertical>room.bottom&&z+vertical<room.top});
  }
  if(hits.length===1&&hits[0].contained)return {state:'identified',ids:[hits[0].id],reason:'The uncertainty volume fits inside one modeled space'};
  if(hits.length)return {state:'possible',ids:hits.map(h=>h.id),reason:'The uncertainty volume crosses a room boundary or an unmodeled area'};
  return {state:'unknown',ids:[],reason:'No room contains this observation'};
}
