import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {planContainment} from '../../lib/operations/plan-containment.mjs';
const path=new URL('../../public/models/escape/',import.meta.url);
const model=JSON.parse(await readFile(new URL('kit-house.json',path),'utf8'));
const map=([x,y])=>[Math.round(2050+(x-6)*165),Math.round(1550+(5-y)*165)];
const floors=model.storeys.map(({label,z},i)=>({id:(i+1)+'F',label,z,band:[z-.65,z+.65],
 footprint:[1080,730,3020,2360],note:'Room outlines and openings from the KIT IFC model. Walking lines are exercise geometry.'}));
const zones=model.rooms.map(room=>{
 const polygon=room.loops[0].slice(0,-1).map(map);
 const limits=[0,1].map(axis=>[Math.min(...polygon.map(p=>p[axis])),Math.max(...polygon.map(p=>p[axis]))]);
 const center=limits.map(([a,b])=>Math.round((a+b)/2));
 return {id:'room-'+room.id,label:room.label,center,polygon,floor:floors[model.storeys.findIndex(s=>s.id===room.storey)].id,approach:[]};
});
const byId=id=>zones.find(z=>z.id==='room-'+id);
const reviewLinks=[],gates=[],flights=[],stairs=[];
const evidence={source:model.source,document:'KIT AC20-FZK-Haus IFC',revision:'IFC checksum '+model.sha256.slice(0,12)};
function walk(room,end,id){
 for(let i=0;i<=20;i++){
  const point=room.center.map((coordinate,axis)=>coordinate+(end[axis]-coordinate)*i/20);
  assert.ok(planContainment([room.polygon],...point).inside,'Interior walking line leaves '+room.label+' at '+id);
 }
 reviewLinks.push({id,kind:'corridor',label:room.label+' approach',floors:[room.floor,room.floor],
  points:[room.center,end],from:room.label,to:'Opening or landing',both:true,...evidence,
  confidence:'exercise',basis:'A walking centerline added inside the room model.'});
}
for(const edge of model.edges){
 const [a,b]=edge.rooms.map(byId);
 const point=map(edge.points[0]);
 if(edge.kind==='stairs'){
  const id=edge.id+'-'+b.floor;
  stairs.push({id:edge.id,label:'Spiral stairs',landings:{[b.floor]:point,[a.floor]:point}});
  flights.push({id,stair:edge.id,from:b.floor,to:a.floor,mode:'stairs',shape:'spiral'});
  walk(a,point,edge.id+'-lower');
  walk(b,point,edge.id+'-upper');
  reviewLinks.push({id,flight:id,kind:'stairs',label:'Spiral stairs',floors:[b.floor,a.floor],
   points:[point,point],from:b.label,to:a.label,...evidence,confidence:'exercise',basis:edge.basis});
  continue;
 }
 const inset=room=>point.map((coordinate,axis)=>Math.round(coordinate+(room.center[axis]-coordinate)*.13));
 const start=inset(a),end=b?inset(b):point;
 const gate=b?undefined:gates.length+1;
 if(gate)gates.push({id:gate,label:edge.label,point,routeEvidence:true});
 for(const area of [a,b].filter(Boolean))area.approach.push(point);
 walk(a,start,edge.id+'-approach-a');
 if(b)walk(b,end,edge.id+'-approach-b');
 reviewLinks.push({id:edge.id,kind:b?'door':'exit',label:edge.kind==='opening'?a.label+' / '+b.label:edge.label,
  floors:[a.floor,a.floor],points:[start,point,...(b?[end]:[])],
  from:a.label,to:b?.label??'Outside',gate,both:!!b,...evidence,
  confidence:'drawing',basis:edge.basis});
}
const data={id:'ifc-house',title:'IFC sample house',subtitle:'KIT · AC20-FZK-Haus',region:'KIT sample model',start:'room-'+model.start,
 floors,zones,stairs,flights,gates,reviewLinks,surfaces:[],routes:[],unitMeters:1/165,
 geometryBounds:[830,610,3270,2490],source:model.source,personnel:model.source};
await writeFile(new URL('whole/review-house.json',path),JSON.stringify(data,null,2)+'\n');
