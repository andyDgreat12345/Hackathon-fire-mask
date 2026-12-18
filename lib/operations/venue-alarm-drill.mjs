import {venueAlarmAreas,venueDetectorAddress,resolveVenueAlarm} from './venue-alarm.mjs';
import {simulatedAirReading} from './venue-air.mjs';
import {forecastVenueSmoke,smokeDuration} from './venue-smoke.mjs';
import {planContainment} from './plan-containment.mjs';

const step=5;
const exerciseLead=20;
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

export function buildVenueAlarmDrill(model,network,sourceId){
 const area=venueAlarmAreas(model).find(zone=>zone.id===sourceId);
 if(!area)return null;
 const events=['smoke','heat'].map((kind,i)=>({
  address:venueDetectorAddress(area.id,kind),atSecond:(i+1)*step,state:'alarm',
 }));
 const origin=resolveVenueAlarm(model,events,smokeDuration).origin;
 const fire={floor:area.floor,point:area.center,startedAt:origin.decidedAt};
 const {arrivals}=forecastVenueSmoke(network,fire,smokeDuration);
 const indoors=node=>!network.outside.some(zone=>zone.floor===node.floor&&planContainment([zone.polygon],...node.point).inside);
 const eligible=node=>arrivals.has(node)&&indoors(node);
 const inArea=node=>node.floor===area.floor&&planContainment([area.polygon],...node.point).inside;
 const landings=new Set(network.flights.flatMap(flight=>[flight.low,flight.high]));
 // Prefer a landing near the source floor. Fall back to the reachable corridor
 // and room centerlines on levels with no stair in the connected map.
 const sameFloor=[...arrivals.keys()].filter(node=>node.floor===area.floor&&eligible(node));
 sameFloor.sort((a,b)=>Number(inArea(a))-Number(inArea(b))||
  Number(landings.has(b))-Number(landings.has(a))||arrivals.get(a).at-arrivals.get(b).at);
 const sites=[],readings=[],pairTimes=[];
 for(const node of sameFloor){
  if(sites.some(prior=>distance(prior.point,node.point)<220))continue;
  const earlier=[...node.neighbors.keys()].filter(peer=>peer.floor===node.floor&&eligible(peer)&&
   distance(peer.point,node.point)>=7&&arrivals.get(peer).at<=arrivals.get(node).at)
   .sort((a,b)=>arrivals.get(a).at-arrivals.get(b).at)[0];
  if(!earlier)continue;
  // Scenario packets simulate a plume ahead of the forecast. The route service
  // only receives time-stamped readings and panel events.
  const observed=Math.max(origin.decidedAt+2*step,Math.floor((arrivals.get(node).at-exerciseLead)/step)*step);
  for(const [offset,probe] of [[-step,earlier],[0,node]]){
   readings.push({...simulatedAirReading('Mask '+(readings.length+1),probe.floor,probe.point,'elevated'),
    atSecond:observed+offset});
  }
  pairTimes.push(observed);
  sites.push(node);
  if(sites.length===2)break;
 }
 readings.sort((a,b)=>a.atSecond-b.atSecond);
 const firstPair=pairTimes.length?Math.min(...pairTimes):null;
 return {events,readings,locatedAt:origin.decidedAt,firstPair};
}
