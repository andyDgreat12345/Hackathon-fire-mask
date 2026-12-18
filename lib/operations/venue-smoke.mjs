import {planContainment} from './plan-containment.mjs';
import {analyzeVenueAir} from './venue-air.mjs';

export const smokeDuration=240;
const spacing=34;
const sourceReach=75;
const sensorReach=38;
const leadSeconds=30;
const horizontalSpeed=1.4;
const doorDelay=12;
const stairTimes={up:14,down:45};
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const nodeKey=(floor,point)=>floor+'@'+point.map(value=>value.toFixed(3)).join(',');
const roomZone=zone=>!zone.kind||zone.kind==='room';

export function buildVenueSmokeNetwork(model,graph){
 const nodes=new Map(),flights=[];
 const node=(floor,point)=>{
  const id=nodeKey(floor,point);
  if(!nodes.has(id))nodes.set(id,{id,floor,point,neighbors:new Map()});
  return nodes.get(id);
 };
 const scale=model.unitMeters??.165;
 const join=(a,b,seconds,downward=false)=>{
  if(a!==b&&seconds<(a.neighbors.get(b)?.seconds??Infinity))a.neighbors.set(b,{seconds,downward});
 };
 for(const edge of graph.links){
  if(edge.kind==='outdoor')continue;
  const [floor,other]=edge.floors;
  if(edge.flight){
   const a=node(floor,edge.points[0]),b=node(other,edge.points.at(-1));
   const descending=model.floors.find(item=>item.id===floor).z>model.floors.find(item=>item.id===other).z;
   const low=descending?b:a,high=descending?a:b;
   join(low,high,stairTimes.up);
   join(high,low,stairTimes.down,true);
   flights.push({id:edge.flight,low,high});
   continue;
  }
  for(const [i,end] of edge.points.slice(1).entries()){
   const start=edge.points[i],length=distance(start,end);
   if(!length)continue;
   const steps=Math.ceil(length/spacing);
   const seconds=(length*scale/horizontalSpeed+(edge.kind==='door'?doorDelay:0))/steps;
   let a=node(floor,start);
   for(let step=1;step<=steps;step++){
    const b=node(floor,start.map((value,j)=>value+(end[j]-value)*step/steps));
    join(a,b,seconds);join(b,a,seconds);
    a=b;
   }
  }
 }
 const rooms=model.zones.filter(roomZone).map(room=>({...room,node:nodes.get(nodeKey(room.floor,room.center))}));
 return {nodes:[...nodes.values()],rooms,flights,scale,outside:model.zones.filter(zone=>zone.kind==='outside')};
}

function smokeAnchor(network,floor,point,reach){
 const contains=zone=>zone.floor===floor&&planContainment([zone.polygon],...point).inside;
 if(network.outside.some(contains))return {};
 const room=network.rooms.find(contains);
 if(room)return {room,node:room.node,gap:distance(point,room.center)};
 let closest, gap=reach;
 for(const node of network.nodes){
  if(node.floor!==floor)continue;
  const offset=distance(node.point,point);
  if(offset<gap){closest=node;gap=offset;}
 }
 return {node:closest,gap};
}

function propagate(seeds,time,downwardAirflow){
 const arrivals=new Map(),open=new Set();
 const seed=(node,at,source)=>{
  if(node&&at<=time&&at<(arrivals.get(node)?.at??Infinity)){
   arrivals.set(node,{at,source});
   open.add(node);
  }
 };
 for(const entry of seeds)seed(entry.node,entry.at,entry.source);
 while(open.size){
  let winner;
  for(const node of open)if(!winner||arrivals.get(node).at<arrivals.get(winner).at)winner=node;
  open.delete(winner);
  const {at,source}=arrivals.get(winner);
  for(const [node,{seconds,downward}] of winner.neighbors){
   if(!downward||downwardAirflow)seed(node,at+seconds,source);
  }
 }
 return arrivals;
}

export function forecastVenueSmoke(network,fire,time,downwardAirflow=false){
 const fireAnchor=smokeAnchor(network,fire.floor,fire.point,sourceReach);
 const travelTime=gap=>gap*network.scale/horizontalSpeed;
 const origin={node:fireAnchor.node,at:(fire.startedAt??0)+travelTime(fireAnchor.gap??0),source:'forecast'};
 return {fireAnchor,travelTime,origin,arrivals:propagate([origin],time,downwardAirflow)};
}

export function simulateVenueSmoke(network,fire,readings,time,useMasks=true,downwardAirflow=false){
 const ignition=fire?.startedAt??0;
 if(!network||!fire||ignition>time){
  return {air:analyzeVenueAir(readings,time,()=>false),smoke:{cells:[],rooms:[],flights:[]}};
 }
 const spreadTime=Math.min(time,fire.spreadStopsAt??time);
 const {fireAnchor,travelTime,origin,arrivals:forecast}=forecastVenueSmoke(network,fire,spreadTime+leadSeconds,downwardAirflow);
 const anchors=new Map();
 const air=analyzeVenueAir(readings,time,reading=>{
  const observedAt=reading.atSecond??0;
  if(observedAt<ignition)return false;
  const anchor=smokeAnchor(network,reading.floor,reading.point,sensorReach);
  const expected=forecast.get(anchor.node);
  if(!expected||expected.at+travelTime(anchor.room?0:anchor.gap)>observedAt+leadSeconds)return false;
  anchors.set(reading.id,anchor);
  return true;
 });
 const roomSources=new Map(fireAnchor.room?[[fireAnchor.room.id,'forecast']]:[]);
 const updates=useMasks?air.regions.map(region=>{
  const {node,room}=anchors.get(region.id);
  if(room)roomSources.set(room.id,'mask');
  return {node,at:region.atSecond,source:'mask'};
 }):[];
 const arrivals=updates.length?propagate([origin,...updates],spreadTime,downwardAirflow):forecast;
 const current=node=>{
  const arrival=arrivals.get(node);
  return arrival&&arrival.at<=spreadTime?arrival:undefined;
 };
 const cells=Array.from(arrivals).filter(([,arrival])=>arrival.at<=spreadTime).map(([node,{source}])=>({
  id:node.id,floor:node.floor,point:node.point,radius:22,source,kind:'smoke',
 }));
 const rooms=network.rooms.flatMap(room=>{
  const source=roomSources.get(room.id)??current(room.node)?.source;
  return source?[{id:room.id,floor:room.floor,polygon:room.polygon,source}]:[];
 });
 const flights=network.flights.flatMap(({id,low,high})=>{
  const up=current(low),down=downwardAirflow?current(high):undefined;
  const descending=down&&(!up||down.at<up.at);
  const lead=descending?down:up;
  if(!lead)return [];
  return [{id,from:descending?high.floor:low.floor,to:descending?low.floor:high.floor,source:lead.source,
   fraction:Math.min(1,(spreadTime-lead.at)/(descending?stairTimes.down:stairTimes.up))}];
 });
 return {air,smoke:{cells,rooms,flights}};
}
