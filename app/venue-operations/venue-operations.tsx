'use client';

import {useEffect,useMemo,useRef,useState} from 'react';
import {Box,Layers3,Map as MapIcon} from 'lucide-react';
import {publicAsset} from '../../lib/operations/public-asset.mjs';
import modelData from '../../public/models/escape/whole/venue.json';
import {buildVenueReview,reviewVenueRoutes} from '../../lib/operations/venue-review.mjs';
import {VenuePlan} from '../escape-model/venue/plan';
import type {CheckedRoute,MapDevice,MaskPath,SmokeMap,VenueData} from '../escape-model/venue/types';
import {maskRouteColor,type Feed,type Reading} from './use-venue-feed';
import '../escape-model/venue/venue.css';

const model=modelData as unknown as VenueData;
// The SVG plan and the WebGL textures share the deployment's asset root.
const floorAssets:Record<string,string>=Object.fromEntries(
 model.floors.filter(floor=>floor.image).map(floor=>[floor.image!,publicAsset(floor.image!)])
);
const graph=buildVenueReview(model);
const emptySmoke:SmokeMap={cells:[],rooms:[],flights:[]};
const referenceStarts:Record<string,string>={
 B2:'b2-plaza',B1:'b1-c','1F':'hall-3','2F':'2F-concourse','3F':'3F-central',
 '4F':'4F-central','5F':'5F-central','6F':'6F-narcissus',
};
type Scene=ReturnType<typeof import('../escape-model/venue/scene.mjs')['mountVenueScene']>;

export function VenueBuildingMap({feed,selected,subject}:{
 feed:Feed|null;selected:Reading|undefined;subject:Reading|undefined;
}){
 const [plan,setPlan]=useState(false),[failed,setFailed]=useState(false);
 const [floorChoice,setFloorChoice]=useState<{floor:string;mask:string|undefined}|null>(null);
 const host=useRef<HTMLDivElement|null>(null),scene=useRef<Scene|null>(null);
 const chosenFloor=floorChoice?.mask===selected?.id?floorChoice?.floor:undefined;
 const floor=model.floors.find(item=>item.id===(chosenFloor||selected?.location.floor||feed?.fire?.floor))??
  model.floors.find(item=>item.id==='1F')!;
 const guidance=feed&&subject?.fresh?subject.guidance:null;
 const route=guidance?.route??null, door=guidance?.door??undefined;
 const smoke=feed?.smoke??emptySmoke, fire=feed?.fire??null;
 const mapPlan=plan||failed,evacuating=Boolean(feed?.evacuation);
 const routeColor=evacuating?maskRouteColor(subject?.id):'#68ffcd';
 const maskPaths=useMemo<MaskPath[]>(()=>feed?.evacuation?feed.readings.flatMap(reading=>
  reading.id!==subject?.id&&reading.fresh&&reading.guidance?.route?
   [{id:reading.id,route:reading.guidance.route,color:maskRouteColor(reading.id)}]:[]):[],[feed,subject?.id]);
 const fleet=useMemo<MapDevice[]>(()=>feed?.readings.flatMap(reading=>{
  const {id,fix,location,sos}=reading;
  return reading.fresh&&fix&&location.state==='identified'&&location.floor?
   [{id,floor:location.floor,point:location.point??[fix.x,fix.y],elevation:location.at?.[2],sos,selected:id===selected?.id,
    color:reading.emergencyAlert==='evacuate'?reading.guidance?.route?maskRouteColor(id):'#ffbe89':undefined}]:[];
 })??[],[feed,selected?.id]);
 const referenceRoutes=useMemo<CheckedRoute[]>(()=>{
  if(!feed||fire||feed.evacuation)return [];
  if(route)return guidance?.alternatives??[];
  const zone=model.zones.find(item=>item.id===referenceStarts[floor.id]);
  if(!zone)return [];
  return reviewVenueRoutes(model,graph,{state:'identified',zone:zone.id,point:zone.center,floor:floor.id},null,
   {smoke:smoke.cells,smokeRooms:smoke.rooms,smokeFlights:smoke.flights}).options
   .filter((option:CheckedRoute)=>option.state==='eligible').slice(0,3);
 },[feed,fire,route,guidance?.alternatives,floor.id,smoke]);
 const sceneState=useMemo(()=>({
  active:floor.id,route,fire,fix:null,fixFloor:subject?.location.floor,
  closed:[],stack:true,allRoutes:false,options:[],angle:'orbit',markers:[],historical:false,
  wholeBuilding:true,door,air:{regions:[],observations:[]},smoke,
  showSmoke:true,useMasks:true,walkAt:null,roomSOS:false,walkFloors:[],trail:[],fleet,referenceRoutes,maskPaths,routeColor,
 }),[floor.id,route,fire,subject?.location.floor,door,smoke,fleet,referenceRoutes,maskPaths,routeColor]);
 const latest=useRef(sceneState);
 latest.current=sceneState;
 useEffect(()=>{
  if(mapPlan||!host.current)return;
  const element=host.current;
  let active=true;
  const fallback=(event:Event)=>{event.preventDefault();setFailed(true);};
  element.addEventListener('webglcontextlost',fallback,true);
  import('../escape-model/venue/scene.mjs').then(module=>{
   if(!active)return;
   scene.current=module.mountVenueScene(element,model,floorAssets,()=>{});
   scene.current.update(latest.current);
  }).catch(()=>{if(active)setFailed(true);});
  return ()=>{
   active=false;element.removeEventListener('webglcontextlost',fallback,true);
   scene.current?.dispose();scene.current=null;
  };
 },[mapPlan]);
 useEffect(()=>{scene.current?.update(sceneState);},[sceneState]);
 return <section className="rw-building" aria-label="Convention Center building map">
  <div className="rw-building-toolbar">
   <div className="rw-view-pick" role="group" aria-label="Building map view">
    <button className="rw-button" disabled={failed} aria-pressed={!mapPlan} onClick={()=>setPlan(false)}>
     <Box size={15}/> 3D</button>
    <button className="rw-button" aria-pressed={mapPlan} onClick={()=>setPlan(true)}>
     <MapIcon size={15}/> Floor plan</button>
   </div>
   <div className="rw-floor-pick" role="group" aria-label="Building floors">
    <Layers3 size={15} aria-hidden="true"/>
    {model.floors.map(item=><button type="button" className="rw-button" key={item.id} aria-pressed={item.id===floor.id}
     data-evacuating={evacuating} data-fire-floor={fire?.floor===item.id}
     title={evacuating?item.label+' · Evacuation active':item.label}
     onClick={()=>setFloorChoice({floor:item.id,mask:selected?.id})}>{item.id}</button>)}
   </div>
  </div>
  <div className="rw-building-stage">
   {mapPlan?<VenuePlan model={model} assets={floorAssets} floor={floor} selected={route} options={[]} closed={[]} fire={fire}
    fix={null} activeFloor={undefined} displayRoutes={false} door={door} placeMode={null}
    place={()=>{}} markers={[]} pick={()=>{}} historical={false} air={{regions:[],observations:[]}}
    smoke={smoke} roomSOS={false} fleet={fleet} referenceRoutes={referenceRoutes} maskPaths={maskPaths} routeColor={routeColor}/>:
    <div className="rw-venue-scene" ref={host}/>}
  </div>
  <div className="rw-map-key" aria-label="Map legend">
   <span><i data-key="mask"/>Mask</span><span><i data-key="sos"/>SOS</span>
   {route&&<span><i data-key="route" style={{backgroundColor:routeColor}}/>{subject?.id} route</span>}
   {maskPaths.length>0&&<span><i data-key="alternate"/>Other mask routes</span>}
   {evacuating&&!fire&&<span>Routes provisional · Source unconfirmed</span>}
   {!route&&referenceRoutes.length>0&&<span><i data-key="main"/>Main mapped path · reference</span>}
   {referenceRoutes.length>(route?0:1)&&<span><i data-key="alternate"/>Alternate paths</span>}
   {smoke.cells.length>0&&<span><i data-key="smoke"/>Modeled smoke</span>}
   {failed&&<span>3D unavailable · floor plan shown</span>}
  </div>
 </section>;
}
