"use client";
import {useEffect,useMemo,useRef,useState} from 'react';
import {publishedModels,publishedModelById} from '../../lib/operations/published-plans.mjs';
import {ContextControls,ContextSvg,defaultLayers,type ContextData} from './context-overlay';
import {loadMapContext} from '../../lib/operations/map-context.mjs';
import {districtFrame,projectMetres} from '../../lib/operations/district-frame.mjs';
import {cutawayLevels,museumId} from '../../lib/operations/cutaway-levels.mjs';
import {venueId} from '../../lib/operations/venue-plan.mjs';
import {venueCoordinate} from '../../backends/supabase-v2/functions/firemask-venue-live/packets.mjs';
import type {Feed} from '../venue-operations/use-venue-feed';
import {PlanSheet} from './plan-sheet';
import {planExamples,floorView} from '../../lib/operations/map-floors.mjs';

type View='exterior'|'cutaway'|'plan';
type Level={floor:string;image?:string;source?:string;elevationM?:number;schematic?:boolean;rect?:number[];width?:number;height?:number};
export type MapAlarm={id:string;buildingId:string;title:string;floor:string;simulated:boolean};
type Props={compact?:boolean;telemetry?:Feed|null;venueEvacuating?:boolean;onOpenVenue?:()=>void;records:any[];selected:string;onSelect:(id:string)=>void;prediction?:any;alarm?:MapAlarm|null;focusRequest?:number;contextData?:ContextData};
export function AreaMap({records,selected,onSelect,prediction=null,alarm=null,focusRequest=0,contextData,compact=false,telemetry,venueEvacuating=Boolean(telemetry?.evacuation),onOpenVenue}:Props){
 const host=useRef<HTMLDivElement>(null),controller=useRef<any>(null),panel=useRef<HTMLElement>(null);
 const [status,setStatus]=useState('loading'),[flat,setFlat]=useState(false),[retry,setRetry]=useState(0);
 const overview=useRef(false);
 const [context,setContext]=useState<ContextData|null>(contextData??null),[layerError,setLayerError]=useState(false),[layerAttempt,setLayerAttempt]=useState(0);
 const [activeLayers,setActiveLayers]=useState(defaultLayers);
 useEffect(()=>{
  if(contextData)return;
  let alive=true;
  void loadMapContext().then((data:ContextData)=>{if(alive){setContext(data);setLayerError(false);}}).catch(()=>{if(alive)setLayerError(true);});
  return()=>{alive=false;};
 },[contextData,layerAttempt]);
 useEffect(()=>{
  if(status!=='ready'||flat||!context)return;
  controller.current?.setContext(context);
  controller.current?.setContextVisibility(activeLayers);
  if(overview.current)controller.current?.home();
 },[status,flat,context,activeLayers]);
 const [inspection,setInspection]=useState<{id:string;index:number;view:View;spread:boolean}>({id:'',index:-1,view:'cutaway',spread:false});
 const [badTextures,setBadTextures]=useState<string[]>([]);
 const isVenue=selected===venueId;
 const building=useMemo(()=>records.find(b=>b.id===selected),[records,selected]);
 const levels:Level[]=useMemo(()=>isVenue?[]:cutawayLevels(building),[building,isVenue]);
 const model=publishedModelById.get(selected);
 const availableModels=useMemo(()=>{const ids=new Set(records.map(b=>b.id));return publishedModels.filter(m=>ids.has(m.id));},[records]);
 const extent=useMemo(()=>districtFrame(records,context?.bounds),[records,context]);
 const same=selected===inspection.id,view=isVenue?'exterior':same?inspection.view:'cutaway';
 const index=same&&inspection.index>=0?Math.min(inspection.index,levels.length-1):levels.length-1;
 const layer=levels[index],spread=same&&inspection.spread;
 const documented=planExamples.find(p=>p.id===selected);
 const source=!!layer?.image;
 const fire=telemetry?.fire??null;
 const venueAlert=Boolean(fire||venueEvacuating);
 const suspected=!venueAlert&&telemetry?.assessment?.state==='possible';
 const venueAlertLabel=fire?'Fire located · Convention Center · '+fire.floor:
  venueAlert?'Evacuation alert · Convention Center':'Possible fire · Convention Center';
 const venueAlertColor=venueAlert?'red':suspected?'amber':null;
 const maskPins=useMemo(()=>telemetry?.readings.flatMap(({id,fix,longitude,latitude,sos,fresh})=>{
  if(!fresh||!fix)return [];
  const point=longitude!==undefined&&latitude!==undefined?{longitude,latitude}:venueCoordinate(fix.x,fix.y);
  return [{id,sos,...point}];
 })??[],[telemetry]);
 const isFlat=flat||status==='fallback';
 function change(v:View,n=index,gap=spread){overview.current=false;setInspection({id:selected,index:n,view:v,spread:gap});}
 function pick(id:string){
  overview.current=false;setInspection({id,index:-1,view:'cutaway',spread:false});onSelect(id);
  if(id===selected)controller.current?.focus(false);
 }
 function pickFromMap(id:string){
  pick(id);
  if(id===venueId)onOpenVenue?.();
 }
 const pickRef=useRef(pickFromMap);pickRef.current=pickFromMap;
 const openLevel=useRef((n:number)=>change('plan',n));openLevel.current=(n:number)=>change('plan',n);
 useEffect(()=>{
  if(!host.current||!records.length||flat)return;let active=true;setStatus('loading');
  void import('./area-map.mjs').then(({startAreaMap})=>{
   if(!active)return;
   try{controller.current=startAreaMap(host.current!,records,(id:string)=>pickRef.current(id),()=>setStatus('fallback'),
    (url:string,state:string)=>{if(active&&state==='failed')setBadTextures(old=>old.includes(url)?old:[...old,url]);},(n:number)=>openLevel.current(n));setStatus('ready');}
   catch{setStatus('fallback');}
  }).catch(()=>{if(active)setStatus('fallback');});
  return()=>{active=false;controller.current?.dispose();controller.current=null;};
 },[records,flat,retry]);
 useEffect(()=>{if(status==='ready'&&!flat){controller.current?.inspect(selected,levels,index,view,spread&&!isFlat&&view==='cutaway',!overview.current);if(overview.current)controller.current?.home();}},[selected,levels,index,view,spread,status,flat,isFlat]);
 useEffect(()=>{controller.current?.setVenueTelemetry(venueAlertColor,maskPins);},[venueAlertColor,maskPins,status,flat]);
 useEffect(()=>{controller.current?.updatePrediction(prediction?.building_id===selected?prediction:null);},[prediction,selected,status]);
 useEffect(()=>{overview.current=false;},[selected]);
 useEffect(()=>{if(!focusRequest)return;overview.current=false;setInspection({id:selected,index:-1,view:'cutaway',spread:false});controller.current?.focus(false);},[focusRequest]);
 useEffect(()=>{
  if(!alarm||alarm.buildingId!==selected)return;overview.current=false;
  const match=levels.findIndex(l=>l.floor.trim().toLowerCase()===alarm.floor.trim().toLowerCase());
  setInspection({id:selected,index:match,view:'cutaway',spread:false});
  panel.current?.scrollIntoView({block:'start'});panel.current?.focus({preventScroll:true});
 },[alarm,selected,levels]);
 const stateText=isVenue?'Convention Center exterior':layer?.schematic?'Published drawing · schematic placement inside mapped exterior':source?selected===museumId?'Architect’s design elevations · approximate footprint alignment':'Venue drawings · published floor datums':floorView(building).description;
 const planStatus=view==='exterior'?'Exterior':!source?'Interior plan unavailable':view==='plan'?'Plan view':'Cutaway';
 const caption=layer?.schematic?(levels.length>1?'Four views from one architect’s sheet. The floor numbers, stacking order and elevations are unverified.':'The drawing is fitted for display. Its orientation and scale inside the footprint are unverified.'):source?'Highest available drawing opens first. Click a floor surface or choose a drawing.':levels.length?'Storey outlines follow the available height evidence. Interior layout unavailable.':'Footprint and shell only. Interior layout and storeys are unresolved.';
 return <section id="district-model" tabIndex={-1} ref={panel} className="fp-map-card fp-cutaway" aria-label="Futian building map">
  <div className="fp-map-heading"><div><strong>{building?.name??'Futian district'}</strong><span>{stateText}</span></div>
   <div className="fp-inline">{isVenue&&(onOpenVenue?
    <button type="button" className="fm-smoke-link" onClick={onOpenVenue}>Building details</button>:
    <a className="fm-smoke-link" href="/response?view=venue">Building details</a>)}<button onClick={()=>{if(status==='fallback'&&!flat)setRetry(n=>n+1);else setFlat(!flat);}}>{isFlat?'3D district':'2D district'}</button><button onClick={()=>{change('exterior');overview.current=true;controller.current?.home();}}>District overview</button></div>
  </div>
  {!compact&&availableModels.length>0&&<label className="fm-model-chooser">Building with floor plans
   <select aria-label="Building with floor plans" value={model?.id??''} onChange={e=>{if(e.target.value)pick(e.target.value);}}>
    {!model&&<option value="">Select a building</option>}{availableModels.map(m=><option value={m.id} key={m.id}>{m.name}</option>)}
   </select></label>}
  {!compact&&alarm?.buildingId===selected&&<div role="status" className="fm-map-alarm"><strong>{alarm.simulated?'Simulated alarm':'Incident report'} · {alarm.title}</strong> · Reported level {alarm.floor||'unknown'}. {!isVenue&&!levels.some(l=>l.floor.toLowerCase()===alarm.floor.trim().toLowerCase())?'Displayed layer is for building context only.':''}</div>}
  {!isVenue&&<div className="fm-cut-controls"><div role="group" aria-label="Building view">
   <button aria-pressed={view==='exterior'} onClick={()=>change('exterior')}>Exterior</button>
   <button aria-pressed={view==='cutaway'} onClick={()=>{change('cutaway');controller.current?.focus(false);}}>Cutaway</button>
   <button disabled={!source} aria-pressed={view==='plan'} onClick={()=>change('plan')}>Plan view</button></div>
   {levels.length>0&&<label>{source?'Drawing':'Storey'} <select aria-label={source?'Choose plan layer':'Choose storey'} value={index} onChange={e=>change(source?'plan':'cutaway',Number(e.target.value))}>
    {[...levels].map((l,i)=><option key={l.floor+'-'+i} value={i}>{l.floor}</option>).reverse()}</select></label>}
   {source&&levels.length>1&&view==='cutaway'&&!isFlat&&<label><input type="checkbox" checked={spread} onChange={e=>change('cutaway',index,e.target.checked)}/> Spread layers</label>}
  </div>}
  <div className="fp-map-stage" data-context={context?'ready':layerError?'failed':'loading'} data-mode={view} data-renderer={isFlat?'2d':status} data-building={selected} data-venue-alert={venueAlert} data-venue-suspected={suspected}>
   <div ref={host} className="fp-map-host" hidden={isFlat}/>
   {isFlat&&!(source&&view!=='exterior')&&<svg className="fp-flat-map" viewBox={extent.svgViewBox} aria-label="Interactive 2D building footprints">
    {context&&<ContextSvg data={context} active={activeLayers}/>}
    {records.map(r=><polygon key={r.id} role="button" tabIndex={r.id===selected?0:-1} aria-label={r.name} points={r.geometry.coordinates[0].map((p:number[])=>projectMetres(p).join(',')).join(' ')} fill={(r.id===venueId&&(venueAlert?'#e64f42':suspected?'#ebae55':null))||(r.id===selected?'#91dfdb':publishedModelById.has(r.id)?'#46bdac':'#7191a4')} stroke={r.id===selected?'#184c54':'none'} onClick={()=>pickFromMap(r.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pickFromMap(r.id);}}}/>)}
    {maskPins.map(mask=>{
     const [x,y]=projectMetres([mask.longitude,mask.latitude]);
     return <circle key={mask.id} cx={x} cy={y} r={Math.max(7,Number(extent.svgViewBox.split(' ')[2])*.003)}
      fill={mask.sos?'#ff9f8c':'#a4d7ff'} stroke="#0f2530" strokeWidth={2} pointerEvents="none"><title>{mask.id}</title></circle>;
    })}
   </svg>}
   {venueAlertColor&&(onOpenVenue?<button className="fm-fire-alert" data-tone={venueAlertColor} type="button" onClick={onOpenVenue}>
    {venueAlertLabel}</button>:
    <a className="fm-fire-alert" data-tone={venueAlertColor} href="/response?view=venue">{venueAlertLabel}</a>)}
   {isFlat&&source&&view!=='exterior'&&<img className="fm-district-sheet" src={layer.image} alt={building.name+' · '+layer.floor+' published drawing'} onError={()=>setBadTextures(v=>v.includes(layer.image!)?v:[...v,layer.image!])}/>}
   <div className="fm-map-tag"><i/>{status==='loading'&&!flat?'Loading 3D map':isFlat?(source&&view!=='exterior'?'2D drawing':'2D map'):planStatus}
    {source&&view!=='exterior'&&<strong>{layer.floor}</strong>}</div>
  </div>
  {!compact&&<><ContextControls data={context} active={activeLayers} onChange={setActiveLayers} error={layerError} center={building?.center} onRetry={()=>{setLayerError(false);setLayerAttempt(n=>n+1);}}/>
  <div className="fm-cut-caption"><div><strong>{isVenue?'Open Building details to inspect the venue floors.':view==='exterior'?'Select a building to see inside.':caption}</strong>
   <p>{isFlat?'2D display. Use the drawing selector or switch to the district exterior.':view==='plan'?'Top-down drawing. Drag to orbit or use Cutaway to see the levels together.':'Drag to orbit · pinch or scroll to zoom · click any building to open its shell.'}</p></div>
  </div>
  {model&&<OriginalDrawings key={model.id+':'+index} model={model} initial={model.id===museumId?Math.max(0,index):0}/>}
  {selected===museumId&&source&&view!=='exterior'&&<div className="fm-plan-key" aria-label="Architect’s plan legend"><span><i data-zone="red"/>Planning exhibition</span><span><i data-zone="blue"/>Contemporary art</span><span><i data-zone="gold"/>Shared public space</span></div>}
  {source&&badTextures.includes(layer.image!)&&<p role="alert">This drawing could not load. <a href={layer.source}>Open the publisher’s sheet</a></p>}
  {prediction?.building_id===selected&&<p className="fp-overlay-key">{prediction.state==='estimated'?'Teal band · simulated height interval':prediction.last_example?'Amber band · last simulated interval':'No current height band'}. Horizontal position represents a building assignment.</p>}
  {documented&&<details className="fm-map-provenance"><summary>Drawing sources and model limits</summary>
   <p>{documented.note} {selected===museumId?'Selected gallery edges are traced from the design sheets. Wall heights and the fit to the district map are approximate.':selected===venueId?'The roof follows the published design dimensions. The operator gives a maximum of 60 m and the structural engineer lists 65 m. This reconstruction uses 60 m.':''}</p>
   <p><a href={documented.url}>Published drawings</a>{selected===venueId&&<> · <a href="https://www.gmp.de/en/projects/481/shenzhen-convention-exhibition-center">Architect’s exterior</a> · <a href="https://www.sbp.de/projekt/messe-shenzhen/">Structural engineer</a></>}</p><PlanSheet key={selected} id={selected} source={documented.url}/>
  </details>}</>}
 </section>;
}

type OriginalSheet={label:string;image:string;source:string;credit:string};
function OriginalDrawings({model,initial}:{model:{name:string;sheets:OriginalSheet[]};initial:number}){
 const [selection,setSelection]=useState(initial),[open,setOpen]=useState(false);
 const sheet=model.sheets[selection]??model.sheets[0];
 return <details className="fm-originals" onToggle={e=>setOpen(e.currentTarget.open)}>
  <summary>Original floor drawings · {model.name}</summary>
  {open&&<><label>Published sheet <select aria-label="Published sheet" value={selection} onChange={e=>setSelection(Number(e.target.value))}>
   {model.sheets.map((s,i)=><option key={s.image} value={i}>{s.label}</option>)}</select></label>
   <a className="fm-sheet-enlarge" href={sheet.image} target="_blank" rel="noreferrer"><img src={sheet.image} alt={model.name+' · '+sheet.label}/></a>
   <p>{sheet.credit} · <a href={sheet.image} target="_blank" rel="noreferrer">Full-size drawing</a> · <a href={sheet.source} target="_blank" rel="noreferrer">Source publication</a></p></>}
 </details>;
}
