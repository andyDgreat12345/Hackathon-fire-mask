// Answer labels come from IFC Body triangles. The tested resolver sees only exported
// plan loops, vertical extents and the noisy observation. Fixed seed; no tuning.
import fs from 'node:fs';
import {locateRoom} from '../../lib/operations/office-location.mjs';
const [manifestFile,oracleFile,outputFile]=process.argv.slice(2);
const manifest=JSON.parse(fs.readFileSync(manifestFile)),oracle=JSON.parse(fs.readFileSync(oracleFile));
let seed=27491;
function random(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;}
function bounds(points){return [0,1,2].map(i=>[Math.min(...points.map(v=>v[i])),Math.max(...points.map(v=>v[i]))]);}
const bodies=oracle.map(b=>({...b,bounds:bounds(b.triangles.flat())}));
function insideBody(body,[x,y,z]){
 if([x,y,z].some((v,i)=>v<body.bounds[i][0]||v>body.bounds[i][1]))return false;
 const crossings=new Set();
 for(const [a,b,c] of body.triangles){
  const dx=b[0]-a[0],dy=b[1]-a[1],ex=c[0]-a[0],ey=c[1]-a[1],det=dx*ey-dy*ex;
  if(Math.abs(det)<1e-9)continue;
  const u=((x-a[0])*ey-(y-a[1])*ex)/det,v=(dx*(y-a[1])-dy*(x-a[0]))/det;
  if(u<0||v<0||u+v>1)continue;
  const h=a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]);
  if(h>z)crossings.add(Math.round(h*1e6));
 }
 return crossings.size%2===1;
}
const truth=[],unsampled=[];
for(const body of bodies){
 let count=0;
 for(let i=0;i<3000&&count<12;i++){
  const p=body.bounds.map(([lo,hi])=>lo+random()*(hi-lo));
  if(!insideBody(body,p)||bodies.filter(b=>insideBody(b,p)).length!==1)continue;
  truth.push({id:body.id,storey:body.storey,p});count++;
 }
 if(count<12)unsampled.push({id:body.id,sampled:count});
}
if(bodies.some(b=>!manifest.storeys.some(level=>level.id===b.storey))) throw Error('Re-import the IFC to include source storey membership in the reference');
const roomsById=new Map(manifest.rooms.map(r=>[r.id,r]));
const scores=[],storeyScores=[],examples=[];
const roomSamples=[];
for(const room of manifest.rooms){
 const targetZ=manifest.storeys.find(level=>level.id===room.storey).z+1.2;
 const candidates=truth.filter(t=>t.id===room.id).map(({p:point})=>{
  const [x,y,z]=point;
  // Prefer tested interior points with usable clearance; then a carrying height.
  let clearance=-1;
  for(const radius of [0,.1,.25,.5,.75]){
   const a=locateRoom(manifest.rooms,{x,y,z,radius,vertical:radius*.5});
   if(a.state!=='identified'||a.ids[0]!==room.id)break;
   clearance=radius;
  }
  return {point,clearance,heightError:Math.abs(z-targetZ)};
 }).filter(p=>p.clearance>=0).sort((a,b)=>b.clearance-a.clearance||a.heightError-b.heightError);
 if(candidates.length)roomSamples.push({roomId:room.id,point:candidates[0].point});
}
let crossStoreyExample=null;
const ground=manifest.storeys.find(s=>s.name==='Erdgeschoss');
const upper=manifest.storeys.find(s=>s.z>ground.z);
const verticalBias=upper.z-ground.z;
for(const config of [{label:'Exact model coordinates',r:0,v:0},{label:'±0.5 m XY / ±0.3 m Z',r:.5,v:.3},{label:'±2 m XY / ±1 m Z',r:2,v:1},{label:'Undeclared +5 m X bias',r:.5,v:.3,bias:5},{label:'Undeclared +'+verticalBias+' m Z bias',r:.5,v:.3,zBias:verticalBias},{label:'Missing indoor fix',r:0,v:0,lost:true}]){
 const score={label:config.label,total:0,correct:0,wrong:0,possible:0,unknown:0,candidateCovered:0};
 const storeyScore={label:config.label,total:0,correctSingleCandidate:0,wrongSingleCandidate:0,multiple:0,unknown:0,candidateCovered:0};
 for(const {p,id,storey} of truth){
  const angle=random()*2*Math.PI,dist=Math.sqrt(random())*config.r;
  const fix={x:config.lost?null:p[0]+dist*Math.cos(angle)+(config.bias??0),y:p[1]+dist*Math.sin(angle),z:p[2]+(random()*2-1)*config.v+(config.zBias??0),radius:config.r,vertical:config.v};
  const answer=locateRoom(manifest.rooms,fix);
  // This is the coverage of candidate storeys derived from the room result.
  // A single candidate storey can still contain both modeled spaces and voids.
  const candidateStoreys=new Set(answer.ids.map(roomId=>roomsById.get(roomId).storey));
  if(!crossStoreyExample&&config.r===2&&candidateStoreys.size>1&&answer.ids.includes(id))
   crossStoreyExample={scenario:config.label,storey,truth:id,point:p,fix,storeyCandidates:[...candidateStoreys]};
  storeyScore.total++;
  if(candidateStoreys.has(storey))storeyScore.candidateCovered++;
  if(!candidateStoreys.size)storeyScore.unknown++;
  else if(candidateStoreys.size>1)storeyScore.multiple++;
  else if(candidateStoreys.has(storey))storeyScore.correctSingleCandidate++;
  else storeyScore.wrongSingleCandidate++;
  score.total++;if(answer.ids.includes(id))score.candidateCovered++;
  if(answer.state==='identified')score[answer.ids[0]===id?'correct':'wrong']++;else score[answer.state]++;
  const room=roomsById.get(id);
  if(room&&!examples.some(e=>e.scenario===config.label&&e.storey===room.storey)&&
    ((config.lost&&answer.state==='unknown')||(config.bias&&answer.state==='identified'&&answer.ids[0]!==id)||(config.zBias&&answer.state==='identified'&&!candidateStoreys.has(storey))||(!config.lost&&!config.bias&&!config.zBias&&answer.state===(config.r===0?'identified':'possible'))))
    examples.push({scenario:config.label,storey:room.storey,truth:id,point:p,fix});
 }
 scores.push(score);storeyScores.push(storeyScore);
}
const extents=bounds(bodies.flatMap(b=>b.triangles.flat()));
const voids={total:0,falseIdentified:0,possible:0,unknown:0};
for(let attempt=0;attempt<100000&&voids.total<984;attempt++){
 const p=extents.map(([lo,hi])=>lo+random()*(hi-lo));
 if(bodies.some(b=>insideBody(b,p)))continue;
 const a=locateRoom(manifest.rooms,{x:p[0],y:p[1],z:p[2],radius:0,vertical:0});
 voids.total++;if(a.state==='identified')voids.falseIdentified++;else voids[a.state]++;
}
console.log('Unoccupied model-volume controls',voids);
const result={voids,seed:27491,sourceSha256:manifest.sha256,oracleSpaces:bodies.length,sampledSpaces:new Set(truth.map(t=>t.id)).size,unsampled,points:truth.length,scores,storeyScores,roomSamples,crossStoreyExample,examples};
fs.writeFileSync(outputFile,JSON.stringify(result));console.table(scores);console.log('Truth points',truth.length,'Bodies',bodies.length,'unsampled',unsampled);
if(!truth.length||scores[0].correct===0||scores.at(-1).unknown!==truth.length)process.exitCode=1;
