"use client";
import {useState} from 'react';
import {matchingZones, trainingFixes, trainingZones} from '../../lib/operations/zone-example.mjs';

export function IndoorExample() {
 const [choice,setChoice]=useState(0);
 const fix=trainingFixes[choice];
 const zones=matchingZones(fix);
 const summary=zones.length===0?'Zone unknown':zones.join(' or ');
 return <details className="fp-indoor-example"><summary>Try a simulated indoor SOS</summary>
  <p>This fictional two-gallery plan has a confirmed exercise floor, L2. Change the simulated mask’s horizontal evidence to see which gallery a responder could identify.</p>
  <div className="fp-plan-examples">{trainingFixes.map((item,i)=><button key={item.label} aria-pressed={choice===i} onClick={()=>setChoice(i)}>{item.label}</button>)}</div>
  <svg viewBox="-1 -1 26 14" role="img" aria-label={'Synthetic L2 floor plan. '+summary}>
   {trainingZones.map(zone=><g key={zone.name}><rect x={zone.left} y={0} width={12} height={12} fill={zones.includes(zone.name)?'#d5f1e7':'#eef1f2'} stroke="#59717c" strokeWidth=".15"/>
   <text x={zone.left+6} y={2.2} textAnchor="middle" fontSize="1" fill="#173d49">{zone.name}</text></g>)}
   {fix.x!==null&&fix.y!==null&&fix.radius!==null&&<g><circle cx={fix.x} cy={12-fix.y} r={fix.radius} fill="#ffb456" fillOpacity=".35" stroke="#a05b12" strokeWidth=".18"/><circle cx={fix.x} cy={12-fix.y} r=".24" fill="#57310a"/></g>}
  </svg>
  <p role="status"><strong>Simulated SOS · L2 · {summary}</strong><br/>{fix.radius===null?'Indoor horizontal evidence unavailable.':`Exercise position (${fix.x}, ${fix.y}) m with ±${fix.radius} m horizontal uncertainty.`}</p>
 </details>;
}
