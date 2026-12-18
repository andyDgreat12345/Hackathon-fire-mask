'use client';

import {useEffect,useState} from 'react';
import type {nistFireReplay} from '../../lib/operations/nist-fire-replay.mjs';

type Replay=NonNullable<ReturnType<typeof nistFireReplay>>;
const scenarios=[['flaming','Flaming foam'],['smoldering','Smoldering foam with cooking'],['cooking','Broiling burgers'],
 ['stir-fry','Stir-frying vegetables'],['toast','Toasting bread'],['steam','Boiling-water steam'],
 ['cotton-transfer','Cotton smolder · station A'],
 ['cotton-stations','Cotton smolder · station network'],['foam-stations','Foam smolder · station network'],
 ['foam-weak','Weak-CO foam smolder'],['wood-stations','Wood smolder · 10-minute test'],
 ['wood-extended','Wood smolder · 20 min'],['wood-fan-extended','Wood with fan · 20 min'],
 ['bacon-stations','Frying bacon · station network'],['toast-stations','Toasting bread · station network']];
const labels={fire:'Controlled fires',cooking:'Cooking trials',steam:'Water-heating trials'} as const;
const percent=(value:number)=>value>=0.995?'>99%':value<0.005?'<1%':Math.round(value*100)+'%';
const elapsed=(seconds:number)=>Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');

export function NistEvidence({initiallyOpen=false,standalone=false}:{initiallyOpen?:boolean;standalone?:boolean}){
 const [open,setOpen]=useState(initiallyOpen),[scenario,setScenario]=useState('flaming');
 const [replay,setReplay]=useState<Replay|null>(null),[position,setPosition]=useState(0);
 const [playing,setPlaying]=useState(false),[error,setError]=useState(false);
 const last=(replay?.frames.length??1)-1;
 const frame=replay?.frames[position];
 const transfer=replay?.profile==='transfer';
 const firstFlag=replay?.frames.findIndex(item=>item.alert)??-1;
 const firstFloor=replay?.frames.findIndex(item=>item.likelyFloor)??-1;
 const firstSmokeWatch=replay?.frames.findIndex(item=>item.smokeWatch.length>0)??-1;
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  const request=standalone?import('../../lib/operations/nist-fire-replay.mjs').then(module=>{
   const data=module.nistFireReplay(scenario);
   if(!data)throw Error('Replay unavailable');
   return data;
  }):fetch('/api/venue/nist-replay?case='+encodeURIComponent(scenario),{signal:controller.signal})
   .then(response=>{if(!response.ok)throw Error('Replay unavailable');return response.json() as Promise<Replay>;});
  request
   .then(data=>{if(!controller.signal.aborted)setReplay(data);})
   .catch(()=>{if(!controller.signal.aborted)setError(true);});
  return ()=>controller.abort();
 },[open,scenario,standalone]);
 useEffect(()=>{
  if(!open||!playing||position>=last)return;
  const timer=window.setTimeout(()=>setPosition(value=>value+1),500);
  return ()=>window.clearTimeout(timer);
 },[open,playing,position,last]);
 function select(id:string){
  if(id===scenario)return;
  setPlaying(false);setReplay(null);setPosition(0);setError(false);setScenario(id);
 }
 return <section className="rw-nist" aria-label="NIST fire probability replay">
  <button className="rw-button" type="button" aria-expanded={open} onClick={()=>{setOpen(value=>!value);setPlaying(false);setError(false);}}>
   {open?'Close NIST replay':'NIST probability replay'}
  </button>
  {open&&<div className="rw-nist-content">
   <p>NIST measurements · Simulated floor assignments</p>
   <label>Recorded scenario<select value={scenario} onChange={event=>select(event.target.value)}>
    {scenarios.map(([id,label])=><option key={id} value={id}>{label}</option>)}
   </select></label>
   {error?<p role="alert">Replay unavailable. Reopen it to retry.</p>:!replay||!frame?<p role="status">Loading replay…</p>:<>
    <div className="rw-nist-result">
     <span>{transfer?'Room-model score · FR 4019':'Window fire probability · NIST'}</span>
     <strong>{frame.probability===null?'Unavailable':percent(frame.probability)}</strong>
     <progress aria-label="NIST fire probability" max={1} value={frame.probability??0}/>
     <span>{frame.likelyFloor?'Likely affected floor · '+frame.likelyFloor:
      frame.ambiguous?'Multiple possible floors':'Likely affected floor · Unknown'}</span>
     {(frame.likelyFloor||frame.alert||!frame.smokeWatch.length)&&<small>{frame.likelyFloor?'Same-floor smoke and CO support the estimate':frame.alert?
      transfer?'Multiple stations support a fire advisory':'Fire advisory · Waiting for same-floor smoke and CO':
      'Watching for sustained smoke evidence'}</small>}
    </div>
    {frame.smokeWatch.map(watch=><aside className="rw-nist-smoke-watch" key={watch.sensorFloor}>
     <b>Smoke investigation</b>
     <p>Sensor floor {watch.sensorFloor} · Optical stations {watch.stations.join(', ')} · CO corroboration pending</p>
    </aside>)}
    <p>Replay model trained on NIST experiments. Field calibration pending.</p>
    <label>Experiment time · {elapsed(frame.time)}
     <input type="range" min={0} max={last} value={position}
      onChange={event=>{setPlaying(false);setPosition(Number(event.target.value));}}/>
    </label>
    <div className="rw-nist-actions">
     <button className="rw-button" type="button" onClick={()=>{
      if(position>=last)setPosition(0);
      setPlaying(position>=last||!playing);
     }}>{playing&&position<last?'Pause':'Play · 10×'}</button>
     <button className="rw-button" type="button" onClick={()=>{
      const peak=replay.frames.reduce((best,next,i)=>(next.probability??-1)>(replay.frames[best].probability??-1)?i:best,0);
      setPlaying(false);setPosition(peak);
     }}>Peak reading</button>
     {firstFlag>=0&&<button className="rw-button" type="button" onClick={()=>{setPlaying(false);setPosition(firstFlag);}}>First advisory</button>}
     {firstFloor>=0&&<button className="rw-button" type="button" onClick={()=>{setPlaying(false);setPosition(firstFloor);}}>First floor</button>}
     {firstSmokeWatch>=0&&<button className="rw-button" type="button" onClick={()=>{setPlaying(false);setPosition(firstSmokeWatch);}}>First smoke watch</button>}
    </div>
    <ul className="rw-nist-floors">{frame.floors.map(({floor,probability,signals,station,coWitnesses,pairedStations})=><li key={floor}>
     <b>{transfer?'Sensor floor ':''}{floor} · {probability===null?'Unavailable':percent(probability)}</b>
     {transfer&&<small>Station {station} · CO witnesses {coWitnesses?.join(', ')||'none'} · Smoke and CO pair {pairedStations?.join(', ')||'none'}</small>}
     <small>Δ obscuration {signals[0].toFixed(2)} %/ft · Δ CO {signals[1].toFixed(1)} ppm · Δ {signals[2].toFixed(1)} °C</small>
    </li>)}</ul>
    <details>
     <summary>NIST test results</summary>
     <ul className="rw-nist-floors">{replay.benchmark.groups.map(row=><li key={row.kind}>
      {labels[row.kind as keyof typeof labels]} · {row.flagged}/{row.total} advisories
      <small>Previous model · {row.reference}/{row.total} flagged</small>
      <small>New model · {row.localized}/{row.total} floor labels</small>
     </li>)}</ul>
     <p>Advisory · {(replay.cutoff*100).toFixed(0)}% and smoke ≥ {replay.minSmoke} %/ft for {replay.holdSeconds} seconds.</p>
     <p>Floor check · Same-floor CO rise ≥ {replay.floorCheck.minCo} ppm with smoke and model support for {replay.floorCheck.holdSeconds} seconds.</p>
     <p>Transfer rule · One paired smoke and CO station plus {replay.transferRule.witnesses} stations reporting CO on the same floor, including the paired station.</p>
     <p>Smoke watch · {replay.opticalWatch.stations} optical stations on the same floor, each above {replay.opticalWatch.minimumSmoke} %/ft in {replay.opticalWatch.minWindows} windows over {replay.opticalWatch.windowSeconds} seconds.</p>
     {replay.benchmark.transferGroups.map(row=><p key={row.kind}>
      Original transfer · {labels[row.kind as keyof typeof labels]} {row.flagged}/{row.total} advisories · station A {row.stationA}/{row.total}.</p>)}
     {replay.benchmark.additionalTransfer.map(row=><p key={row.kind}>
      Additional transfer · {labels[row.kind as keyof typeof labels]} {row.flagged}/{row.total} advisories · {row.smokeWatches}/{row.total} smoke watches.</p>)}
     {replay.benchmark.extendedWood.map(row=><p key={row.kind}>
      Extended wood · {row.smokeWatches}/{row.total} smoke watches by 20 minutes.</p>)}
     <p>Trial {[...new Set(replay.trials.map(trial=>trial.trial+' on '+trial.floor))].join(' · ')}</p>
     <p><a href={replay.sources.room}>NIST room trials</a> · <a href={replay.sources.steam}>NIST water-heating trials</a></p>
    </details>
    {(scenario==='cooking'||scenario==='stir-fry')&&<p>NIST ground truth · Cooking. A fire advisory here is a false positive.</p>}
    {scenario==='cotton-transfer'&&<p>NIST ground truth · Cotton smoldering. The model missed this fire in the first 10 minutes.</p>}
    {scenario==='wood-stations'&&<p>NIST ground truth · Wood smoldering. The stations lacked sufficient CO corroboration within 10 minutes.</p>}
    {scenario==='bacon-stations'&&<p>NIST ground truth · Cooking. Any transfer advisory here is a false positive.</p>}
    {scenario==='toast-stations'&&<p>NIST ground truth · Cooking. Sustained optical smoke can have a cooking source.</p>}
   </>}
  </div>}
 </section>;
}
