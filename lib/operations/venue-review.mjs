import {planContainment} from './plan-containment.mjs';
import {pointSegmentDistance,venueFlightPath} from './venue-routing.mjs';

import {venueMotionPosition,venueTravelParts} from './venue-motion.mjs';

const planIndex='https://www.szcec.com/szcec/cn-download/download/index.html';
const secondFloor='https://www.szcec.com/thinkitcmsresource/image/20241119/1043460610878078976.jpg';
const meeting='https://www.szcec.com/thinkitcmsresource/image/20241119/1043460423338164224.jpg';
const key=(floor,point)=>floor+'@'+point.join(',');
const within=(point,points,radius)=>points.length===1?Math.hypot(point[0]-points[0][0],point[1]-points[0][1])<=radius:
 points.slice(1).some((end,i)=>pointSegmentDistance(point,points[i],end)<=radius);

function drawing(model,route,floor,kind,index) {
 const ground=route.legs.length===1;
 const traced=ground&&index>1&&!(route.id==='hall-8-gate-6'&&index>=5&&kind!=='exit');
 const source=floor==='1F'?model.personnel:floor==='2F'?secondFloor:floor==='3F'||floor==='4F'?planIndex:meeting;
 return {source,document:floor==='1F'?'Personnel egress drawing':floor==='2F'?'2F public concourse plan':
  floor==='3F'||floor==='4F'?'Venue plan index and 5F reference':'Public meeting-room plans',
 revision:'Published sheet • edition not marked',confidence:traced?'drawing':'exercise',
 basis:traced?'Centerline traced from a published directional arrow. Door operation and site conditions are unknown.':
  ground?'The room approach or link between printed arrows is modeled.':'The drawing constrains placement. This connection is authored for the exercise.'};
}

function venueLinks(model) {
 const links=[],seen=new Map();
 const flights=new Map(model.flights.map(flight=>[flight.id,flight]));
 const places=new Map(model.zones.map(zone=>[key(zone.floor,zone.center),zone.label]));
 for(const stair of model.stairs)for(const [floor,point] of Object.entries(stair.landings)){
  places.set(key(floor,point),stair.label+' landing');
 }
 const describe=(floor,point)=>places.get(key(floor,point))??floor+' waypoint ('+point.join(', ')+')';
 // Keep the documented terminal separate from a provisional discharge approach.
 const terminalStarts=new Map();
 for(const route of model.routes.filter(r=>r.legs.length===1)){
  const [before,end]=route.legs[0].points.slice(-2);
  const current=terminalStarts.get(route.gate);
  const distance=Math.hypot(before[0]-end[0],before[1]-end[1]);
  if(!current||distance<current.distance)terminalStarts.set(route.gate,{point:before,distance});
 }
 for(const route of model.routes){
  const zone=model.zones.find(zone=>zone.id===route.zone);
  for(const [i,leg] of route.legs.entries()){
   const arrival=i===route.legs.length-1;
   const terminal=arrival&&terminalStarts.get(route.gate)?.point;
   const final=leg.points.at(-1),previous=leg.points.at(-2);
   const split=terminal&&key(leg.floor,terminal)!==key(leg.floor,previous)&&pointSegmentDistance(terminal,previous,final)<.01;
   const points=split?[...leg.points.slice(0,-1),terminal,final]:leg.points;
   const boundary=i===0&&zone.kind!=='corridor'?points.slice(1).findIndex(p=>!planContainment([zone.polygon],...p).inside):-1;
   for(const [j,end] of points.slice(1).entries()){
    const begin=points[j];
    if(key(leg.floor,begin)===key(leg.floor,end))continue;
    const gate=arrival&&j===points.length-2?route.gate:undefined;
    const kind=gate?'exit':j===boundary?'door':'corridor';
    const evidence=drawing(model,route,leg.floor,kind,j+1);
    const signature=[key(leg.floor,begin),key(leg.floor,end),gate??''].join('>');
    const existing=seen.get(signature);
    if(existing){
     if(evidence.confidence==='drawing'&&existing.confidence!=='drawing')Object.assign(existing,evidence);
     continue;
    }
    const edge={
     id:route.id+'-'+leg.floor+'-'+(j+1),kind,
     label:kind==='exit'?model.gates.find(g=>g.id===gate).label:kind==='door'?(zone.simulatedDoor?'Simulated doorway · '+zone.label:route.door):
      leg.floor+' · '+(leg.floor==='2F'?'Concourse':'Passage'),
     floors:[leg.floor,leg.floor],points:[begin,end],gate,
     from:kind==='door'?zone.label:describe(leg.floor,begin),
     to:gate?'Outside':describe(leg.floor,end),...evidence,
    };
    seen.set(signature,edge);
    links.push(edge);
   }
   if(!leg.down||seen.has(leg.down))continue;
   const flight=flights.get(leg.down);
   const stair=model.stairs.find(s=>s.id===flight.stair);
   const siteCore=flight.from==='2F';
   const edge={id:flight.id,kind:'stairs',label:stair.label,floors:[flight.from,flight.to],
    points:[stair.landings[flight.from],stair.landings[flight.to]],flight:flight.id,
    from:flight.from+' landing',to:flight.to+' landing',source:siteCore?secondFloor:meeting,
    document:siteCore?'Published 1F/2F plans':'Meeting floor plans and modeled stair stack',
    revision:'Published sheet • edition not marked',confidence:'exercise',
    basis:siteCore?'Both sheets show a stair core in this area. The connecting flight, landings and exit discharge are exercise assumptions.':
     'This flight connects model landings. Published plans do not establish continuity through the reconstructed 3F and 4F.'};
   seen.set(leg.down,edge);
   links.push(edge);
  }
 }
 return links;
}

export function buildVenueReview(model) {
 const outside=new Map((model.outside??[]).map(point=>[point.gate,point]));
 const links=[...(model.routes.length?venueLinks(model):[]),...(model.reviewLinks??[])];
 for(const [gate,mark] of outside){
  const door=model.gates.find(g=>g.id===gate);
  links.push({id:'exterior-'+gate,kind:'outdoor',label:mark.name,gate,floors:['1F','1F'],
   points:[door.point,mark.point],from:door.label,to:mark.name,confidence:'exercise',
   source:model.source,document:'1F site plan',revision:'Illustrative exterior connection',
   basis:'Scenario path from the published gate to an outdoor marker. Outdoor capacity and conditions are unverified.'});
 }
 const exits=new Map(),neighbors=new Map(),retreat=new Map(),byId=new Map(),forward=new Map();
 const add=(map,from,arc)=>{
  if(!map.has(from))map.set(from,[]);
  map.get(from).push(arc);
 };
 for(const edge of links){
  const terminal=edge.gate&&(edge.kind==='outdoor'||!outside.has(edge.gate));
  const from=key(edge.floors[0],edge.points[0]),to=terminal?'exit:'+edge.gate:key(edge.floors[1],edge.points.at(-1));
  const flight=edge.flight&&model.flights.find(f=>f.id===edge.flight);
  const path=flight?venueFlightPath(model,flight):edge.points.map(point=>[...point,0]);
  const scale=model.unitMeters??.165;
  const weight=path.slice(1).reduce((sum,[x,y,z],i)=>{
   const [a,b,c]=path[i];
   return sum+Math.hypot((a-x)*scale,(b-y)*scale,c-z);
  },0);
  const arc={edge,from,to,weight};
  byId.set(edge.id,edge);
  forward.set(edge.id,arc);
  add(neighbors,from,arc);
  const reverse={...arc,from:to,to:from,reverse:true};
  if(edge.both)add(neighbors,to,reverse);
  else if(edge.kind==='corridor')add(retreat,to,reverse);
  if(terminal)exits.set(edge.gate,to);
 }
 const walkNeighbors=new Map(neighbors);
 for(const [node,arcs] of retreat)walkNeighbors.set(node,[...(neighbors.get(node)??[]),...arcs]);
 return {links,exits,neighbors,byId,forward,walkNeighbors};
}

function shortest(graph,start,problems) {
 const distances=new Map([[start,0]]),previous=new Map(),open=new Set([start]);
 while(open.size){
  let current;
  for(const node of open)if(current===undefined||distances.get(node)<distances.get(current))current=node;
  open.delete(current);
  for(const arc of graph.neighbors.get(current)??[]){
   if(problems.has(arc.edge.id))continue;
   const distance=distances.get(current)+arc.weight;
   if(distance>=(distances.get(arc.to)??Infinity))continue;
   distances.set(arc.to,distance);
   previous.set(arc.to,arc);
   open.add(arc.to);
  }
 }
 return {distances,previous};
}
function pathTo(tree,end) {
 if(!tree.distances.has(end))return null;
 const path=[];
 for(let at=end;tree.previous.has(at);){
  const arc=tree.previous.get(at);
  path.push(arc);
  at=arc.from;
 }
 return path.reverse();
}
function affected(model,edge,fire,parent) {
 if(!fire||!(parent??edge).floors.includes(fire.floor))return false;
 if(!edge.flight)return within(fire.point,edge.points,fire.radius);
 const flight=model.flights.find(f=>f.id===edge.flight);
 const stairs=venueFlightPath(model,flight);
 if(edge.span){
  const [from,to]=edge.span;
  const [low,high]=flight.from===fire.floor?[0,.6]:[.4,1];
  const start=Math.max(low,Math.min(from,to)),end=Math.min(high,Math.max(from,to));
  return end>=start&&venueTravelParts(model,parent,start,end).some(part=>within(fire.point,[part.a,part.b],fire.radius));
 }
 const section=flight.from===fire.floor?stairs.slice(0,4):stairs.slice(2);
 return within(fire.point,section,fire.radius);
}

function buildRoute(model,graph,zone,gate,path,point,length) {
 const origin=zone.center;
 const first={floor:zone.floor,points:point?[point,origin]:[origin],instruction:zone.label};
 const legs=[first],travel=[];
 const z=model.floors.find(f=>f.id===zone.floor).z;
 if(point)travel.push({a:[...point,z],b:[...origin,z],floor:zone.floor});
 let landing;
 for(const {edge,reverse,projection} of path){
  const leg=legs.at(-1);
  const parent=graph.byId.get(edge.parent??edge.id);
  if(projection)travel.push({a:[...edge.points[0],z],b:[...edge.points[1],z],floor:zone.floor});
  const span=edge.span??projection??(reverse?[1,0]:[0,1]);
  travel.push(...venueTravelParts(model,parent,...span));
  if(edge.flight&&edge.span){
   const to=edge.floors.at(-1);
   landing={floor:to,stair:edge.label,retreat:edge.retreat};
   if(to!==leg.floor)legs.push({floor:to,points:[edge.points.at(-1)],instruction:edge.label+' landing'});
   else leg.points.push(edge.points.at(-1));
  }else if(edge.flight){
   leg.down=edge.flight;
   const from=model.floors.find(f=>f.id===edge.floors[0]);
   const to=model.floors.find(f=>f.id===edge.floors[1]);
   leg.instruction=(to.z>from.z?'Up via ':'To ')+edge.label.toLowerCase();
   legs.push({floor:edge.floors[1],points:[edge.points.at(-1)],instruction:edge.to});
  }else{
   for(const point of (reverse?[...edge.points].reverse():edge.points).slice(1)){
    if(point.some((value,axis)=>value!==leg.points.at(-1)[axis]))leg.points.push(point);
   }
   if(edge.kind==='exit')leg.instruction='Exit at '+edge.label;
   if(edge.kind==='outdoor')leg.instruction+=' · '+edge.label;
  }
 }
 const matches=model.routes.find(r=>r.zone===zone.id&&r.gate===gate);
 const stair=path.find(a=>a.edge.kind==='stairs')?.edge;
 const door=stair?.label??path.find(a=>a.edge.kind==='door')?.edge.label??path.at(-1)?.edge.label;
 const audioId=matches&&matches.door===door&&matches.legs.length===legs.length&&
  matches.legs.every((leg,i)=>leg.down===legs[i].down)?matches.id:null;
 return {id:matches?.id??zone.id+'-exit-'+gate,zone:zone.id,gate,door,legs,length,audioId,travel,landing,
  provisional:path.some(a=>a.edge.confidence==='exercise'),edgeIds:path.map(a=>a.edge.parent??a.edge.id),
  outside: model.outside?.find(mark=>mark.gate===gate)??null};
}

// The edge remains directed. A wearer joining midway can use only the
// remaining centerline in that direction, subject to the parent closure.
export function venueWalkwayEntries(model,graph,floor,point,radius) {
 const rooms=model.zones.filter(zone=>zone.floor===floor&&(!zone.kind||zone.kind==='room'));
 const clear=(sample,margin)=>rooms.every(room=>{
  const hit=planContainment([room.polygon],...sample);
  return !hit.inside&&hit.distance>margin;
 });
 if(!clear(point,radius))return [];
 const entries=[];
 for(const edge of graph.links){
  if(edge.kind!=='corridor'||edge.floors[0]!==floor||edge.floors[1]!==floor)continue;
  for(const [i,end] of edge.points.slice(1).entries()){
   const begin=edge.points[i];
   const dx=end[0]-begin[0],dy=end[1]-begin[1];
   const fraction=Math.max(0,Math.min(1,((point[0]-begin[0])*dx+(point[1]-begin[1])*dy)/(dx*dx+dy*dy||1)));
   const join=[begin[0]+dx*fraction,begin[1]+dy*fraction];
   const distance=Math.hypot(join[0]-point[0],join[1]-point[1]);
   // This is a modeled band around the corridor centerline, in plan units.
   if(distance+radius>38)continue;
   const samples=Math.max(1,Math.ceil(distance/4));
   if(!Array.from({length:samples+1},(_,step)=>point.map((value,axis)=>value+(join[axis]-value)*step/samples))
    .every(sample=>clear(sample,radius)))continue;
   entries.push({edge,i,join,distance,progress:(i+fraction)/(edge.points.length-1)});
  }
 }
 // Do not jump to a parallel passage solely because the nearest one is blocked.
 const nearest=Math.min(...entries.map(entry=>entry.distance));
 return entries.filter(entry=>entry.distance<=nearest+5).flatMap(({edge,i,join,distance,progress})=>{
  const arc=(points,suffix)=>({
   projection:[progress,suffix==='f'?1:0],
   edge:{...edge,points,id:edge.id+'@'+i+suffix,parent:edge.id,
    confidence:distance>.01?'exercise':edge.confidence},
   from:'wearer',to:key(floor,points.at(-1)),
   weight:points.slice(1).reduce((sum,end,j)=>sum+Math.hypot(end[0]-points[j][0],end[1]-points[j][1]),0)*(model.unitMeters??.165),
  });
  const forward=arc([point,join,...edge.points.slice(i+1)],'f');
  return edge.both?[forward,arc([point,join,...edge.points.slice(0,i+1).reverse()],'r')]:[forward];
 });
}

export function locateVenueMotion(model,graph,cursor){
 const position=venueMotionPosition(model,graph,cursor);
 if(!position)return {state:'unresolved',reason:'The simulated walking fix is unavailable.',floors:[],zones:[]};
 const {edge,at,floor,outside}=position;
 return {state:'identified',at,point:at.slice(0,2),floor,floors:edge.flight?[...edge.floors]:[floor],zones:[],
  label:outside?'Outside checkpoint':edge.flight?edge.label:edge.kind==='outdoor'?'Outdoor approach':edge.kind==='exit'?'Exit approach':'Hallway',
  zone:'walking',radius:5,cursor,outside};
}

function walkingEntries(model,graph,location){
 const {edgeId,progress,direction=1}=location.cursor;
 const {edge,from,to}=graph.forward.get(edgeId);
 const scale=model.unitMeters??.165;
 const arc=(end,endpoint,floor)=>{
  const parts=venueTravelParts(model,edge,progress,end);
  const weight=parts.reduce((sum,{a,b})=>sum+Math.hypot((a[0]-b[0])*scale,(a[1]-b[1])*scale,a[2]-b[2]),0);
  return {from:'wearer',to:endpoint,weight,edge:{...edge,id:edge.id+(end?'@ahead':'@return'),parent:edge.id,
   points:[location.point,...parts.map(part=>part.b.slice(0,2))],floors:[location.floor,floor],
   span:[progress,end],retreat:direction!==0&&(end===0?-1:1)!==direction}};
 };
 return [
  arc(1,to,edge.floors[1]),
  arc(0,from,edge.floors[0]),
 ];
}

function smokeCoversSpan(edge,smoke,parent){
 if(!edge.span)return true;
 const start=smoke.from===parent.floors[0]?0:1-smoke.fraction;
 const end=smoke.from===parent.floors[0]?smoke.fraction:1;
 const low=Math.min(...edge.span),high=Math.max(...edge.span);
 return low<end+.025&&high>start-.025;
}

export function reviewVenueRoutes(model,graph,location,fire,settings={}) {
 const empty={selected:null,options:[],connections:[],blockers:[],reason:''};
 if(location.state!=='identified')return {...empty,reason:'Route withheld until the wearer location resolves.'};
 if(location.outside)return {...empty,reason:'Wearer reached the outdoor checkpoint. SOS remains active.',outside:true};
 const entries=location.cursor?walkingEntries(model,graph,location):
  location.walkway?venueWalkwayEntries(model,graph,location.floor,location.point,location.radius??0):[];
 const zone=entries.length?{id:location.zone,floor:location.floor,center:location.point,label:location.label}:model.zones.find(z=>z.id===location.zone);
 if(!zone)return {...empty,reason:'The wearer is outside the modeled routing areas.'};
 const point=location.point??zone.center;
 const hazards=[...(fire?[{...fire,kind:'fire'}]:[]),...(settings.smoke??[])];
 const byFloor=new Map();
 for(const area of hazards){
  if(!byFloor.has(area.floor))byFloor.set(area.floor,[]);
  byFloor.get(area.floor).push({...area,radius:area.radius+(location.radius??0)});
 }
 const onFloor=byFloor.get(zone.floor)??[];
 const hazardName=area=>area.source==='forecast'?'modeled smoke':area.kind==='smoke'?'suspected smoke':'fire area';
 if(zone.kind==='outside'){
  const exposed=onFloor.find(area=>within(point,[area.point],area.radius));
  return {...empty,reason:exposed?'The outdoor wearer fix overlaps '+hazardName(exposed)+'.':
   'Wearer is already outside. SOS remains active.',outside:true};
 }
 const gap=Math.hypot(point[0]-zone.center[0],point[1]-zone.center[1]);
 const samples=Math.max(1,Math.ceil(gap/5));
 for(let i=0;!entries.length&&i<=samples;i++){
  const where=point.map((coordinate,j)=>coordinate+(zone.center[j]-coordinate)*i/samples);
  if(!planContainment([zone.polygon],...where).inside)return {...empty,reason:'The approach from the wearer position crosses an unmapped area.'};
 }
 const start=entries.length?'wearer':key(zone.floor,zone.center);
 if(entries.length)graph={...graph,neighbors:new Map(location.cursor?graph.walkNeighbors:graph.neighbors).set(start,entries)};
 const issues=new Map();
 const closedLinks=new Set(settings.closedLinks),closedGates=new Set(settings.closedGates);
 for(const edge of [...graph.links,...entries.map(arc=>arc.edge)]){
  const id=edge.parent??edge.id;
  const edit=settings.edits?.[id];
  const parent=graph.byId.get(id);
  const smokeFlight=edge.flight&&settings.smokeFlights?.find(flight=>flight.id===edge.flight&&smokeCoversSpan(edge,flight,parent));
  const area=smokeFlight?{kind:'smoke',floor:smokeFlight.from,source:smokeFlight.source}:
   [...new Set(parent.floors)].flatMap(floor=>byFloor.get(floor)??[]).find(hazard=>affected(model,edge,hazard,parent));
  if(closedLinks.has(id)||(edge.kind==='exit'&&closedGates.has(edge.gate)))issues.set(edge.id,{state:'closed',reason:'Marked blocked',floor:edge.floors[0]});
  else if(area)issues.set(edge.id,{state:'danger',reason:'Crosses '+hazardName(area),floor:area.floor});
  else if(edit?.status==='correction'||settings.corrections?.includes(id))issues.set(edge.id,{state:'unmapped',reason:'Needs correction',floor:edge.floors[0]});
  else if(settings.mode==='documented'&&edge.confidence!=='drawing')issues.set(edge.id,{state:'unmapped',reason:'No documented connection',floor:edge.floors[0]});
 }
 const smokeRoom=settings.smokeRooms?.find(room=>room.id===zone.id);
 const onStairs=location.cursor&&graph.byId.get(location.cursor.edgeId).flight;
 const hazardousStart=(!onStairs&&onFloor.find(area=>within(area.point,[point,zone.center],area.radius)))||
  (smokeRoom?{kind:'smoke',source:smokeRoom.source}:null);
 const baseline=shortest(graph,start,new Map());
 const available=shortest(graph,start,issues);
 const options=[];
 const connections=new Set();
 const blockers=new Map();
 for(const [gate,endpoint] of graph.exits){
  const expected=pathTo(baseline,endpoint);
  if(!expected)continue;
  const clear=hazardousStart?null:pathTo(available,endpoint);
  const path=clear??expected;
  const route=buildRoute(model,graph,zone,gate,path,gap?point:null,(clear?available:baseline).distances.get(endpoint));
  const first=expected.find(a=>issues.has(a.edge.id));
  const blockedId=first&&(first.edge.parent??first.edge.id);
  if(blockedId)blockers.set(blockedId,{id:blockedId,...issues.get(first.edge.id)});
  for(const arc of path)connections.add(arc.edge.parent??arc.edge.id);
  for(const arc of expected)connections.add(arc.edge.parent??arc.edge.id);
  const issue=clear?null:first&&issues.get(first.edge.id);
  options.push({...route,state:clear?'eligible':hazardousStart?'danger':issue?.state??'unmapped',
   blockedOn:hazardousStart?zone.floor:issue?.floor??null,
   blocker:clear||hazardousStart?null:blockedId,explanation:clear?'':hazardousStart?hazardName(hazardousStart)+' overlaps wearer approach':issue?.reason??'No connected path'});
 }
 options.sort((a,b)=>a.length-b.length||a.gate-b.gate);
 return {options,selected:options.find(r=>r.state==='eligible')??null,connections:[...connections],blockers:[...blockers.values()],
  reason:hazardousStart?'The mapped approach from the wearer overlaps '+hazardName(hazardousStart)+'.':
   options.length===0?'No connected exit is mapped for this location.':
   settings.mode==='documented'?'No available route is supported by drawings throughout.':
   'All mapped exits are blocked or require a corrected connection.'};
}

export function reviewMarker(model,edge,floor) {
 if(!edge.floors.includes(floor))return null;
 if(edge.flight)return edge.points[edge.floors.indexOf(floor)];
 const a=edge.points[0],b=edge.points.at(-1);
 if(edge.kind==='exit')return b;
 return [(a[0]+b[0])/2,(a[1]+b[1])/2];
}
