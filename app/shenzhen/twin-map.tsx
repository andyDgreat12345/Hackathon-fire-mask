"use client";

import { useEffect, useRef, useState } from "react";
import { Crosshair, Layers3, Move, RotateCcw } from "lucide-react";
import { bounds, buildings } from "../../lib/shenzhen/replay-data.mjs";
import type { Frame } from "./shenzhen-demo";

type Controller = ReturnType<typeof import("./digital-twin.mjs").startDigitalTwin>;

export type MapLayer = {tower:string;floors:string[];kind:"alarm"|"fault"|"current"|"last"};
type TowerBadge = {tower:string;label:string;onSelect:()=>void};
type Highlight = {tower:string;floors:string[];stale:boolean;description:string};
export type MaskMarker={id:string;tower:string;floor:string;status:'current'|'last'|'sos'|'conflict'|'exit';selected:boolean};
export function TwinMap({ result, likely, highlight, layers, badges, onFloorSelect,markers,onMaskSelect }: {
  result:Frame|null; likely:string|null; highlight?:Highlight; layers?:MapLayer[];
  onFloorSelect?:(tower:string,floor:string)=>void; badges?:TowerBadge[];
  markers?:MaskMarker[];onMaskSelect?:(id:string)=>void;
}) {
  const host=useRef<HTMLDivElement>(null);
  const controller=useRef<Controller|null>(null);
  const floorListener=useRef(onFloorSelect);
  floorListener.current=onFloorSelect;
  const maskListener=useRef(onMaskSelect);maskListener.current=onMaskSelect;
  const [status,setStatus]=useState<"loading"|"ready"|"fallback">("loading");
  const [view,setView]=useState("3d");
  const [tower,setTower]=useState<string|null>(null);
  const [floor,setFloor]=useState<string|null>(null);
  const lost=highlight?.stale??(result?.location.signal==="lost");
  const fix=result?.frame.fix??result?.lastFix?.fix??null;
  const candidates=highlight ? [highlight.tower] : lost ? (result?.lastFix?.candidates??[]) : (result?.location.candidates??[]);
  const floors=highlight ? highlight.floors : lost ? (result?.lastFix?.estimate.floors??[]) : (result?.location.estimate.floors??[]);
  const profile=buildings.find(b=>b.id===tower)??(layers?buildings.find(b=>b.id===highlight?.tower):undefined);

  useEffect(()=>{
    if(view!=="3d"||!host.current)return;
    const node=host.current;
    let active=true;
    setStatus("loading");
    void import("./digital-twin.mjs").then(({startDigitalTwin})=>{
      if(!active)return;
      controller.current=startDigitalTwin(node,setTower,(selectedTower:string,selectedFloor:string)=>{
        setFloor(selectedFloor);
        floorListener.current?.(selectedTower,selectedFloor);
      },()=>setStatus("fallback"),(id:string)=>maskListener.current?.(id));
      setStatus("ready");
    }).catch(()=>{if(active)setStatus("fallback");});
    return ()=>{active=false;controller.current?.dispose();controller.current=null;};
  },[view]);

  useEffect(()=>{
    if(status==="ready")controller.current?.update({candidates,floors,likely:lost?null:likely,last:lost,fix,track:result?.track??[],layers:layers??[],markers:markers??[]});
  },[result,likely,status,highlight,layers,markers]);
  const focusTower=highlight?.tower;
  useEffect(()=>{
    if(!focusTower)return;
    setTower(focusTower);setFloor(null);
    controller.current?.inspect(focusTower,null);
    controller.current?.focus(focusTower);
  },[status,focusTower]); // The replay frame defines all displayed evidence.

  function focus(id:string|null){
    setTower(id);setFloor(null);controller.current?.inspect(id,null);controller.current?.focus(id);
  }
  function inspect(id:string, level:string) {
    setFloor(level);
    controller.current?.inspect(id,level);
    onFloorSelect?.(id,level);
  }
  const elevation=!!layers && (view==="2d"||status==="fallback");
  const west=bounds[0], south=bounds[1], east=bounds[2], north=bounds[3];

  return <section className="sz-map-card" aria-label="Futian map">
    <div className="sz-card-head"><div><h2>Futian operations map</h2><p>Real footprints · simulated towers and floor evidence</p></div>
      <div className="sz-map-tools"><button aria-pressed={view==="3d"} onClick={()=>setView("3d")}><Layers3 size={16}/> 3D</button>
        <button aria-pressed={view==="2d"} onClick={()=>setView("2d")}>{layers?"Elevation":"2D"}</button>
        <button aria-label="Reset map camera" onClick={()=>focus(null)}><RotateCcw size={15}/></button></div></div>
    <div className={"sz-map sz-twin-map"+(elevation?" rescue-is-elevation":"")}>
      {view==="3d" && <div className="sz-webgl" ref={host} style={status==="fallback"?{visibility:"hidden"}:undefined}/>}
      {(view==="2d"||status==="fallback") && layers && profile ? (
        <div className="rescue-elevation" aria-label="Interactive building elevation">
          <strong>{profile.name} · Elevation</strong>
          {[...profile.floors].reverse().map(level=><button key={level.label} type="button"
            aria-label={"Show elevation floor "+level.label} onClick={()=>inspect(profile.id,level.label)}>
            <span>{level.label}</span><span className="rescue-elevation-bands">
              {layers.filter(layer=>layer.tower===profile.id&&layer.floors.includes(level.label)).map((layer,i)=>
                <span key={layer.kind+i} data-kind={layer.kind} aria-label={layer.kind}/>)}
            </span><span>{markers?.filter(m=>m.tower===profile.id&&m.floor===level.label).length||''} {markers?'masks · ':''}{level.height} m</span>
          </button>)}
        </div>
      ) : view==="2d"||status==="fallback" ? <>
        <img src="/shenzhen/futian-map.webp" alt="Futian building footprint map" />
        {fix&&<span className={"sz-fix"+(lost?" is-old":"")} style={{
          left:((fix.lon-west)/(east-west)*100)+"%",top:((north-fix.lat)/(north-south)*100)+"%",
          width:(fix.horizontal*2/3085*100)+"%",height:(fix.horizontal*2/3340*100)+"%"}}><span/></span>}
        {buildings.map(b=><button key={b.id} className="sz-flat-tower" onClick={()=>focus(b.id)} style={{
          left:((b.lon-west)/(east-west)*100)+"%",top:((north-b.lat)/(north-south)*100)+"%"}}>{b.id.endsWith("a")?"A":"B"}</button>)}
      </> : status==="loading" ? <div className="sz-map-loading">Loading 3D map…</div> : null}
      <div className="sz-map-hud">
        <span><Crosshair size={14}/>{highlight?.description??(lost?"Last known fix":result?.frame.fix?"Current simulated fix":"Awaiting fix")}</span>
        {view==="3d"&&status==="ready"&&<span><Move size={14}/>Drag to orbit · scroll to zoom · right-drag or WASD to pan</span>}
        {view==="3d"&&status==="fallback"&&<span>{layers?"3D unavailable · elevation shown":"3D unavailable · 2D map shown"}</span>}
      </div>
      {!elevation&&badges?.length ? <div className="rescue-map-badges">{badges.map(badge=>
        <button key={badge.tower} type="button" onClick={()=>{focus(badge.tower);badge.onSelect();}}>{badge.label}</button>)}</div>:null}
      <div className="sz-tower-controls">{buildings.map(b=><button key={b.id} aria-pressed={tower===b.id} onClick={()=>focus(b.id)}>
        {b.name}{candidates.includes(b.id)?" · "+(lost?"last seen":"candidate"):""}</button>)}</div>
    </div>
    {elevation&&badges?.length ? <div className="rescue-elevation-dispatch">{badges.map(badge=>
      <button key={badge.tower} type="button" onClick={()=>{focus(badge.tower);badge.onSelect();}}>{badge.label}</button>)}</div>:null}
    {profile&&<div className="sz-floor-strip"><strong>{profile.name} · {floor?"Inspecting floor "+floor:"Select a floor"}</strong>
      <div>{[...profile.floors].reverse().map(f=><button key={f.label}
        aria-label={"Inspect floor "+f.label} aria-pressed={floor===f.label}
        data-bound={candidates.includes(profile.id)&&floors.includes(f.label)}
        onClick={()=>inspect(profile.id,f.label)}>
        {f.label}{layers&&<span className="rescue-floor-markers">
          {[...new Set(layers.filter(layer=>layer.tower===profile.id&&layer.floors.includes(f.label)).map(layer=>layer.kind))].map(kind=>
            <i key={kind} data-kind={kind} aria-label={kind}/>)}
        </span>}</button>)}</div>
      <small>{floor?"Simulated height "+profile.floors.find(f=>f.label===floor)?.height+" m above entry":"Highlighted floors are candidates in the selected location evidence."}</small></div>}
    {!!markers?.length&&<p className="sz-note">{markers.length} schematic mask markers at current or last-known floor bands. Marker spacing does not represent rooms or exact indoor coordinates.</p>}
    <div className="sz-map-footer"><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a><span>Footprints via <a href="https://huggingface.co/datasets/zhu-xlab/GBA.ODbLPolygon">GlobalBuildingAtlas</a> · <a href="/shenzhen/DATA-LICENSE.txt">ODbL</a></span></div>
  </section>;
}
