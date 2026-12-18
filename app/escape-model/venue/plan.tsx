'use client';
import type {AirAnalysis,CheckedRoute,Fire,Fix,Floor,FloorPoint,MapDevice,MaskPath,Point,ReviewMarker,SmokeMap,VenueData} from './types';
import {reviewMarker} from '../../../lib/operations/venue-review.mjs';
const path=(pts:Point[])=>pts.map(p=>p.join(',')).join(' ');

export function VenuePlan({model,floor,selected,options,closed,fire,fix,activeFloor,displayRoutes,door,placeMode,place,assets,markers,pick,historical,air,smoke,roomSOS,fleet=[],referenceRoutes=[],maskPaths=[],routeColor='#68ffcd'}:{
 model:VenueData;floor:Floor;selected:CheckedRoute|null;options:CheckedRoute[];closed:number[];fire:Fire|null;fix:Fix|null;
 activeFloor:string|undefined;door?:FloorPoint;displayRoutes:boolean;placeMode:'fire'|'wearer'|'air'|null;place:(p:Point)=>void;assets?:Record<string,string>;markers:ReviewMarker[];pick:(id:string)=>void;historical:boolean;air:AirAnalysis;smoke:SmokeMap;roomSOS:boolean;fleet?:MapDevice[];referenceRoutes?:CheckedRoute[];maskPaths?:MaskPath[];routeColor?:string;
}){
 const detail=floor.footprint;
 const [l,t,r,b]=detail?[detail[0]-125,detail[1]-125,detail[2]+125,detail[3]+125]:model.geometryBounds;
 const [il,it,ir,ib]=floor.imageBounds??[0,0,4516,3195];
 const visibleGates=floor.id==='1F'?model.gates:[];
 const title=floor.label+' plan · '+(placeMode?'Click to place '+placeMode:'view only');
 const stairs=model.stairs.filter(stair=>stair.landings[floor.id]);
 const rooms=model.zones.filter(zone=>zone.floor===floor.id);
 return <svg className={'vr-plan '+(placeMode?'placing':'')} aria-label={title} role={markers.length&&!placeMode?'group':'img'} viewBox={[l,t,r-l,b-t].join(' ')}
  onClick={e=>{
   if(!placeMode)return;
   const matrix=e.currentTarget.getScreenCTM();
   if(!matrix)return;
   const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
   if(p.x>=l&&p.x<=r&&p.y>=t&&p.y<=b)place([Math.round(p.x),Math.round(p.y)]);
  }}>
  <rect x={l} y={t} width={r-l} height={b-t} fill="#112830"/>
  {floor.image&&<image x={il} y={it} width={ir-il} height={ib-it} href={assets?.[floor.image]??floor.image} opacity={floor.referenceOnly?".86":".40"} preserveAspectRatio="none"/>}
  {model.surfaces.filter(surface=>surface.floor===floor.id).map((surface,i)=>
   <polygon key={i} points={path(surface.polygon)} fill="#326572" fillOpacity=".5"/>)}
  {rooms.map(z=><g key={z.id}>
   <polygon points={path(z.polygon)} fill="#196154" fillOpacity=".36" stroke="#76baa2" strokeWidth="5"/>
   <text x={z.center[0]} y={z.center[1]} className={'vr-plan-text '+(z.displayOnly?'reference':'')} textAnchor="middle">{z.label}</text>
  </g>)}
  {displayRoutes&&(model.id?options:model.routes).flatMap(route=>{
   if(floor.id!=='1F'&&!options.some(option=>option.id===route.id))return [];
   if(floor.id==='1F'&&route.legs.length!==1&&!options.some(option=>option.id===route.id))return [];
   const state=options.find(option=>option.id===route.id)?.state;
   const rejected=state==='danger'||state==='closed';
   return route.legs.filter(leg=>leg.floor===floor.id).map((leg,i)=>
    <polyline key={route.id+'-'+i} points={path(leg.points)} fill="none" stroke={rejected?'#ffae92':route.provisional?'#eccb8f':'#a7c8d8'}
     strokeWidth={rejected?12:5} opacity={rejected?.9:.45} strokeDasharray={rejected?'24 17':undefined}/>);
  })}
  {smoke.rooms.filter(room=>room.floor===floor.id).map(room=><polygon key={room.id} data-test="smoke-room"
   points={path(room.polygon)} fill={room.source==='mask'?'#f4b86a':'#b8a0e9'} fillOpacity=".3" pointerEvents="none"/>)}
  {smoke.cells.filter(cell=>cell.floor===floor.id).map(cell=><circle key={cell.id} data-test="smoke-cell"
   cx={cell.point[0]} cy={cell.point[1]} r={cell.radius} fill={cell.source==='mask'?'#e6ab63':'#af9edb'} fillOpacity=".28" pointerEvents="none"/>)}
  {smoke.flights.filter(flight=>flight.from===floor.id||flight.to===floor.id&&flight.fraction===1).map(flight=>{
   const route=model.flights.find(item=>item.id===flight.id)!;
   const [x,y]=model.stairs.find(stair=>stair.id===route.stair)!.landings[floor.id];
   return <circle key={flight.id} data-test="smoke-stair" cx={x} cy={y} r="38" stroke="#c3adef"
    fill="none" strokeWidth="8" strokeDasharray="13 7" pointerEvents="none"><title>Smoke at stair landing</title></circle>;
  })}
  {air.regions.filter(region=>region.floor===floor.id).map(region=><circle key={region.id} data-test="smoke-region"
   cx={region.point[0]} cy={region.point[1]} r={region.radius} fill="#efb25b" fillOpacity=".25" stroke="#efb25b" strokeWidth="5" strokeDasharray="14 10">
   <title>Linked mask evidence · {region.id}</title>
  </circle>)}
  {air.observations.filter(reading=>reading.floor===floor.id).map(reading=><circle key={reading.id} data-test="air-marker"
   cx={reading.point[0]} cy={reading.point[1]} r="14" fill={reading.state==='background'?'#8fc4cb':reading.state==='warming'?'#a2a7ac':'#efb25b'}
   stroke="#112830" strokeWidth="5"><title>{reading.id} · TVOC {reading.tvoc} ppb</title></circle>)}
  {fire?.floor===floor.id&&<g data-test="fire-shape">
   <circle cx={fire.point[0]} cy={fire.point[1]} r={fire.radius} fill="#f56943" stroke="#ffa680" opacity=".75" strokeWidth="7"/>
   <circle cx={fire.point[0]} cy={fire.point[1]} r="17" fill="#fff2c9"/>
   <title>{fire.label??'Placed fire'}</title>
  </g>}
  {referenceRoutes.flatMap((route,index)=>route.legs.filter(leg=>leg.floor===floor.id).map((leg,i)=>
   <polyline key={route.id+'-'+i} data-reference-route={index===0&&!selected?'main':'alternate'} points={path(leg.points)}
    fill="none" stroke={index===0&&!selected?'#77c9ed':'#c1a5ed'} strokeWidth={index===0&&!selected?13:6}
    strokeLinecap="round" strokeLinejoin="round"/>))}
  {maskPaths.flatMap(({id,route,color})=>route.legs.filter(leg=>leg.floor===floor.id).map((leg,index)=>
   <polyline key={id+'-'+index} data-mask-route={id} points={path(leg.points)} fill="none"
    stroke={color} strokeWidth="10" strokeLinecap="round" strokeLinejoin="round"><title>{id} route</title></polyline>))}
  {selected?.legs.filter(leg=>leg.floor===floor.id).map((leg,i)=><polyline key={i} points={path(leg.points)} data-test="route-line"
   fill="none" stroke={routeColor} strokeWidth="20" strokeLinecap="round" strokeLinejoin="round"/>)}
  {stairs.map(stair=>{
   const [x,y]=stair.landings[floor.id];
   return <g key={stair.id}><rect x={x-28} y={y-25} width="56" height="50" rx="7" fill="#473b27" stroke={stair.referenceOnly?"#b0bec5":"#ffdc98"} strokeWidth="6"/>
    <path d={`M${x-15} ${y+12} h9 v-9 h9 v-9 h9 v-9 h9`} fill="none" stroke="#ffdc98" strokeWidth="5"/><title>{stair.label} · {stair.referenceOnly?"Published symbol, connection unmapped":"Exercise staircase"}</title></g>;
  })}
  {!floor.image&&!rooms.length&&<text x={(l+r)/2} y={(t+b)/2} textAnchor="middle" className="vr-plan-text">Layout unavailable for {floor.id}</text>}
  {visibleGates.map(g=><g key={g.id} data-gate={g.id}>
   <circle cx={g.point[0]} cy={g.point[1]} r="35" fill={closed.includes(g.id)?'#d04d35':selected?.gate===g.id?'#13976e':g.routeEvidence?'#1d5361':'#43595e'}
    stroke="#eaf3f3" strokeWidth="5"/>
   <text x={g.point[0]} y={g.point[1]+14} textAnchor="middle" className="vr-gate-text" fontSize={model.id?26:undefined}>{model.id?'E':g.id}</text><title>{g.label}</title>
  </g>)}
  {floor.id==='1F'&&selected?.outside&&<g data-test="exterior-marker">
   <circle cx={selected.outside.point[0]} cy={selected.outside.point[1]} r="23" fill="#6effc7" stroke="#102831" strokeWidth="6"/>
   <title>{selected.outside.name}</title>
  </g>}
  {door?.floor===floor.id&&<g data-test="doorway-marker">
   <circle cx={door.point[0]} cy={door.point[1]} r="26" fill="#113330" stroke="#8af5cb" strokeWidth="7"/>
   <circle cx={door.point[0]} cy={door.point[1]} r="8" fill="#8af5cb"/>
   <title>{door.simulated?'Simulated doorway into hallway':'Modeled doorway into hallway'}</title>
  </g>}
  {activeFloor===floor.id&&fix&&<g data-test="fix-shape">
   <circle cx={fix.x} cy={fix.y} r={Math.max(fix.radius,20)} fill={roomSOS?"#b94b3466":"#4caafa33"} stroke={roomSOS?"#ffac8d":"#83c5ff"} strokeWidth="6" strokeDasharray={historical?"10 7":undefined}/>
   {!historical&&<circle cx={fix.x} cy={fix.y} r="15" fill={roomSOS?"#ffac8d":"#b3dbff"}/>}
   {roomSOS&&<text data-test="room-sos" x={fix.x} y={fix.y-31} textAnchor="middle" className="vr-plan-text" style={{fill:"#ffe2d5"}}>SOS</text>}
   {historical&&<title>Last known position</title>}
  </g>}
  {fleet.filter(mask=>mask.floor===floor.id).map(mask=>{
   const [x,y]=mask.point,color=mask.sos?'#ff9f8c':mask.color??(mask.selected?'#b3f4dc':'#a4d7ff');
   return <g key={mask.id} data-mask-pin={mask.id}>
    <circle cx={x} cy={y} r={mask.selected?25:18} fill={color} stroke="#102831" strokeWidth="6"/>
    <text x={x+28} y={y-13} className="vr-plan-text vr-mask-label" style={{fill:color}}>{mask.id}{mask.sos?' · SOS':''}</text>
   </g>;
  })}
  {!placeMode&&markers.flatMap(({edge,label,selected,blocked})=>{
   const point=reviewMarker(model,edge,floor.id);
   if(!point)return [];
   const [x,y]=point;
   const tint=blocked?'#ff9277':selected?'#ecd0ff':'#beacf8';
   return <g className="vr-review-marker" data-review-id={edge.id} key={edge.id}
    aria-label={label} role="button" tabIndex={0} onClick={e=>{e.stopPropagation();pick(edge.id);}}
    onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(edge.id);}}}>
    {blocked&&!edge.flight&&<polyline points={path(edge.points)} stroke={tint} strokeWidth="14" fill="none" pointerEvents="none"/>}
    <circle cx={x} cy={y} r={selected||blocked?28:22} fill="#211a35" stroke={tint} strokeWidth="6"/>
    <path d={`M${x} ${y-10} L${x+10} ${y} L${x} ${y+10} L${x-10} ${y} Z`} fill={tint} pointerEvents="none"/>
    <title>{label}</title>
   </g>;
  })}
 </svg>;
}
