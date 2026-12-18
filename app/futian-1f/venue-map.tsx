"use client";
import {useId,useState} from 'react';
import context from '../../lib/operations/data/szcec-plan-context.json';
import score from '../../lib/operations/data/hall-crosscheck-score.json';
import {sheet,halls,hallName,matchVenueRoom,planReading} from '../../lib/operations/venue-plan.mjs';
import {checkHall,checkPlanAlignment,demoMask,hallLimits,onHallSheet} from '../../lib/operations/hall-crosscheck.mjs';
import {venueReferences} from '../../lib/operations/venue-reference.mjs';
import {hallDemoCases} from '../../lib/operations/hall-demo.mjs';
import './venue-map.css';

type Reading={venue:string;sheet:string;floor:string|null;x:number|null;y:number|null;radius:number;mask:string;origin:string;channel:string;ageMs:number};
type Snapshot={id:string;primary:Reading|null;witness:Reading|null;offset:number[]};
type Channel='primary'|'witness';
const points=(ring:number[][])=>ring.map(p=>p.join(',')).join(' ');
const nearby=context.nearby.map(points),venueRing=points(context.venue);
const views={halls:'385 780 1410 870',venue:'-400 300 4830 2780'};
const names=(ids:number[])=>ids.map(hallName).join(' / ');
function label(result:{state:string;ids:number[]}){
 if(result.state==='identified')return names(result.ids);
 if(result.state==='possible')return 'Possible · '+names(result.ids);
 return 'Hall uncertain';
}
function Marker({fix,kind,whole,annotate}:{fix:Reading|null;kind:Channel;whole:boolean;annotate:boolean}){
 if(!fix||!onHallSheet(fix))return null;
 const x=fix.x!,y=fix.y!,r=whole?18:11;
 return <g className={'venue-marker '+kind} data-channel={kind} pointerEvents="none">
  <title>{kind==='primary'?'Mask estimate':'Independent receiver'}</title>
  {annotate&&<text className="venue-pin-label" x={x} y={y-(whole?65:54)} fontSize={whole?94:44} textAnchor="middle" paintOrder="stroke" stroke="white" strokeWidth={whole?19:12} strokeLinejoin="round">{kind==='primary'?'Mask':'Receiver'}</text>}
  <circle cx={x} cy={y} r={fix.radius} strokeWidth="3" className="venue-radius"/>
  {kind==='primary'?<circle cx={x} cy={y} r={r} stroke="white" strokeWidth="3"/>:
   <path d={'M'+x+' '+(y-r)+'l'+r+' '+r+' -'+r+' '+r+' -'+r+' -'+r+'Z'} stroke="white" strokeWidth="3"/>}
 </g>;
}
export function FutianHallMap({imageUrl=sheet.image}:{imageUrl?:string}){
 const clip=useId();
 const [view,setView]=useState<keyof typeof views>('halls'),[showImage,setShowImage]=useState(true),[failed,setFailed]=useState(false);
 const [sample,setSample]=useState<Snapshot>(hallDemoCases[0]),[editing,setEditing]=useState<Channel>('primary');
 const [previous,setPrevious]=useState('');
 const {primary,witness,id,offset}=sample,editFix=sample[editing];
 const alignment=checkPlanAlignment(offset),result=checkHall(primary,witness,alignment,demoMask),single=matchVenueRoom(primary);
 const current=label(result),whole=view==='venue';
 function change(next:Snapshot,remember:boolean){
  if(remember&&result.state==='identified')setPrevious(names(result.ids));
  if(!remember)setPrevious('');
  setSample(next);
 }
 function place(event:React.MouseEvent<SVGSVGElement>){
  if(!editFix||!alignment.ok)return;
  const transform=event.currentTarget.getScreenCTM();if(!transform)return;
  const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(transform.inverse()),box=event.currentTarget.viewBox.baseVal;
  if(p.x<box.x||p.y<box.y||p.x>box.x+box.width||p.y>box.y+box.height)return;
  change({...sample,[editing]:{...editFix,x:Math.round(p.x),y:Math.round(p.y),floor:sheet.floor},id:'custom'},true);
 }
 const diagnostics=[
  ['Correct single-hall labels',score.baseline.correctSingle,score.checked.correctSingle],
  ['Wrong single-hall labels',score.baseline.wrongSingle,score.checked.wrongSingle],
  ['Possible halls',score.baseline.possible,score.checked.possible],
  ['Hall uncertain',score.baseline.unknown,score.checked.unknown]
 ];
 return <section className="venue-sim" aria-label="Futian first-floor SOS simulation">
  <header><div><small>Firemask · simulated SOS</small><h2>Shenzhen Convention &amp; Exhibition Center</h2><p>First-floor public exhibition halls · Futian, Shenzhen</p></div></header>
  <div className="venue-toolbar"><label>Simulated reading<select value={id} onChange={e=>{
   const s=hallDemoCases.find(s=>s.id===e.target.value);if(s)change(s,s.id==='no-fix'||s.id==='missing-witness');
  }}>{hallDemoCases.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}{id==='custom'&&<option value="custom">Custom plan readings</option>}</select></label></div>
  <div className="venue-result" data-state={result.state} data-reason={result.code} role="status">
   <small>SOS active · checked location</small><strong>{current}</strong><p>{result.reason}</p>
   <p className="venue-before">Mask alone would report <b>{label(single)}</b>.</p>
   {previous&&result.state==='unknown'&&<p className="venue-last">Previous corroborated demo reading · {previous} · 1F</p>}
  </div>
  <div className="venue-map-controls" aria-label="Map controls">
   <div>{(['halls','venue'] as const).map(v=><button key={v} aria-pressed={view===v} onClick={()=>setView(v)}>{v==='halls'?'Halls 3–5':'Whole building'}</button>)}</div>
   <label><input type="checkbox" checked={showImage} onChange={e=>setShowImage(e.target.checked)}/> Published 1F plan</label>
  </div>
  <div className="venue-map-frame">
   <div className="venue-map-status" data-state={result.state} aria-hidden="true"><b>SOS active</b><span>{current}</span></div>
   <svg className="venue-drawing" role="img" aria-label={'Convention Center map. SOS active. '+current+'. '+result.reason} viewBox={views[view]} onClick={place}>
    <defs><clipPath id={clip}><polygon points={venueRing}/></clipPath></defs>
    <rect x="-3000" y="-2700" width="10000" height="9000" fill="#e8eef0"/>
    <g fill="#d0dce0" stroke="#adbdc4" strokeWidth="3">{nearby.map((shape,i)=><polygon key={i} points={shape}/>)}</g>
    <polygon points={venueRing} fill="#f5f7f4" stroke="#316479" strokeWidth="4"/>
    {showImage&&!failed&&<image data-source="venue-publisher" href={imageUrl} width={sheet.width} height={sheet.height} preserveAspectRatio="none" clipPath={'url(#'+clip+')'} onError={()=>setFailed(true)}/>}
    {halls.map(h=>{
     const hit=result.ids.includes(h.id),left=h.loop[0][0],top=h.loop[0][1],color=result.state==='possible'?'#aa6809':'#167566';
     return <g key={h.id}><polygon data-hall={h.id} data-selected={hit} points={points(h.loop)} fill={hit?color:'#577e89'} fillOpacity={hit ? 0.27 : 0.10} stroke={hit?color:'#577e89'} strokeWidth={hit?7:3}><title>{h.label}</title></polygon>
      {(!showImage||failed||whole)&&<text x={left+14} y={top+52} fontSize={whole?55:34} fill="#173641" paintOrder="stroke" stroke="white" strokeWidth="6">Hall {h.id}</text>}</g>;})}
    {alignment.ok&&<><Marker fix={primary} kind="primary" whole={whole} annotate={result.code==='conflict'}/><Marker fix={witness} kind="witness" whole={whole} annotate={result.code==='conflict'}/></>}
   </svg>
  </div>
  <div className="venue-legend"><span><i className="v-fix"/>Mask estimate</span><span><i className="v-witness"/>Independent receiver</span><span>Rings show uncertainty.</span></div>
  {failed&&showImage&&<p role="status">Drawing unavailable. <a href={sheet.source}>Open the venue drawing</a></p>}
  {id==='shared-bias'&&<p className="venue-failure"><b>Known failure.</b> The exercise places the wearer in Hall 3. Both simulated feeds shift together, so their agreement produces the wrong hall.</p>}
  <details><summary>Adjust the simulated positions</summary>
   <div className="venue-toolbar"><label>Move on map<select value={editing} onChange={e=>setEditing(e.target.value as Channel)}><option value="primary">Mask estimate</option><option value="witness">Independent receiver</option></select></label>
    {editFix&&<label>Uncertainty radius<select aria-label="Uncertainty radius in original sheet pixels" value={editFix.radius} onChange={e=>change({...sample,[editing]:{...editFix,radius:Number(e.target.value)},id:'custom'},true)}>
    {[...new Set([0,24,40,100,200,editFix.radius])].sort((a,b)=>a-b).map(r=><option key={r} value={r}>{r} sheet px</option>)}</select></label>}</div>
    <p>{editFix&&alignment.ok?'Click the plan to move the selected reading. The other reading stays fixed.':'Choose a scenario with a position and a passing alignment check to move this reading.'}</p>
  </details>
  <details><summary>Compare {score.total} independently labeled cases</summary>
   <table><caption>Simulated outcomes on the same held-out cases</caption><thead><tr><th>Result</th><th>Mask alone</th><th>With check</th></tr></thead>
   <tbody>{diagnostics.map(([n,a,b])=><tr key={n}><th scope="row">{n}</th><td>{a}</td><td>{b}</td></tr>)}</tbody></table>
   <p>Decisions matching the answer key: {score.baseline.matchingDecision}/{score.total} with the mask alone, {score.checked.matchingDecision}/{score.total} with the check. A correct single counts a matching hall even when independent evidence was missing. Both remaining wrong calls came from a shared shift.</p>
  </details>
  <details><summary>Sources and alignment</summary>
   <p>Three exterior corners align the 1F plan to its mapped footprint. The fourth corner checks that fit. This scenario’s residual is {alignment.error.toFixed(1)} original-sheet pixels, with a demo limit of {hallLimits.alignmentPx} pixels.</p>
   <p>The mask and receiver supply separately scripted positions for the same simulated SOS. Both need the same 1F drawing and mask, separate origins, readings within {hallLimits.maxAgeMs/1000} seconds of the simulated event and within {hallLimits.maxSkewMs/1000} seconds of each other. Only Halls 3, 4 and 5 are traced. Physical positioning and indoor plan alignment remain unmeasured.</p>
   <details><summary>Five reference points on the original sheet</summary>
    <table><thead><tr><th>Reference point</th><th>Mask-only result</th></tr></thead><tbody>{venueReferences.map(t=>
     <tr key={t.name}><th scope="row">{t.name}</th><td>{label(matchVenueRoom(planReading(t.x,t.y,t.radius)))}</td></tr>)}</tbody></table>
   </details>
   <p><a href={sheet.index}>Venue download index</a> · <a href={sheet.source}>Original 1F drawing</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a></p>
  </details>
 </section>;
}
