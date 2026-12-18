import {planContainment} from './plan-containment.mjs';

export function pointSegmentDistance(point,a,b) {
  const dx=b[0]-a[0],dy=b[1]-a[1];
  const fraction=Math.min(1,Math.max(0,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
  return Math.hypot(point[0]-a[0]-dx*fraction,point[1]-a[1]-dy*fraction);
}
export function identifyVenueLocation(dataset,fix,{includeDisplayOnly=false}={}) {
  const unresolved=(reason,floors=[],zones=[])=>({state:'unresolved',reason,floors,zones});
  if(!fix||![fix.x,fix.y,fix.radius,fix.height,fix.heightError].every(Number.isFinite)||
     fix.heightError<0||fix.radius<0) return unresolved('Indoor fix unavailable.');
  const altitude=[fix.height-fix.heightError,fix.height+fix.heightError];
  const floors=dataset.floors.filter(f=>f.band&&altitude[1]>=f.band[0]&&altitude[0]<=f.band[1]).map(f=>f.id);
  if(floors.length!==1)return unresolved(floors.length?'Height overlaps more than one floor.':'Height is outside modeled floor ranges.',floors);
  const floor=dataset.floors.find(f=>f.id===floors[0]);
  if(altitude[0]<floor.band[0]||altitude[1]>floor.band[1])
    return unresolved('Height is too uncertain for a single floor.',floors);
  const candidates=[];
  for(const zone of dataset.zones.filter(z=>z.floor===floor.id&&(includeDisplayOnly||!z.displayOnly))){
    const hit=planContainment([zone.polygon],fix.x,fix.y);
    if(hit.inside||hit.distance<=fix.radius)candidates.push({id:zone.id,single:hit.inside&&hit.distance>fix.radius});
  }
  const zones=candidates.map(c=>c.id);
  if(candidates.length!==1||!candidates[0].single)
    return unresolved(candidates.length?'The position overlaps a boundary or several zones.':'No modeled room or public zone contains the fix.',floors,zones);
  return {state:'identified',floor:floor.id,zone:candidates[0].id,point:[fix.x,fix.y],radius:fix.radius,floors,zones};
}

export function venueFlightPath(dataset,flight) {
  const stair=dataset.stairs.find(item=>item.id===flight.stair);
  const top=stair.landings[flight.from],bottom=stair.landings[flight.to];
  const upper=dataset.floors.find(floor=>floor.id===flight.from).z;
  const lower=dataset.floors.find(floor=>floor.id===flight.to).z;
  if(flight.shape==='spiral'){
    const turn=Array.from({length:15},(_,i)=>{
      const t=i/14, angle=t*Math.PI*2;
      return [top[0]+Math.cos(angle)*55,top[1]+Math.sin(angle)*55,upper+(lower-upper)*t];
    });
    return [[...top,upper],...turn,[...bottom,lower]];
  }
  const mid=(upper+lower)/2;
  const x=(top[0]+bottom[0])/2,y=(top[1]+bottom[1])/2;
  const runEnd=Math.max(top[0],bottom[0])+60;
  return [[...top,upper],[top[0],top[1]+27,upper],
    [runEnd,y+27,mid],[runEnd,y-27,mid],
    [bottom[0],bottom[1]-27,lower],[...bottom,lower]];
}

export function venueRouteTrace(dataset,route) {
  const vertices=route.travel?.length?[route.travel[0].a,...route.travel.map(part=>part.b)]:[];
  for(const leg of route.travel?.length?[]:route.legs){
    const floor=dataset.floors.find(f=>f.id===leg.floor);
    for(const point of leg.points)vertices.push([...point,floor.z]);
    if(!leg.down)continue;
    const flight=dataset.flights.find(f=>f.id===leg.down);
    vertices.push(...venueFlightPath(dataset,flight).slice(1));
  }
  return vertices.filter((p,i)=>i===0||p.some((value,axis)=>value!==vertices[i-1][axis]));
}

export function visibleVenueFloors(dataset,active,wearer,stack,fire) {
  const focus=dataset.floors.find(f=>f.id===active);
  const origin=dataset.floors.find(f=>f.id===wearer)??focus;
  if(!stack||focus.z>Math.max(0,origin.z))return [focus.id];
  const fireLevel=dataset.floors.find(f=>f.id===fire);
  const bottom=Math.min(0,origin.z,focus.z,fireLevel?.z??0);
  return dataset.floors.filter(f=>f.z>=bottom&&f.z<=Math.max(0,origin.z)).map(f=>f.id);
}

function pathLength(dataset,route) {
  const points=venueRouteTrace(dataset,route);
  return points.slice(1).reduce((meters,point,i)=>{
    const [x,y,z]=points[i];
    return meters+Math.hypot((point[0]-x)*.165,(point[1]-y)*.165,point[2]-z);
  },0);
}
function flightIntersects(dataset,legs,fire) {
  return legs.some(leg=>{
    if(!leg.down)return false;
    const flight=dataset.flights.find(item=>item.id===leg.down);
    if(fire.floor!==flight.from&&fire.floor!==flight.to)return false;
    const stairs=venueFlightPath(dataset,flight);
    return legIntersects({points:fire.floor===flight.from?stairs.slice(0,4):stairs.slice(2)},fire);
  });
}
function legIntersects(leg,fire) {
  const points=leg.points;
  if(points.length===1)return Math.hypot(points[0][0]-fire.point[0],points[0][1]-fire.point[1])<=fire.radius;
  return points.slice(1).some((p,i)=>pointSegmentDistance(fire.point,points[i],p)<=fire.radius);
}

export function checkVenueRoutes(dataset,location,fire,closedGates=[]) {
  if(location.state!=='identified')return {selected:null,options:[],reason:'Route paused until the wearer location resolves.'};
  const candidates=dataset.routes.filter(r=>r.zone===location.zone);
  const options=candidates.map(route=>{
    const [first,...remaining]=route.legs;
    const origin=first.points[0],point=location.point??origin;
    const zone=dataset.zones.find(z=>z.id===location.zone);
    const approachLength=Math.hypot(point[0]-origin[0],point[1]-origin[1]);
    const pieces=Math.max(1,Math.ceil(approachLength/5));
    const fits=[...Array(pieces+1)].every((_,i)=>planContainment([zone.polygon],point[0]+(origin[0]-point[0])*i/pieces,point[1]+(origin[1]-point[1])*i/pieces).inside);
    const legs=approachLength>0?[{...first,points:[point,...first.points]},...remaining]:route.legs;
    const area=fire&&{...fire,radius:fire.radius+(location.radius??0)};
    const blocked=area&&(legs.some(leg=>leg.floor===area.floor&&legIntersects(leg,area))||flightIntersects(dataset,legs,area));
    const closed=closedGates.includes(route.gate);
    const state=blocked?'danger':closed?'closed':!fits?'unmapped':'eligible';
    return {...route,legs,state,length:pathLength(dataset,{...route,legs}),blockedOn:blocked?fire.floor:null};
  }).sort((a,b)=>a.length-b.length||a.id.localeCompare(b.id));
  return {options,selected:options.find(r=>r.state==='eligible')??null,
    reason:options.length?'Every candidate is blocked, closed or lacks a modeled approach from this position.':'No reviewed connection is available for this zone.'};
}

export function venueRoutePrompt(dataset,location,route){
  if(!route) return location.state==='unresolved'
    ? 'Simulation. Location uncertain. Route unavailable.'
    : 'Simulation. No clear modeled route.';
  const zone=dataset.zones.find(z=>z.id===route.zone);
  const gate=dataset.gates.find(g=>g.id===route.gate);
  const start=zone.label+' on floor '+zone.floor.replace('F','')+'. ';
  if(route.provisional) return 'Simulation. Illustrative stair connection. '+start+
    'Follow the marked path to the '+route.door.toLowerCase()+'. '+(route.legs.length>2?'Transfer at floor two. ':'')+
    'Continue down to floor one, then follow the path toward '+gate.label+'.';
  return 'Simulation. '+start+'Via '+route.door+', follow the marked path toward '+gate.label+'.';
}
