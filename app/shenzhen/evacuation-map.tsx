"use client";

import { useEffect, useState } from "react";
import { BellRing, Building2, Check, ChevronRight, Clock3, Layers3, Pause, Play, Radio, Siren, Users } from "lucide-react";
import { checkpointTimes, evacuationAt, profile } from "../../lib/shenzhen/evacuation.mjs";
import { TwinMap, type MapLayer } from "./twin-map";
import { BlindedDrill, SignedSOSDesk } from "./evacuation-desk";
import "./evacuation-map.css";

type Snapshot = ReturnType<typeof evacuationAt>;
type Household = Snapshot["roster"][number];
type Source = Snapshot["sources"][number];
type Selection = {type:"household"|"source"; id:string} | {type:"floor"; tower:string; floor:string};
type Filter = "all"|"help"|"out"|"unknown";
const statusFilters = [
  {id:"help",label:"Need attention",short:"SOS / confirmed help"},
  {id:"unknown",label:"Unaccounted for",short:"Status unresolved"},
  {id:"out",label:"Confirmed out",short:"Exit or roll call"},
] as const;
const fmt = (time:number) => `${String(Math.floor(time/60)).padStart(2,"0")}:${String(time%60).padStart(2,"0")}`;
const sourceId = (source:Pick<Source,"id"|"time">) => source.id + "-" + source.time;
const towerName = (tower:string) => tower==="tower-b"?"Demo Tower B":"Demo Tower A";
const tone = (row:Household):Filter => row.exit?"out":row.sos!==null||row.contact?"help":"unknown";
const floorText = (floors:string[]) => floors.length ? `Floor${floors.length>1?"s":""} ${floors.join(" / ")}` : "Floor unknown";
const rangeText = (height:number, uncertainty:number) =>
  `${(height-uncertainty).toFixed(1)}–${(height+uncertainty).toFixed(1)} m`;

function shelf(row:Pick<Source,"point"|"zone">) {
  if (!row.point) return [];
  const match = /^Floor ([^ ·]+) /u.exec(row.zone);
  return match ? [match[1]] : [];
}

function makeLayers(households:Household[], sources:Source[]):MapLayer[] {
  const occupants = households.flatMap(row => {
    const evidence = row.current ?? row.position;
    if (row.exit || !evidence?.floors.length) return [];
    return [{tower:profile.buildingId, floors:evidence.floors, kind:row.current?"current":"last"} satisfies MapLayer];
  });
  const external = sources.flatMap(row => {
    const floors=shelf(row);
    if (!floors.length) return [];
    return [{tower:row.tower, floors, kind:row.type==="Alarm"?"alarm":"fault"} satisfies MapLayer];
  });
  return [...occupants,...external];
}

export function EvacuationMap() {
  const [time,setTime] = useState(45);
  const [playing,setPlaying] = useState(false);
  const [filter,setFilter] = useState<Filter>("all");
  const [selected,setSelected] = useState<Selection>({type:"household",id:"7A"});
  const [overlays,setOverlays] = useState({masks:true,panel:true});
  const [showCloud,setShowCloud] = useState(false);
  const snapshot = evacuationAt(time);
  const confirmedOut = snapshot.roster.filter(row=>row.exit);
  const leadSOS = snapshot.focused[0];
  const leadPosition = leadSOS?.current ?? leadSOS?.position;
  const alarmSource = snapshot.panel;
  const shown = snapshot.roster.filter(row=>filter==="all" || tone(row)===filter);
  const household = selected.type==="household" ? snapshot.roster.find(row=>row.id===selected.id) : undefined;
  const source = selected.type==="source" ? snapshot.sources.find(row=>sourceId(row)===selected.id) : undefined;
  const position = household?.current ?? household?.position;
  const selectedTower = source?.tower ?? (selected.type==="floor"?selected.tower:profile.buildingId);
  const selectedFloors = selected.type==="floor" ? [selected.floor] : source ? shelf(source) : household?.exit ? [] : position?.floors??[];
  const stale = !!household && !!position && !household.current && !household.exit;
  const layers=makeLayers(overlays.masks?shown:[],overlays.panel?snapshot.sources:[]);
  const focusRows=selected.type==="floor" && selected.tower===profile.buildingId
    ? snapshot.roster.filter(row=>!row.exit && (row.current??row.position)?.floors.includes(selected.floor)) : [];
  const focusSources=selected.type==="floor"
    ? snapshot.sources.filter(row=>row.tower===selected.tower && shelf(row).includes(selected.floor)) : [];
  const dispatchBadges = [profile.buildingId,"tower-a"].flatMap(tower=>{
    const event = snapshot.sources.filter(row=>row.tower===tower && !row.point).at(-1);
    return event ? [{tower,label:`${towerName(tower).replace("Demo ","")} · ${event.id}`,onSelect:()=>setSelected({type:"source",id:sourceId(event)})}] : [];
  });
  const last = checkpointTimes.at(-1)!;

  useEffect(()=>{
    if (!playing) return;
    const timer = setInterval(()=>setTime(value=>Math.min(value+1,last)),240);
    return ()=>clearInterval(timer);
  },[playing,last]);
  useEffect(()=>{if(time===last)setPlaying(false);},[time,last]);
  function jump(target:number) { setPlaying(false);setTime(target); }

  return <div className="rescue-workspace">
    <section className="rescue-overview" aria-label="Exercise overview">
      <div className="rescue-overview-title"><div className="rescue-building-icon"><Building2 size={19}/></div><div>
        <h2>Evacuation map</h2><p>Demo Tower B · Futian district · Six simulated households</p>
      </div></div>
      <div className="rescue-counts">
        {statusFilters.map(item=><button key={item.id} data-tone={item.id} aria-pressed={filter===item.id}
          onClick={()=>setFilter(filter===item.id?"all":item.id)}>
          <span><span className="rescue-dot"/>{item.label}</span>
          <strong>{snapshot.roster.filter(row=>tone(row)===item.id).length}</strong><small>{item.short}</small>
        </button>)}
      </div>
    </section>

    <section className="rescue-time" aria-label="Exercise timeline">
      <button className="rescue-play" type="button" aria-label={playing?"Pause exercise":"Play exercise"} onClick={()=>{
        if(time===last)setTime(0);
        setPlaying(!playing);
      }}>{playing?<Pause size={16}/>:<Play size={16}/>}</button>
      <div className="rescue-range"><label htmlFor="rescue-clock">Exercise time <strong>{fmt(time)}</strong></label>
        <input id="rescue-clock" type="range" min={0} max={last} value={time} onChange={event=>jump(Number(event.target.value))}/>
        <span>{fmt(last)}</span></div>
      <div className="rescue-checkpoints" aria-label="Jump to event">
        {([[0,"Alarm"],[45,"SOS"],[70,"First roll call"],[100,"Exit check"],[130,"Responder contact"]] as const).map(([at,label])=>
          <button key={at} type="button" aria-pressed={time===at} onClick={()=>jump(at)}>{label}</button>)}
      </div>
    </section>

    <section className="rescue-brief" aria-label="Incident at a glance">
      <button data-kind="alarm" type="button" disabled={!alarmSource} onClick={()=>{
        if (alarmSource) setSelected({type:"source",id:sourceId(alarmSource)});
      }}>
        <span><BellRing size={14}/> Panel alarm</span>
        <strong>{alarmSource?floorText(shelf(alarmSource)):"No alarm"}</strong>
        <small>{alarmSource?towerName(alarmSource.tower)+" · "+alarmSource.id:"Building alarm feed"}</small>
      </button>
      <button data-kind={leadSOS?.current?"current":"last"} type="button" disabled={!leadSOS} onClick={()=>{
        if (leadSOS) {setFilter("all");setSelected({type:"household",id:leadSOS.id});}
      }}>
        <span><Radio size={14}/> {leadSOS?leadSOS.id+" · ":""}{leadSOS?.current?"Current mask estimate":leadPosition?"Last known mask floor":"Mask SOS"}</span>
        <strong>{leadPosition?floorText(leadPosition.floors):leadSOS?"Floor unknown":"No SOS"}</strong>
        <small>{leadPosition?leadSOS?.current?"Estimated from mask":`Current floor unknown · ${time-leadPosition.at} s old`:"Waiting for a mask report"}</small>
      </button>
      <button data-tone="out" type="button" aria-pressed={filter==="out"} onClick={()=>setFilter(filter==="out"?"all":"out")}>
        <span><Check size={14}/> Confirmed out</span>
        <strong>{confirmedOut.length?confirmedOut.map(row=>row.id).join(", "):"None yet"}</strong>
        <small>{confirmedOut.length?"Verified at exit or assembly":"No exit confirmation by "+fmt(time)}</small>
      </button>
    </section>

    <div className="rescue-columns">
      <section className="rescue-map-area" aria-label="Map and layers">
        <div className="rescue-layers" aria-label="Map layers">
          <span><Layers3 size={15}/> Layers</span>
          <label><input type="checkbox" checked={overlays.masks} onChange={e=>setOverlays({...overlays,masks:e.target.checked})}/> Mask positions</label>
          <label><input type="checkbox" checked={overlays.panel} onChange={e=>setOverlays({...overlays,panel:e.target.checked})}/> Panel events</label>
        </div>
        <TwinMap result={null} likely={null} layers={layers} badges={dispatchBadges} highlight={{
          tower:selectedTower,
          floors:household&&!overlays.masks||source&&!overlays.panel?[]:selectedFloors, stale,
          description:household ? `Household ${household.id} · ${household.exit?"Confirmed out":household.current?"Current mask estimate":position?"Last known mask position":"Location unknown"}`
            : source ? source.type+" · "+towerName(source.tower) : `${towerName(selectedTower)} · Floor ${selectedFloors[0]}`
        }} onFloorSelect={(tower,floor)=>setSelected({type:"floor",tower,floor})}/>
        <ul className="rescue-legend" aria-label="Map legend">
          <li data-kind="alarm"><span/>Panel alarm</li><li data-kind="fault"><span/>Panel fault</li>
          <li data-kind="current"><span/>Current mask range</li><li data-kind="last"><span/>Last known mask range</li>
        </ul>
      </section>

      <aside className="rescue-rail" aria-label="Selected evidence and households">
        <section className="rescue-selection" aria-label="Selected evidence">
          <span className="rescue-eyebrow"><Radio size={14}/> Selected evidence</span>
          {household?<><h3>Household {household.id}</h3><p className="rescue-status" data-tone={tone(household)}><span className="rescue-dot"/>{household.status}</p>
            <dl>
              <dt>Current location</dt><dd>{household.exit?"Confirmed out at roll call or exit":household.current ? floorText(household.current.floors)+" · "+household.current.zone : "Unknown"}</dd>
              {position&&<><dt>{household.exit?"Mask observation":household.current?"Height above entrance":"Last known mask location"}</dt>
                <dd>{(household.exit||stale)?floorText(position.floors)+" · ":""}{rangeText(position.height,position.uncertainty)}{(household.exit||stale)?" · "+(time-position.at)+" s old":""}</dd></>}
              <dt>Mask activity</dt><dd>{household.activity}</dd>
              <dt>Source</dt><dd>{household.exit?.source??household.contact?.source??(household.sos===null?household.mask:`Manual SOS at +${household.sos} s · ${household.mask}`)}</dd>
            </dl></>
          : source?<><h3>{source.type}</h3><p>{source.zone}</p><dl><dt>Tower</dt><dd>{towerName(source.tower)}</dd>
            <dt>Source</dt><dd>{source.source} · {source.id}</dd><dt>Exercise time</dt><dd>{fmt(source.time)}</dd>
            {source.point&&<><dt>Panel address</dt><dd>{source.point}</dd></>}</dl></>
          : selected.type==="floor"?<><h3>{towerName(selected.tower)} · Floor {selected.floor}</h3>
            {focusSources.map(row=><button key={sourceId(row)} className="rescue-chip" onClick={()=>setSelected({type:"source",id:sourceId(row)})}>{row.type} · {row.id}</button>)}
            {focusRows.map(row=><button key={row.id} className="rescue-chip" onClick={()=>setSelected({type:"household",id:row.id})}>Household {row.id} · {row.current?"Current estimate":"Last known"}</button>)}
            {!focusSources.length&&!focusRows.length&&<p>No matching records at this time.</p>}</>
          : <><h3>Event not reached</h3><p>Advance the exercise to see the selected record.</p></>}
        </section>
        <section className="rescue-roster" aria-label="Household roster">
          <h3><Users size={16}/> Households <span>{shown.length}/{snapshot.roster.length}</span></h3>
          {shown.map(row=><button type="button" key={row.id} aria-pressed={selected.type==="household"&&selected.id===row.id}
            onClick={()=>setSelected({type:"household",id:row.id})} data-tone={tone(row)}>
            <span className="rescue-dot"/><span><strong>{row.id}</strong><small>{row.status}</small></span>
            <span className="rescue-row-floor">{row.exit?<Check size={15} aria-label="Confirmed out"/>:row.current?floorText(row.current.floors):row.position?"Last known":"Unknown"}</span><ChevronRight size={14}/>
          </button>)}
          {!shown.length&&<p>No households in this group at {fmt(time)}.</p>}
        </section>
      </aside>
    </div>
    <section className="rescue-events" aria-label="Incident records">
      <h3><Siren size={16}/> Incident records <small>{snapshot.dispatch?.id?`Proposed link · ${snapshot.dispatch.id}`:"Waiting for a matching dispatch record"}</small></h3>
      <div>{snapshot.sources.map(row=><button key={sourceId(row)} aria-pressed={selected.type==="source"&&selected.id===sourceId(row)}
        onClick={()=>setSelected({type:"source",id:sourceId(row)})}>
        {row.point?<BellRing size={16}/>:<Radio size={16}/>}<span><strong>{row.type} · {towerName(row.tower)}</strong><small>{row.id} · {row.zone}</small></span>
        <time><Clock3 size={12}/>{fmt(row.time)}</time></button>)}</div>
    </section>
    <details className="rescue-extra" onToggle={event=>setShowCloud(event.currentTarget.open)}>
      <summary>Signed cloud SOS · test and acknowledgement</summary>
      {showCloud&&<SignedSOSDesk/>}
    </details>
    <details className="rescue-extra"><summary>Timed triage exercise and floor-range benchmark</summary><BlindedDrill/></details>
  </div>;
}
