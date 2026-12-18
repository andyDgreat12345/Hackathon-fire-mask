import {readFile,writeFile} from 'node:fs/promises';
import {venueLayers,venueLayerPoint} from '../../lib/operations/szcec-layers.mjs';
import {buildUpperFloors,roomPolygon as box} from './venue-upper.mjs';
import {basementLayout} from './venue-basement.mjs';

const trace=JSON.parse(await readFile(new URL('./venue-1f-trace.json',import.meta.url),'utf8'));
const toFirst=point=>venueLayerPoint(point,'2F','1F').map(x=>Math.round(x*10)/10);
const planPath='/models/escape/whole/';
const floors=[
 {id:'1F',label:'Exhibition halls',z:0,band:[-1.2,1.8],image:venueLayers[0].image,imageBounds:[0,0,4516,3195],
  note:'Nine exhibition halls and ten numbered gates. Gates 2 and 5 have no traced outbound arrow.'},
 {id:'2F',label:'Public concourse',z:7.5,band:[6.1,9],image:venueLayers[1].image,
  imageBounds:[...toFirst([0,0]),...toFirst([4516,3195])],
  note:'The venue marks this platform at +7.5 m. Two stair connections are modeled as exercise assumptions.'},
 {id:'3F',label:'Meeting level',z:12,band:[11,13],footprint:[965,1405,3130,1830],exercise:true,note:'Reconstructed for the exercise using the 5F plan as a layout reference. Rooms, elevations and stair connections are illustrative.'},
 {id:'4F',label:'Observation level',z:16,band:[15,17],footprint:[965,1405,3130,1830],exercise:true,note:'The venue lists a 4F observation platform. The modeled room layout, height and stair connections are illustrative.'},
 {id:'5F',label:'Meeting rooms',z:20,band:[19,21],exercise:true,image:planPath+'level-5.webp',imageBounds:[650,1390,3480,1842],footprint:[650,1416,3480,1842],
  note:'Room shapes are traced from the public meeting plan. Doorways and hallway connections are illustrative. Elevation and stair continuity are illustrative.'},
 {id:'6F',label:'Meeting rooms',z:24,band:[23,25],exercise:true,image:planPath+'level-6.webp',imageBounds:[1475,1470,2672,1818],footprint:[1488,1495,2664,1801],
  note:'Room shapes are traced from the public meeting plan. Doorways and hallway connections are illustrative. Elevation and stair continuity are illustrative.'},
];
const zones=trace.halls.map(h=>({id:'hall-'+h.id,label:'Hall '+h.id,floor:'1F',polygon:box(h.bounds),center:h.origin}));
zones.push(...[
 ['2F-concourse','Public concourse',[2250,1800]],
 ['2F-north','North entry',[2250,1280]]
].map(([id,label,center],i)=>({id,label,floor:'2F',center:toFirst(center),polygon:venueLayers[1].surface[i].map(toFirst)})));
const gates=trace.gates.map(({id,label,point,routeEvidence})=>({id,label,point,routeEvidence}));
const routes=trace.paths.map(p=>({id:p.id,zone:'hall-'+p.hall,gate:p.gate,door:p.door,
 legs:[{floor:'1F',points:p.points,instruction:p.door}]}));

const upper=buildUpperFloors(floors);
zones.push(...upper.zones);
const surfaces=[...upper.surfaces,
 ...venueLayers[1].surface.map(poly=>({floor:'2F',polygon:poly.map(toFirst),kind:'corridor'}))];
for(const zone of zones.filter(z=>z.floor==='2F'))zone.kind='corridor';
// Two west/east core anchors matched using stair drawings and neighboring lift pairs.
// The corridor-to-gate connections are scenario assumptions. Lift numbers are not stair IDs.
const edgeStairs=[
 {id:'west-core',label:'West stairs',upper:toFirst([741,1709]),approach:[741,1750],lower:[754,1619],gate:10,
  discharge:[[704,1617],[704,1686.5],[141.2,1686.5]]},
 {id:'east-core',label:'East stairs',upper:toFirst([3848,1708]),approach:[3848,1750],lower:[3373,1619],gate:7,
  discharge:[[3430,1617],[3430,1686.5],[4004.1,1686.5]]}
];
for(const stair of edgeStairs){
 for(const id of ['2F-concourse','2F-north']){
  const zone=zones.find(z=>z.id===id);
  const up=id==='2F-north'?[[2250,1668],[2250,1750]]:[[2250,1750]];
  routes.push({id:id.toLowerCase()+'-'+stair.id,zone:id,gate:stair.gate,door:stair.label,provisional:true,stair:stair.id,
   legs:[
    {floor:'2F',points:[zone.center,...up.map(toFirst),toFirst(stair.approach),stair.upper],down:stair.id+'-2F',instruction:stair.label+' on 2F'},
    {floor:'1F',points:[stair.lower,...stair.discharge],instruction:'1F discharge to '+gates.find(g=>g.id===stair.gate).label},
   ]});
 }
}
const stairs=[
 ...edgeStairs.map(({id,label,upper,lower})=>({id,label,landings:{'1F':lower,'2F':upper}})),
 ...upper.stairs,
];
const flights=stairs.filter(s=>!s.referenceOnly).flatMap(stair=>{
 const levels=Object.keys(stair.landings);
 return levels.slice(1).map((from,i)=>({id:stair.id+'-'+from,stair:stair.id,from,to:levels[i],mode:'stairs'}));
});
for(const zone of upper.zones.filter(z=>!z.displayOnly)){
 for(const stair of upper.stairs.filter(s=>!s.referenceOnly)){
  const exit=edgeStairs.find(s=>s.id===stair.exit);
  const start=Number(zone.floor[0]);
  const legs=[];
  for(let level=start;level>=3;level--){
   const floor=level+'F';
   const first=level===start;
   const points=first?[zone.center,...upper.roomWalk(zone,stair.id),...upper.walkApproach(floor,stair.id)]:[stair.landings[floor]];
   legs.push({floor,points,down:stair.id+'-'+floor,
    instruction:first?'Room to '+stair.label.toLowerCase():stair.label+' landing'});
  }
  const transfer=toFirst([2250,1750])[1];
  const top=stair.landings['2F'],upperExit=toFirst(exit.approach);
  legs.push({floor:'2F',points:[top,[top[0],transfer],[upperExit[0],transfer],upperExit,exit.upper],
   down:exit.id+'-2F',instruction:'Concourse transfer to '+exit.label.toLowerCase()});
  legs.push({floor:'1F',points:[exit.lower,...exit.discharge],instruction:'Discharge to '+gates.find(g=>g.id===exit.gate).label});
  routes.push({id:zone.id.toLowerCase()+'-'+stair.id,zone:zone.id,gate:exit.gate,door:stair.label,
   provisional:true,stair:stair.id,legs});
 }
}
const below=basementLayout(gates);
const data={floors:[...below.floors,...floors],zones:[...zones,...below.zones],surfaces:[...surfaces,...below.surfaces],gates,
 stairs:[...stairs,...below.stairs],flights:[...flights,...below.flights],routes,reviewLinks:below.reviewLinks,outside:below.outside,source:trace.provenance.floorPlan.url??trace.provenance.floorPlan,
 personnel:trace.provenance.personnelMap.url??trace.provenance.personnelMap,
 geometryBounds:[-290,160,4450,3190]};
await writeFile(new URL('../../public/models/escape/whole/venue.json',import.meta.url),JSON.stringify(data,null,2)+'\n');
