import {planContainment} from './plan-containment.mjs';
import {identifyVenueLocation} from './venue-routing.mjs';
import {locateVenueMotion,reviewVenueRoutes,venueWalkwayEntries} from './venue-review.mjs';

const missingZone='No modeled room or public zone contains the fix.';
const isRoom=zone=>zone&&(!zone.kind||zone.kind==='room');

function roomHandoff(model,graph,location,zone,options,fire,settings){
 for(const route of options.filter(option=>option.state==='eligible')){
  const points=route.legs[0].points;
  let door;
  for(const [i,end] of points.slice(1).entries()){
   const begin=points[i];
   const steps=Math.max(1,Math.ceil(Math.hypot(end[0]-begin[0],end[1]-begin[1])/4));
   for(let step=1;step<=steps;step++){
    const point=begin.map((value,axis)=>Math.round(value+(end[axis]-value)*step/steps));
    const hit=planContainment([zone.polygon],...point);
    if(hit.inside)continue;
    door??={floor:zone.floor,point,simulated:!!zone.simulatedDoor};
    const height=model.floors.find(floor=>floor.id===zone.floor).z;
    const check=identifyVenueLocation(model,{x:point[0],y:point[1],height,heightError:.35,radius:location.radius},
     {includeDisplayOnly:true});
    if(check.reason!==missingZone||!venueWalkwayEntries(model,graph,zone.floor,point,location.radius).length)continue;
    const target={...location,point,zone:'hallway-'+zone.floor,label:'Hallway',walkway:true,cursor:undefined};
    if(reviewVenueRoutes(model,graph,target,fire,settings).selected)return {door,handoff:{floor:zone.floor,point},route};
   }
  }
 }
 return null;
}

export function calculateVenueGuidance(model,graph,fix,fire,settings={}){
 const fixLocation=settings.walkCursor?locateVenueMotion(model,graph,settings.walkCursor):identifyVenueLocation(model,fix,{includeDisplayOnly:!model.id});
 // The simulator knows the exact point along the mapped connection. Preserve
 // the room label through the approach even as the fix nears the wall.
 const trackedRoom=settings.walkCursor?.roomId&&model.zones.find(zone=>zone.id===settings.walkCursor.roomId&&
  zone.floor===fixLocation.floor&&isRoom(zone)&&planContainment([zone.polygon],...fixLocation.point).inside);
 const location=trackedRoom?{...fixLocation,zone:trackedRoom.id,label:trackedRoom.label,zones:[trackedRoom.id]}:
  settings.walkCursor&&fix?{...fixLocation,radius:fix.radius}:fixLocation;
 if(model.id||settings.walkCursor&&!trackedRoom)return {location,evaluation:reviewVenueRoutes(model,graph,location,fire,settings)};
 const zone=model.zones.find(item=>item.id===location.zone);
 if(isRoom(zone)){
  const audit=reviewVenueRoutes(model,graph,location,fire,settings);
  const doorway=zone.displayOnly?null:roomHandoff(model,graph,location,zone,audit.options,fire,settings);
  const planned=settings.planRoomRoute?doorway?.route:null;
  const reason=doorway?(planned?'Reach the marked doorway first. The exit route will update when the hallway fix arrives.':
   'Reach the marked doorway. The route appears after a hallway fix.'):
   zone.displayOnly?'This room has no modeled doorway.':'No clear, mapped connection from this room to a hallway.';
  const prompt=doorway?'Simulation. Walk through the marked doorway into the hallway. Wait for the next direction.':
   'Simulation. Hallway directions are paused. SOS remains active.';
  return {location,evaluation:{...audit,selected:null,options:[],reason,
   guidance:doorway?{phase:'room',prompt,door:doorway.door,handoff:doorway.handoff,
    ...(planned?{planned}:{}),
    ...(settings.walkRooms?{roomWalk:{gate:doorway.route.gate,travel:doorway.route.travel}}:{})}:{phase:'room-blocked',prompt}}};
 }
 const floor=location.floor??location.floors[0];
 const point=fix&&[fix.x,fix.y];
 const useNetwork=point&&zone?.kind!=='outside'&&
  (location.reason===missingZone||location.state==='identified'&&point.some((value,i)=>value!==zone.center[i]))&&
  venueWalkwayEntries(model,graph,floor,point,fix.radius).length>0;
 const start=useNetwork?{state:'identified',point,floor,radius:fix.radius,zone:zone?.id??'hallway-'+floor,
  label:zone?.label??'Hallway',floors:[floor],zones:zone?[zone.id]:[],walkway:true}:location;
 return {location:start,evaluation:reviewVenueRoutes(model,graph,start,fire,settings)};
}
