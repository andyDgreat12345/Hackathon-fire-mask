"use client";
import {useMemo} from 'react';
import {contextControls,contextStyles,contextRoot,osmFeatureUrl} from '../../lib/operations/map-context.mjs';
import {projectMetres} from '../../lib/operations/district-frame.mjs';

export type MapLayers={roads:boolean;paths:boolean;landscape:boolean;facilities:boolean};
type Point=[number,number];
type Kind=keyof typeof contextStyles;
type FacilityKind='transit'|'medical'|'civic'|'services';
export type ContextData={
 bounds:[Point,Point];boundary:Point[][][];
 areas:[Kind,string,Point[][][],string][];
 lines:[Kind,number,Point[][],string,{tunnel?:string}][];
 trees:[number,number,number][];
 places:[FacilityKind,string,Point,string,string][];
};
export const defaultLayers:MapLayers={roads:true,paths:true,landscape:true,facilities:true};

const paths=(lines:Point[][],closed=false)=>lines.map(p=>'M'+p.map((x,i)=>(i?'L':'')+x.join(' ')).join('')+(closed?'Z':'')).join('');
export function ContextSvg({data,active}:{data:ContextData;active:MapLayers}){
 const drawn=useMemo(()=>{
  const groups=new Map<Kind,string[]>();
  function add(kind:Kind,path:string){
   if(!groups.has(kind))groups.set(kind,[]);
   groups.get(kind)!.push(path);
  }
  for(const [kind,,polys] of data.areas) add(kind,paths(polys.flat(),true));
  for(const [kind,,lines,,tags] of data.lines){
   if(tags.tunnel&&tags.tunnel!=='no'&&tags.tunnel!=='building_passage')continue;
   add(kind,paths(lines));
  }
  const order=['green','recreation','water','plaza','arterial','street','path','steps','tree_row'] as Kind[];
  return order.filter(kind=>groups.has(kind)).map(kind=>({kind,d:groups.get(kind)!.join('')}));
 },[data]);
 return <g pointerEvents="none" aria-hidden="true">
  <path d={paths(data.boundary.flat(),true)} fill="#183945" fillRule="evenodd" stroke="#60949a" strokeWidth="16"/>
  {drawn.map(({kind,d})=>{
   const style=contextStyles[kind];
   if(!active[style.group as keyof MapLayers])return null;
   return 'width' in style?<path key={kind} d={d} fill="none" stroke={style.color} strokeWidth={style.width}/>:
    <path key={kind} d={d} fill={style.color} fillRule="nonzero"/>;
  })}
  {active.landscape&&data.trees.map(([id,x,y])=><circle key={id} cx={x} cy={y} r="3" fill="#8bb977"/>)}
  {active.facilities&&data.places.map(([kind,id,[x,y]])=><rect key={id} x={x-5} y={y-5} width="10" height="10" rx="2" fill={contextStyles[kind].color}/>)}
 </g>;
}

export function ContextControls({data,active,onChange,error,center,onRetry}:{data:ContextData|null;active:MapLayers;onChange:(layers:MapLayers)=>void;error:boolean;center?:number[];onRetry:()=>void}){
 const nearby=useMemo(()=>{
  if(!data||!center)return [];
  const [x,z]=projectMetres(center);
  const byDistance=data.places.filter(([, , ,name])=>!!name).map(p=>({p,d:Math.hypot(x-p[2][0],z-p[2][1])}))
   .filter(x=>x.d<=1000).sort((a,b)=>a.d-b.d);
  return [...new Map(byDistance.reverse().map(item=>[item.p[3],item])).values()].sort((a,b)=>a.d-b.d).slice(0,5);
 },[data,center]);
 return <div className="fp-context-controls">
  <div role="group" aria-label="Futian map layers">
   {contextControls.map(([key,label,color])=><button key={key} type="button" aria-pressed={active[key as keyof MapLayers]} disabled={!data}
    onClick={()=>onChange({...active,[key]:!active[key as keyof MapLayers]})}><i style={{background:color}}/>{label}</button>)}
  </div>
  {!data&&(error?<p role="status">Map layers unavailable. <button type="button" onClick={onRetry}>Retry layers</button></p>:<p role="status">Loading public map layers…</p>)}
  {data&&<details><summary>Map sources{nearby.length&&active.facilities?' and nearby facilities':''}</summary>
   {nearby.length>0&&active.facilities&&<ul>{nearby.map(({p:[kind,id,,name],d})=><li key={id}><a href={osmFeatureUrl(id)} target="_blank" rel="noreferrer">{name}</a> · {contextStyles[kind].label} · {Math.round(d/10)*10} m straight-line</li>)}</ul>}
   <p>Street widths, tree sizes and the ground surface are illustrative. The layer shows mapped features without current access or hazard conditions.</p>
   <p><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors · ODbL</a> · <a href={contextRoot+'source.json'}>Source coverage</a> · <a href={contextRoot+'layers.json'} download>Download map data</a></p>
  </details>}
  {data&&<a className="fp-context-attribution" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>}
 </div>;
}
