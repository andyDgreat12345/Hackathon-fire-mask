'use client';

import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ArrowDown,ArrowRight,ArrowUp,Box,Flame,Layers,Map as MapIcon,MapPin,Pause,Play,RotateCcw,Volume2} from 'lucide-react';
import data from '../../../public/models/escape/whole/venue.json';
import houseData from '../../../public/models/escape/whole/review-house.json';
import {venueRoutePrompt} from '../../../lib/operations/venue-routing.mjs';
import {VenuePlan} from './plan';
import {ConnectionReview,connectionName} from './connection-review';
import {buildVenueReview} from '../../../lib/operations/venue-review.mjs';
import {calculateVenueExercise,fullWalkDuration,fullWalkFire,walkVenueInterval,walkVenueUntilCue} from '../../../lib/operations/venue-exercise.mjs';
import {coversVoiceCue,voiceInterrupt} from '../../../lib/operations/venue-voice.mjs';
import {venueAlarmAreas} from '../../../lib/operations/venue-alarm.mjs';
import {buildVenueAlarmDrill} from '../../../lib/operations/venue-alarm-drill.mjs';
import {buildVenueSmokeNetwork,smokeDuration} from '../../../lib/operations/venue-smoke.mjs';
import {simulatedAirReading} from '../../../lib/operations/venue-air.mjs';
import {basementDrills} from '../../../lib/operations/basement-drills.mjs';
import type {AirAnalysis,AirProfile,AirReading,AlarmEvent,Angle,CheckedRoute,Connection,ConnectionBlock,ConnectionEdit,ConnectionEdits,Fire,Fix,Guidance,Location,MaskHeading,Point,Point3,ReviewMarker,SmokeMap,VenueAlarm,VenueData,VoiceCue,WalkState,Zone} from './types';
import './venue.css';

const venue=data as unknown as VenueData;
const house=houseData as unknown as VenueData;
type FixMode='precise'|'boundary'|'height'|'lost';
type Scene=ReturnType<typeof import('./scene.mjs')['mountVenueScene']>;
type View='3d'|'plan';
type Evaluation={selected:CheckedRoute|null;options:CheckedRoute[];reason:string;connections:string[];blockers:ConnectionBlock[];outside?:boolean;guidance?:Guidance};
type Solved={location:Location;evaluation:Evaluation;air:AirAnalysis;smoke:SmokeMap;alarm:VenueAlarm|null;fire:Fire|null;voice:VoiceCue|null};
type Placement='fire'|'wearer'|'air';
type VoiceEvent={id:number;time:number;text:string;status:'Speaking'|'Completed'|'Interrupted'|'Unavailable'};
type Remote={key:string;result:Solved|null};
const states={eligible:'Clear in scenario',danger:'Crosses fire area',closed:'Marked blocked',unmapped:'Connection unsupported'};
const sources='https://www.szcec.com/szcec/cn-download/download/index.html';

function zoneFix(model:VenueData,zone:Zone):Fix {
 const floor=model.floors.find(f=>f.id===zone.floor)!;
 return {x:zone.center[0],y:zone.center[1],radius:5,height:floor.z,heightError:.35};
}
const westStair=venue.stairs.find(stair=>stair.id==='west-core')!;
const upperWest=venue.stairs.find(stair=>stair.id==='central-west')!;
const firePresets=[
 {id:'west',label:'1F · West Gate 10',floor:'1F',point:[218,1686],radius:95},
 {id:'north',label:'1F · North Gate 1',floor:'1F',point:[927,545],radius:95},
 {id:'east',label:'1F · East Gate 7',floor:'1F',point:[3950,1686],radius:100},
 {id:'upper',label:'2F · West stairs',floor:'2F',point:westStair.landings['2F'],radius:80},
 {id:'door-smoke',label:'4F · Near gallery doorway',floor:'4F',point:[2110,1630],radius:18},
 {id:'west-room-3F',label:'3F · West room',floor:'3F',point:venue.zones.find(zone=>zone.id==='3F-west')!.center,radius:45},
 ...['3F','4F','5F','6F'].map(floor=>({
  id:'west-'+floor,label:floor+' · West upper stairs',floor,point:upperWest.landings[floor],radius:45,
 })),
] as const;
const initialFire:Fire={floor:'2F',point:westStair.landings['2F'],radius:80};
const stairPoint=(id:string,floor:string)=>venue.stairs.find(item=>item.id===id)!.landings[floor];
const basementPresets=[
 {id:'basement-west',label:'B1 · West parking stair',floor:'B1',point:stairPoint('park-west-street','B1'),radius:34},
 {id:'plaza-east',label:'B2 · East plaza stair',floor:'B2',point:stairPoint('park-east-plaza','B2'),radius:34},
 {id:'outside-west',label:'1F · West exterior path',floor:'1F',point:[48,1686.5] as Point,radius:31},
];
const westReadingTime=65;
const holdTime=135;
const westLanding=upperWest.landings['3F'];
const spreadReadings=[
 {id:'Mask 1',atSecond:westReadingTime-5,point:[westLanding[0],westLanding[1]+30]},
 {id:'Mask 2',atSecond:westReadingTime,point:westLanding},
].map(({id,atSecond,point})=>({...simulatedAirReading(id,'3F',point,'elevated'),atSecond})) as AirReading[];
const defaultAlarmArea='3F-west';
const alarmAreas=venueAlarmAreas(venue) as Zone[];
type AlarmSchedule={events:AlarmEvent[];locatedAt:number;firstPair:number|null};
const alarmStates={monitoring:'Monitoring detectors',investigating:'Checking alarm reports',conflict:'Source rooms conflict',located:'Likely source room'};
const housePresets=house.gates.map(gate=>({id:'exit-'+gate.id,label:'1F · '+gate.label,floor:'1F',point:gate.point,radius:40}));

export function VenueDemo({assets,offline=false}:{assets?:Record<string,string>;offline?:boolean}){
 const [example,setExample]=useState<'venue'|'house'>('venue');
 return <ReviewExercise key={example} model={example==='house'?house:venue} example={example} setExample={setExample} assets={assets} offline={offline}/>;
}

function ReviewExercise({model,example,setExample,assets,offline}:{model:VenueData;example:'venue'|'house';setExample:(next:'venue'|'house')=>void;
 assets?:Record<string,string>;offline:boolean}){
 const isHouse=example==='house';
 const defaultOrigin=isHouse?model.start!:'4F-central';
 const defaultFloor=isHouse?'2F':'4F';
 const presets=isHouse?housePresets:[...firePresets,...basementPresets];
 const routeGate=(route:CheckedRoute)=>model.gates.find(g=>g.id===route.gate)!;
 const graph=useMemo(()=>buildVenueReview(model),[model]);
 const network=useMemo(()=>isHouse?null:buildVenueSmokeNetwork(model,graph),[isHouse,model,graph]);
 const [origin,setOrigin]=useState(defaultOrigin);
 const wearerChoice=useRef(false);
 const [fixMode,setFixMode]=useState<FixMode>('precise');
 const [customFix,setCustomFix]=useState<{fix:Fix;floor:string}|null>(null);
 const [incident,setIncident]=useState(isHouse?'clear':'upper');
 const [baseFire,setBaseFire]=useState<Fire|null>(isHouse?null:initialFire);
 const [elapsed,setElapsed]=useState(0);
 const [playing,setPlaying]=useState(false);
 const [walking,setWalking]=useState(false);
 const [doorDrill,setDoorDrill]=useState(false);
 const [fullWalk,setFullWalk]=useState(false);
 const timeLimit=fullWalk?fullWalkDuration:smokeDuration;
 const [walk,setWalk]=useState<WalkState|null>(null);
 const walkStart=useRef<{fix:Fix|null;time:number}|null>(null);
 const [useMasks,setUseMasks]=useState(true);
 const [downwardAirflow,setDownwardAirflow]=useState(false);
 const [spreadDrill,setSpreadDrill]=useState(false);
 const [floorId,setFloorId]=useState(defaultFloor);
 const [view,setView]=useState<View>('3d');
 const [stack,setStack]=useState(true);
 const [wholeBuilding,setWholeBuilding]=useState(!isHouse);
 const [angle,setAngle]=useState<Angle>('orbit');
 const [cameraReset,setCameraReset]=useState(0);
 const [allRoutes,setAllRoutes]=useState(isHouse);
 const [placeMode,setPlaceMode]=useState<Placement|null>(null);
 const [alarmArea,setAlarmArea]=useState(defaultAlarmArea);
 const [alarmSchedule,setAlarmSchedule]=useState<AlarmSchedule|null>(null);
 const alarmEvents=alarmSchedule?.events;
 const [readings,setReadings]=useState<AirReading[]>([]);
 const [airProfile,setAirProfile]=useState<AirProfile>('elevated');
 const readingNumber=useRef(0);
 const [closed,setClosed]=useState<number[]>([]);
 const [basementDemo,setBasementDemo]=useState(false);
 const [closedLinks,setClosedLinks]=useState<string[]>([]);
 const [edits,setEdits]=useState<ConnectionEdits>({});
 const [reviewMode,setReviewMode]=useState<'exercise'|'documented'>('exercise');
 const [showReview,setShowReview]=useState(true);
 const [showSmoke,setShowSmoke]=useState(true);
 const [selection,setSelection]=useState(isHouse?'stairs-14502-2F':'central-east-4F');
 const [reviewMessage,setReviewMessage]=useState('');
 const [remote,setRemote]=useState<Remote|null>(null);
 const [history,setHistory]=useState<{fix:Fix;floor:string}|null>(null);
 const storageKey='firemask-route-review-v1-'+example;
 const [voice,setVoice]=useState('');
 const [autoVoice,setAutoVoice]=useState(false);
 const [headingMode,setHeadingMode]=useState<'follow'|'manual'|'unavailable'>('follow');
 const [manualHeading,setManualHeading]=useState(180);
 const spokenCue=useRef<VoiceCue|null>(null);
 const speech=useRef<SpeechSynthesisUtterance|null>(null);
 const voiceRoute=useRef<{gate:number|null;edges:string[]} | null>(null);
 const nextVoiceAt=useRef(0);
 const [voiceRevision,setVoiceRevision]=useState(0);
 const [voiceEvents,setVoiceEvents]=useState<VoiceEvent[]>([]);
 const voiceEventId=useRef(0);
 const [fallback,setFallback]=useState(false);
 const host=useRef<HTMLDivElement|null>(null);
 const scene=useRef<Scene|null>(null);
 const floors=model.floors;
 const floor=floors.find(f=>f.id===floorId)!;
 const start=model.zones.find(z=>z.id===origin)!;
 const rawFix=useMemo(()=>customFix?.fix??zoneFix(model,start),[customFix,model,start]);
 const displayedFixFloor=fixMode==='boundary'?'1F':fixMode==='height'||fixMode==='lost'?undefined:customFix?.floor??start.floor;
 const staticFix=useMemo<Fix|null>(()=>fixMode==='lost'?null:fixMode==='boundary'?{x:843,y:1180,radius:40,height:0,heightError:.35}:
  fixMode==='height'?{...rawFix,height:isHouse?1.35:3.75,heightError:5}:rawFix,[fixMode,rawFix,isHouse]);
 const fix=walk?.fix??staticFix;
 const walkCursor=walk?.cursor;
 const heading=useMemo<MaskHeading|undefined>(()=>isHouse||headingMode==='unavailable'?undefined:{
  degrees:headingMode==='manual'?manualHeading:Math.round(walk?.heading??180)%360,
  accuracy:8,observedAt:elapsed,planNorth:0,
 },[isHouse,headingMode,manualHeading,walk?.heading,elapsed]);
 const scenarioFire=useMemo(()=>isHouse&&baseFire?{...baseFire,radius:baseFire.radius+elapsed*1.65}:baseFire,[isHouse,baseFire,elapsed]);
 const local=useMemo(()=>calculateVenueExercise(model,graph,network,fix,scenarioFire,readings,elapsed,useMasks,
  {closedGates:closed,closedLinks,edits,mode:reviewMode,downwardAirflow,alarmEvents,walkCursor,heading,walkRooms:walking}) as unknown as Solved,
  [model,graph,network,fix,scenarioFire,readings,elapsed,useMasks,downwardAirflow,alarmEvents,walkCursor,heading,walking,closed,closedLinks,edits,reviewMode]);
 const input=useMemo(()=>JSON.stringify({building:example,fix,fire:scenarioFire,airReadings:readings,elapsed,useMasks,downwardAirflow,alarmEvents,walkCursor,heading,walkRooms:walking,closedGates:closed,closedLinks,
  corrections:Object.keys(edits).filter(id=>edits[id].status==='correction'),mode:reviewMode}),
  [example,fix,scenarioFire,readings,elapsed,useMasks,downwardAirflow,alarmEvents,walkCursor,heading,walking,closed,closedLinks,edits,reviewMode]);
 const answer=remote?.key===input?remote:null;
 const solved=answer?.result??local;
 const {location,evaluation,air,smoke,alarm,fire,voice:voiceCue}=solved;
 const matched=model.zones.find(z=>z.id===location.zone);
 const engine=offline?'offline':answer?.result?'server':answer?'fallback':'pending';
 const smokeFloors=[...new Set([...smoke.cells.map(cell=>cell.floor),...smoke.rooms.map(room=>room.floor)])];


 const mappedGates=model.gates.filter(gate=>gate.routeEvidence).map(gate=>gate.id);
 const allGatesClosed=mappedGates.every(gate=>closed.includes(gate));
 const selected=evaluation.selected;
 const guidance=evaluation.guidance;
 const door=guidance?.door;
 const locationName=location.label??matched?.label;
 const locationText=locationName?location.floor+' · '+locationName:'Location uncertain';
 const showCandidates=allRoutes&&!guidance&&location.state==='identified'&&(!alarm||!!fire);
 const liveFix=isHouse||location.state==='identified'&&(!guidance||walking||!!walk);
 const activeDrill=basementDemo&&origin==='b2-plaza'&&!customFix&&fixMode==='precise'&&!fire&&!air.regions.length&&reviewMode==='exercise'?
  basementDrills.find(drill=>drill.closedLinks.length===closedLinks.length&&drill.closedLinks.every(id=>closedLinks.includes(id))&&
   drill.closedGates.length===closed.length&&drill.closedGates.every(id=>closed.includes(id))):undefined;
 const historyShown=location.state==='unresolved'?history:null;
 const onMap=liveFix?fix:historyShown?.fix??null;
 const onMapFloor=(walking||walk)&&location.floor?location.floor:liveFix?displayedFixFloor:historyShown?.floor??displayedFixFloor;
 const historical=!!historyShown&&!liveFix;
 const inspected=graph.byId.get(selection) as Connection;
 const blockers=useMemo(()=>new Map(evaluation.blockers.map(block=>[block.id,block])),[evaluation.blockers]);
 const inspectable=useMemo(()=>{
  const ids=new Set([...evaluation.connections,...closedLinks,selection]);
  if(evaluation.connections.length===0)for(const link of graph.links)if(link.kind==='stairs')ids.add(link.id);
  return (graph.links as Connection[]).filter(edge=>ids.has(edge.id));
 },[graph,evaluation.connections,closedLinks,selection]);
 const markers=useMemo<ReviewMarker[]>(()=>inspectable.flatMap(edge=>{
  const blocked=blockers.get(edge.id)??(closedLinks.includes(edge.id)?{id:edge.id,state:'closed',reason:'Marked blocked',floor:edge.floors[0]}:undefined);
  const isSelected=edge.id===selection;
  const label=connectionName(edge,edits[edge.id]);
  if(blocked||isSelected||(showReview&&(edge.kind!=='corridor'||edge.floors[0]===floorId)))return [{edge,label,blocked,selected:isSelected}];
  return [];
 }),[inspectable,blockers,closedLinks,selection,edits,showReview,floorId]);
 const voiceText=voiceCue?.text??guidance?.prompt??(selected&&!selected.audioId?
  'Simulation. '+selected.legs.filter(leg=>leg.down).map(leg=>leg.floor+': '+leg.instruction+'. ').join('')+'Exit at '+routeGate(selected).label+'.':
  venueRoutePrompt(model,location,selected&&{...selected,provisional:selected.legs.length>1}));
 const currentVoice=useRef(voiceCue);
 currentVoice.current=voiceCue;
 const roomSOS=guidance?.phase==='room-blocked';
 const walkAt:Point3|null=(walking||walk||roomSOS)&&fix&&location.state==='identified'?(location.at??[fix.x,fix.y,fix.height]):null;
 const audio=useRef<HTMLAudioElement|null>(null);
 const clip=!isHouse||guidance||selected&&!selected.audioId?null:'/models/escape/whole/voice/'+(selected?.audioId??(location.state==='unresolved'?'unresolved':'blocked'))+'.m4a';
 const current=useMemo(()=>({active:floorId,route:selected,fire,fix:onMap,fixFloor:onMapFloor,historical,closed,stack,wholeBuilding,allRoutes:showCandidates,options:evaluation.options,angle,markers,door,air,smoke,showSmoke,useMasks,walkAt,roomSOS,walkFloors:location.floors,trail:walk?.trail}),
  [floorId,selected,fire,onMap,onMapFloor,historical,closed,stack,wholeBuilding,showCandidates,evaluation.options,angle,markers,door,air,smoke,showSmoke,useMasks,walkAt,roomSOS,location.floors,walk?.trail]);
 const latest=useRef(current);
 latest.current=current;

 const clockStep=useRef(advanceClock);
 clockStep.current=advanceClock;

 useEffect(()=>{
  if(!playing)return;
  if(elapsed>=timeLimit||(fullWalk&&evaluation.outside)){setPlaying(false);return;}
  const voicePaced=walking&&autoVoice;
  const next=window.setTimeout(()=>{
   const step=fullWalk?(speech.current?1:8):voicePaced?1:5;
   clockStep.current(Math.min(timeLimit,elapsed+step),true);
  },fullWalk?350:voicePaced?700:650);
  return ()=>window.clearTimeout(next);
 },[elapsed,playing,walking,autoVoice,timeLimit,fullWalk,evaluation.outside]);

 useEffect(()=>{
  if(offline)return;
  const controller=new AbortController();
  const timeout=window.setTimeout(()=>{
   fetch('/api/escape/route',{method:'POST',headers:{'content-type':'application/json'},body:input,signal:controller.signal})
    .then(response=>{
     if(!response.ok)throw new Error('Route service unavailable');
     return response.json() as Promise<Solved&{solver:string}>;
    }).then(result=>{
     if(result.solver!=='server')throw new Error('Unexpected route service response');
     if(!controller.signal.aborted)setRemote({key:input,result});
    }).catch(()=>{if(!controller.signal.aborted)setRemote({key:input,result:null});});
  },90);
  return ()=>{window.clearTimeout(timeout);controller.abort();};
 },[input,offline]);

 useEffect(()=>{
  if(view!=='3d'||fallback||!host.current)return;
  let alive=true;
  const el=host.current;
  import('./scene.mjs').then(module=>{
   if(!alive)return;
   const instance=module.mountVenueScene(el,model,assets,inspectConnection);
   scene.current=instance;
   instance.update(latest.current);
  }).catch(()=>{if(alive)setFallback(true);});
  return ()=>{alive=false;scene.current?.dispose();scene.current=null;};
 },[view,fallback,assets,model,cameraReset]);
 useEffect(()=>{scene.current?.update(current);},[current]);
 useEffect(()=>{
  if(location.state==='identified'&&fix&&location.floor&&!guidance)setHistory({fix,floor:location.floor});
 },[location,fix,guidance]);
 useEffect(()=>{
  try{
   const raw=JSON.parse(localStorage.getItem(storageKey)||'{}');
   if(!raw||typeof raw!=='object'||Array.isArray(raw))return;
   const entries=Object.entries(raw).filter(([id,value])=>{
    const saved=value as ConnectionEdit;
    return graph.byId.has(id)&&saved&&typeof saved==='object'&&
     ['label','sheet','revision','note'].every(key=>typeof saved[key as keyof ConnectionEdit]==='string')&&
     ['pending','reviewed','correction'].includes(saved.status);
   });
   setEdits(Object.fromEntries(entries) as ConnectionEdits);
  }catch{setEdits({});}
 },[storageKey,graph]);
 useEffect(()=>()=>{
  if(typeof speechSynthesis!=='undefined')speechSynthesis.cancel();
  if(audio.current){
   audio.current.onended=null;
   audio.current.pause();
   audio.current=null;
  }
 },[]);
 useLayoutEffect(()=>{
  if(!autoVoice||!voiceCue)return;
  const route={gate:selected?.gate??null,edges:selected?.edgeIds??[]};
  const interrupt=voiceInterrupt(voiceRoute.current,route,evaluation.blockers,spokenCue.current,voiceCue);
  voiceRoute.current=route;
  if(interrupt){
   spokenCue.current=voiceCue;
   playVoice(interrupt==='smoke'?'Route changed. '+voiceCue.text:voiceCue.text);
   return;
  }
  if(speech.current||coversVoiceCue(spokenCue.current,voiceCue))return;
  const speakLatest=()=>{
   const cue=currentVoice.current;
   if(!cue||speech.current||coversVoiceCue(spokenCue.current,cue))return;
   spokenCue.current=cue;
   playVoice(cue.text);
  };
  const gap=nextVoiceAt.current-performance.now();
  if(gap<=0){speakLatest();return;}
  const timer=window.setTimeout(speakLatest,gap);
  return ()=>window.clearTimeout(timer);
 },[autoVoice,voiceCue,selected,evaluation.blockers,voiceRevision]);

 function pickConnection(id:string){
  setSelection(id);setReviewMessage('');
 }
 function inspectConnection(id:string){
  pickConnection(id);
  document.getElementById('vr-review-title')?.scrollIntoView({block:'nearest'});
 }
 function saveConnection(value:ConnectionEdit|null){
  const next={...edits};
  if(value)next[selection]={...value,label:value.label.trim()||inspected.label};
  else delete next[selection];
  setEdits(next);
  try{
   localStorage.setItem(storageKey,JSON.stringify(next));
   setReviewMessage(value?'Review saved in this browser.':'Source record restored.');
  }catch{setReviewMessage('Review updated for this session. Browser storage is unavailable.');}
 }
 function chooseOrigin(id:string,chosenByUser=false){
  if(chosenByUser){wearerChoice.current=true;setWalk(null);walkStart.current=null;}
  setOrigin(id);setCustomFix(null);setFixMode('precise');setPlaceMode(null);
  setFloorId(model.zones.find(z=>z.id===id)!.floor);
 }
 function chooseMode(value:FixMode){
  setWalk(null);walkStart.current=null;
  setFixMode(value);
  if(value==='boundary')setFloorId('1F');
  if(value==='precise')setFloorId(customFix?.floor??start.floor);
 }
 function chooseFire(value:string){
  setIncident(value);setPlaceMode(null);setAlarmSchedule(null);setDoorDrill(false);
  if(isHouse)setElapsed(0);
  setPlaying(false);setSpreadDrill(false);
  const preset=presets.find(p=>p.id===value);
  if(value==='inside'){
   const id=displayedFixFloor??start.floor;
   setBaseFire({floor:id,point:[fix?.x??start.center[0],fix?.y??start.center[1]],radius:150,startedAt:isHouse?0:elapsed});
   setFloorId(id);
  } else {
   setBaseFire(preset?{floor:preset.floor,point:[...preset.point],radius:preset.radius,startedAt:isHouse?0:elapsed}:null);
   if(preset&&(view==='plan'||fallback))setFloorId(preset.floor);
  }
 }
 function moveWearer(point:Point,floorId:string){
  const level=floors.find(item=>item.id===floorId);
  if(!level?.band)return;
  setWalk(null);walkStart.current=null;
  setCustomFix({floor:floorId,fix:{x:point[0],y:point[1],radius:5,height:level.z,heightError:.35}});
  setFixMode('precise');
 }
 function reachHallway(){
  if(!guidance?.handoff)return;
  const {floor,point}=guidance.handoff;
  moveWearer(point,floor);
  switchFloor(floor);
 }
 function place(point:Point){
  if(placeMode==='fire'){
   setIncident('custom');setBaseFire({floor:floorId,point,radius:85,startedAt:elapsed});setPlaying(false);setSpreadDrill(false);setAlarmSchedule(null);setDoorDrill(false);
  }else if(placeMode==='wearer')moveWearer(point,floorId);
  else if(placeMode==='air'&&readings.length<24){
   const reading=simulatedAirReading('Mask '+(++readingNumber.current),floorId,point,airProfile) as AirReading;
   setReadings(current=>[...current,{...reading,atSecond:elapsed}]);
  }
  setPlaceMode(null);
 }
 function switchFloor(id:string){
  setPlaceMode(null);setFloorId(id);
 }
 function startPlacement(mode:Placement){
  setView('plan');setPlaceMode(placeMode===mode?null:mode);
 }
 function playVoice(text=voiceText){
  if(audio.current){
   audio.current.pause();
   audio.current.onended=null;
  }
  if(!clip){
   if(typeof speechSynthesis==='undefined'){setVoice('Voice unavailable in this browser.');return;}
   const utterance=new SpeechSynthesisUtterance(text);
   speech.current=utterance;
   speechSynthesis.cancel();
   const id=++voiceEventId.current;
   const updateEvent=(status:VoiceEvent['status'])=>{
    if(fullWalk)setVoiceEvents(events=>events.map(event=>event.id===id?{...event,status}:event));
   };
   utterance.lang='en-US';
   utterance.onstart=()=>{
    if(speech.current!==utterance)return;
    setVoice('Playing demo voice');
    if(fullWalk)setVoiceEvents(events=>[...events.slice(-23),{id,time:elapsed,text,status:'Speaking'}]);
   };
   utterance.onend=()=>{updateEvent('Completed');finishSpeech(utterance,'Voice ready');};
   utterance.onerror=event=>{
    const interrupted=['canceled','interrupted'].includes(event.error);
    updateEvent(interrupted?'Interrupted':'Unavailable');
    finishSpeech(utterance,interrupted?'Voice ready':'Voice unavailable in this browser');
   };
   speechSynthesis.speak(utterance);
   return;
  }
  const instance=new Audio(assets?.[clip]??clip);
  audio.current=instance;
  instance.onended=()=>{if(audio.current===instance)setVoice('Voice preview finished');};
  instance.play().then(()=>{
   if(audio.current===instance)setVoice('Playing demo voice');
  }).catch(()=>{
   if(audio.current===instance)setVoice('Voice unavailable in this browser.');
  });
 }
 function finishSpeech(utterance:SpeechSynthesisUtterance,status:string){
  if(speech.current!==utterance)return;
  speech.current=null;
  nextVoiceAt.current=performance.now()+700;
  setVoice(status);
  setVoiceRevision(revision=>revision+1);
 }
 function toggleVoice(){
  if(autoVoice){
   speech.current=null;
   if(typeof speechSynthesis!=='undefined')speechSynthesis.cancel();
   setVoice('');
  }else{
   voiceRoute.current={gate:selected?.gate??null,edges:selected?.edgeIds??[]};
   spokenCue.current=voiceCue;
   playVoice();
  }
  setAutoVoice(!autoVoice);
 }
 function loadDrill(level:'4F'|'1F'|'B2',drill=basementDrills[0]){
  const upper=!isHouse&&level==='4F';
  const basement=level==='B2';
  chooseOrigin(isHouse?defaultOrigin:basement?'b2-plaza':upper?defaultOrigin:'hall-3');
  setIncident(upper?'upper':'clear');
  setBaseFire(upper?initialFire:null);
  setElapsed(0);setPlaying(false);setWalk(null);walkStart.current=null;setUseMasks(true);setDownwardAirflow(false);setSpreadDrill(false);
  setBasementDemo(basement);setDoorDrill(false);setFullWalk(false);
  setAlarmSchedule(null);setReadings([]);
  setClosed(basement?[...drill.closedGates]:[]);
  setClosedLinks(basement?[...drill.closedLinks]:[]);
  setReviewMode('exercise');
  pickConnection(isHouse?'stairs-14502-2F':basement?drill.focus:upper?'central-east-4F':'hall-3-gate-10-1F-2');
  setView('3d');
  setShowSmoke(true);
  setStack(true);
  setWholeBuilding(false);
  setAllRoutes(isHouse);
  setAngle('orbit');
  if(!basement||!basementDemo)setCameraReset(value=>value+1);
 }
 function loadSpreadDrill(time=0){
  loadDrill('4F');
  setWholeBuilding(true);
  setElapsed(time);
  const fire=firePresets.find(preset=>preset.id==='west-room-3F')!;
  setIncident(fire.id);setBaseFire({floor:fire.floor,point:[...fire.point],radius:fire.radius});
  moveWearer([2030,1632],'4F');
  setReadings(spreadReadings);
  readingNumber.current=spreadReadings.length;
  setSpreadDrill(true);
 }
 function loadAlarmDrill(source=alarmArea,insideRoom=walking){
  if(!network)return;
  const area=alarmAreas.find(zone=>zone.id===source);
  if(!area)return;
  const schedule=buildVenueAlarmDrill(model,network,source);
  if(!schedule)return;
  loadDrill('4F');
  setAlarmArea(area.id);
  setIncident('alarm');setBaseFire(null);
  setOrigin(origin);
  // Preserve a chosen wearer fix. The stationary alarm drill retains its 4F hallway start.
  if(!insideRoom&&!wearerChoice.current&&origin===defaultOrigin&&!customFix&&fixMode==='precise')moveWearer([2030,1632],'4F');
  else {setCustomFix(customFix);setFixMode(fixMode);}
  const wearerLevel=floors.find(level=>level.id===(displayedFixFloor??start.floor))!;
  setWholeBuilding(floors.find(level=>level.id===area.floor)!.z>wearerLevel.z);
  setFloorId(area.floor);
  setAlarmSchedule({events:schedule.events as AlarmEvent[],locatedAt:schedule.locatedAt,firstPair:schedule.firstPair});
  setReadings(schedule.readings as AirReading[]);
  readingNumber.current=schedule.readings.length;
  setPlaying(true);
 }
 function loadFullWalk(){
  loadDrill('4F');
  setFullWalk(true);setWalking(true);
  setVoiceEvents([]);
  setIncident('full-walk');
  setBaseFire(fullWalkFire as Fire);
 }
 function loadBlockedDoorDrill(){
  loadDrill('4F');
  const preset=firePresets.find(fire=>fire.id==='door-smoke')!;
  setIncident(preset.id);setBaseFire({floor:preset.floor,point:[...preset.point],radius:preset.radius});
  setDoorDrill(true);setWalking(true);setPlaying(true);
 }
 function advanceClock(time:number,animate=false){
  const voicePaced=animate&&autoVoice;
  const awaitingManeuver=voicePaced&&voiceCue&&
   (voiceCue.kind==='turn'||voiceCue.kind==='stairs'||voiceCue.section==='exit'||voiceCue.section==='outdoor')&&
   !coversVoiceCue(spokenCue.current,voiceCue);
  if(walking&&!awaitingManeuver){
   const start=walkStart.current??{fix:staticFix,time:elapsed};
   walkStart.current=start;
   const initial:WalkState={fix:start.fix,trail:[],distance:0,gate:null,reroutes:0};
   const resume=time>=elapsed;
   const input={fire:scenarioFire,readings,useMasks,settings:{
    closedGates:closed,closedLinks,edits,mode:reviewMode,downwardAirflow,alarmEvents,voicePaced:autoVoice,
   }};
   const position=resume&&walk?walk:initial;
   const from=Math.max(resume?elapsed:start.time,start.time);
   if(fullWalk&&voicePaced&&headingMode==='follow'){
    const next=walkVenueUntilCue(model,graph,network,position,input,from,time,solved);
    setWalk(next.state as WalkState);
    setElapsed(next.time);
    return;
   }
   const next=walkVenueInterval(model,graph,network,position,input,from,time) as WalkState;
   setWalk(animate?next:{...next,trail:[]});
  }
  setElapsed(awaitingManeuver?Math.min(time,elapsed+1):time);
 }
 function seek(time:number){
  setPlaying(false);
  advanceClock(time);
 }
 function toggleWalking(enabled:boolean){
  setWalking(enabled);
  if(enabled){walkStart.current??={fix,time:elapsed};setPlaying(true);setView('3d');}
 }
 useEffect(()=>{
  const params=new URLSearchParams(window.location.search);
  const drill=params.get('drill');
  if(!isHouse&&drill==='basement')loadDrill('B2');
  if(!isHouse&&drill==='hallway')loadDrill('4F');
  if(!isHouse&&drill==='smoke')loadSpreadDrill(westReadingTime);
  if(!isHouse&&drill==='spread')loadSpreadDrill();
  if(!isHouse&&(drill==='alarm'||drill==='walk'||drill==='voice')){
   const requested=params.get('room');
   const autoWalk=drill==='walk'||drill==='voice';
   loadAlarmDrill(alarmAreas.some(zone=>zone.id===requested)?requested!:defaultAlarmArea,autoWalk);
   if(autoWalk)setWalking(true);
   if(drill==='voice')setPlaying(false);
  }
  if(!isHouse&&drill==='door-blocked')loadBlockedDoorDrill();
  if(!isHouse&&drill==='full-walk')loadFullWalk();
 },[isHouse]);
 const planMode=view==='plan'||fallback;
 const chapters:[number,string][]=alarmSchedule?
  [[0,'Monitoring'],[5,'First detector'],[alarmSchedule.locatedAt,'Source room']]:
  doorDrill?[[0,'Doorway clear'],[5,'Doorway blocked']]:spreadDrill?[[0,'Fire identified'],[westReadingTime,'West stair readings'],[holdTime,'Routes blocked']]:[];
 if(alarmSchedule&&alarmSchedule.firstPair!==null&&readings.length){
  chapters.push([alarmSchedule.firstPair,'First mask pair']);
  const later=Math.min(smokeDuration,Math.max(alarmSchedule.locatedAt+135,Math.max(...readings.map(reading=>reading.atSecond??0))+15));
  if(later>alarmSchedule.firstPair)chapters.push([later,'Later conditions']);
 }
 const candidateLabels=location.zones.map(id=>model.zones.find(z=>z.id===id)?.label??id);
 return <main className="vr-page">
  <header className="vr-top">
   <a className="vr-brand" href={offline?'#venue-map':'/response'}>{offline?'FIREMASK':'Firemask district response'}</a>
   <span>{model.region??'Shenzhen · Futian'}</span>
   <span className="vr-badge">SIMULATION ONLY</span>
  </header>
  <div className="vr-shell">
   <div className="vr-heading">
    <div><h1>{model.title??'Convention Center'} evacuation</h1><p>{isHouse?'Inspect the connections behind each route.':'Run a building alarm drill or place a fire to test a route from the hallway to the street.'}</p></div>
    <div className="vr-heading-tools">
     <label className="vr-example-label">Building model<select value={example} onChange={e=>setExample(e.target.value as 'venue'|'house')}>
      <option value="venue">Convention Center</option><option value="house">IFC sample house</option>
     </select></label>
     <div className="vr-drills" aria-label="Demo scenarios">
      <button onClick={()=>loadDrill('4F')} className="vr-btn"><RotateCcw size={15}/> {isHouse?'Reset drill':'4F drill'}</button>
      {!isHouse&&<><button onClick={()=>loadDrill('B2')} className="vr-btn">Basement drill</button>
       <button onClick={()=>loadDrill('1F')} className="vr-btn">Hall 3 drill</button>
       <button onClick={()=>loadSpreadDrill()} className="vr-btn">Smoke spread drill</button>
       <button onClick={loadBlockedDoorDrill} className="vr-btn">Blocked doorway drill</button>
       <button onClick={loadFullWalk} className="vr-btn">Full voice walk</button></>}
     </div>
    </div>
   </div>
   {!isHouse&&<section className="vr-control vr-smoke-clock" aria-labelledby="vr-clock-heading">
    {fullWalk&&<p className="vr-voice-copy">Full walk from the 4F observation gallery. This exercise contains smoke near the west stairs and speeds up travel between voice cues.</p>}
    <div className="vr-alarm-setup">
     <label>Simulated fire starts in<select value={alarmArea} onChange={event=>setAlarmArea(event.target.value)}>
      {floors.map(level=><optgroup key={level.id} label={level.id+' · '+level.label}>
       {alarmAreas.filter(zone=>zone.floor===level.id).map(zone=><option key={zone.id} value={zone.id}>{zone.floor} · {zone.label}</option>)}
      </optgroup>)}
     </select></label>
     <button type="button" onClick={()=>loadAlarmDrill()} className="vr-btn vr-alarm-start">Run fire alarm drill</button>
    </div>
    {alarm&&<div className="vr-alarm-panel" data-alarm-state={alarm.state}>
     <div className="vr-alarm-head">
      <div><h2>Building fire alarm</h2><p data-test="alarm-status" aria-live="polite">{alarmStates[alarm.state]}
       {alarm.origin&&<strong>{alarm.origin.floor} · {alarm.origin.label}</strong>}</p></div>
      {alarm.origin&&<button className="vr-btn" onClick={()=>switchFloor(alarm.origin!.floor)}>Show alarm room</button>}
     </div>
     {!!alarm.observations.length&&<ul className="vr-alarm-events" aria-label="Panel events">
      {alarm.observations.slice(-4).map((event,index)=><li key={event.address+'-'+event.atSecond+'-'+index}>
       <b>{event.atSecond} s</b> {event.kind?event.kind+' detector':'Unknown detector'} · {event.floor?event.floor+' '+event.room:event.address}
       {event.state==='trouble'?' · trouble':''}
      </li>)}
     </ul>}
     {alarm.state==='conflict'&&<p className="vr-voice-copy">{alarm.candidates.map(room=>room.floor+' '+room.label).join(' / ')}</p>}
    </div>}
    <div className="vr-clock-head"><h2 id="vr-clock-heading">Smoke timeline</h2>
     <span data-test="modeled-floors">{smokeFloors.length?'Smoke mapped on '+floors.filter(level=>smokeFloors.includes(level.id)).map(level=>level.id).join(', '):fire?'No connected smoke mapped yet':'Awaiting fire identification'}</span>
    </div>
    <div className="vr-clock-tools">
     <button className="vr-btn" disabled={!scenarioFire&&!alarm&&!walking} onClick={()=>{
      if(elapsed===timeLimit||evaluation.outside)advanceClock(0);
      setPlaying(active=>!active);
     }}>{playing?<Pause size={15}/>:<Play size={15}/>} {playing?'Pause timeline':'Play timeline'}</button>
     <button className="vr-btn" disabled={elapsed===timeLimit} onClick={()=>seek(Math.min(timeLimit,elapsed+15))}>+15 s</button>
     <label className="vr-clock-range">Simulation time <output>{elapsed} s</output>
      <input aria-label="Simulation time" type="range" min="0" max={timeLimit} step={walking&&autoVoice?1:5} value={elapsed} onChange={event=>seek(Number(event.target.value))}/>
     </label>
     <label className="vr-clock-mask"><input type="checkbox" checked={walking} onChange={event=>toggleWalking(event.target.checked)}/> Walk wearer</label>
     <label className="vr-clock-mask"><input type="checkbox" checked={useMasks} onChange={event=>setUseMasks(event.target.checked)}/> Use mask updates</label>
     <label className="vr-clock-mask"><input type="checkbox" checked={downwardAirflow} onChange={event=>setDownwardAirflow(event.target.checked)}/> Simulate downward airflow</label>
    </div>
    {walking&&<p className="vr-walk-status" data-test="walk-status">
     <strong>{evaluation.outside?'Outdoor checkpoint reached':guidance?.phase==='room-blocked'?'Holding in room':guidance?.phase==='room'?(playing?'Walking to doorway':'Walk paused'):
      selected?playing?'Walking to '+routeGate(selected).label:'Walk paused':'Holding position'}</strong>
     <span>{Math.round(walk?.distance??0)} m walked · {walk?.reroutes??0} exit {walk?.reroutes===1?'change':'changes'}</span>
    </p>}
    <section className="vr-mask-voice" aria-labelledby="vr-mask-voice-heading">
     <div className="vr-mask-voice-head">
      <div><h2 id="vr-mask-voice-heading"><Volume2 size={17} aria-hidden="true"/> Mask voice</h2>
       <span>{autoVoice&&walking?(fullWalk?'Voice-paced walkthrough':'Voice-paced walk · 1 s per step'):'Simulated mask position and compass'}</span></div>
      <button type="button" className="vr-btn" onClick={toggleVoice} aria-pressed={autoVoice}>
       {autoVoice?'Mute voice guidance':'Enable voice guidance'}
      </button>
     </div>
     <p data-test="voice-command" data-cue={voiceCue?.kind}>{voiceText}</p>
     <div className="vr-mask-compass">
      <label>Compass input<select value={headingMode} onChange={event=>setHeadingMode(event.target.value as typeof headingMode)}>
       <option value="follow">Follow simulated wearer</option>
       <option value="manual">Set heading</option>
       <option value="unavailable">No compass reading</option>
      </select></label>
      {headingMode==='manual'&&<label>Facing degrees<input type="number" min={0} max={359} step={1} value={manualHeading}
       onChange={event=>{const degrees=event.target.valueAsNumber;if(Number.isFinite(degrees))setManualHeading(Math.max(0,Math.min(359,degrees)));}}/></label>}
      <span>{heading?<><span className="vr-heading-arrow" style={{transform:'rotate('+heading.degrees+'deg)'}} aria-hidden="true">↑</span>
       {heading.degrees}° from plan north</>:'Heading unavailable'}</span>
      {voice&&<span role="status">{voice}</span>}
     </div>
     {fullWalk&&voiceEvents.length>0&&<details className="vr-voice-activity">
      <summary>Voice activity</summary>
      <ol aria-label="Voice activity">{voiceEvents.map(event=><li key={event.id}>
       <span>{event.time} s · {event.status}</span> {event.text}
      </li>)}</ol>
     </details>}
    </section>
    {!!chapters.length&&<div className="vr-clock-chapters" aria-label="Drill checkpoints">
     {chapters.map(([time,label])=><button className="vr-btn" key={time}
      aria-pressed={elapsed===time} onClick={()=>seek(Number(time))}>{time} s · {label}</button>)}
    </div>}
   </section>}
   {basementDemo&&<section className="vr-control vr-basement-demo" aria-labelledby="basement-demo-title">
    <div className="vr-basement-head">
     <h2 id="basement-demo-title">B2 closure drill</h2>
     <span>Simulated basement connections</span>
    </div>
    <div className="vr-basement-cases" aria-label="Basement scenarios">
     {basementDrills.map(drill=><button key={drill.id} className="vr-btn" type="button"
      aria-pressed={activeDrill?.id===drill.id} onClick={()=>loadDrill('B2',drill)}>{drill.label}</button>)}
    </div>
    <div className="vr-basement-outcome" data-route-status={selected?'available':'withheld'} aria-live="polite">
     <p>{activeDrill?.description??'Custom setup. Choose a drill to restore its conditions.'}</p>
     <strong>{selected?routeGate(selected).label:evaluation.outside?'Wearer outside':'No route available'}</strong>
    </div>
   </section>}
   <div className="vr-grid">
    <section className="vr-map-card" id="venue-map" aria-labelledby="vr-map-label">
     <div className="vr-map-head">
      <div><h2 id="vr-map-label">Building cutaway</h2><span>{model.subtitle??'Shenzhen Convention & Exhibition Center'}</span></div>
      <div className="vr-switch" aria-label="Map view">
       <button aria-pressed={!planMode} onClick={()=>{setView('3d');setPlaceMode(null);}} disabled={fallback}><Box size={15}/> 3D</button>
       <button aria-pressed={planMode} onClick={()=>setView('plan')}><MapIcon size={15}/> Floor plan</button>
      </div>
     </div>
     <div className="vr-floors" aria-label="Building floors">
      {floors.map(f=><button key={f.id} aria-pressed={f.id===floorId} onClick={()=>switchFloor(f.id)} title={f.label}>
       <b>{f.id}</b><span>{f.id==='B2'?'Plaza':f.id==='B1'?'Parking':f.id==='1F'?'Routes':f.id==='2F'?'Stairs':f.exercise?'Exercise':f.image?'Plan':'Overview'}</span>
      </button>)}
     </div>
     <div className="vr-quick" aria-hidden="true">
      <strong>{locationText}</strong>
      <span>{selected?<><ArrowRight size={15}/> {routeGate(selected).label}</>:guidance?.phase==='room'?'Go to doorway':'Guidance paused'}</span>
     </div>
     {guidance&&<div className="vr-room-actions">
      {door?.simulated&&<span className="vr-exercise-door">Simulated doorway</span>}
      <button className="vr-btn" onClick={()=>playVoice()}><Volume2 size={16}/> Preview mask voice</button>
      {guidance.handoff&&!walking&&<button className="vr-btn vr-handoff" onClick={reachHallway}><ArrowRight size={16}/> Simulate reaching hallway</button>}
     </div>}
     <div className="vr-map-frame">
      {!planMode&&<div className="vr-angle vr-switch" aria-label="Camera angle">
       <button onClick={()=>setAngle('orbit')} aria-pressed={angle==='orbit'}>Orbit</button>
       <button onClick={()=>setAngle('side')} aria-pressed={angle==='side'}>Side</button>
       <button onClick={()=>setAngle('top')} aria-pressed={angle==='top'}>Top</button>
      </div>}
      {planMode?<VenuePlan model={model} floor={floor} selected={selected} options={evaluation.options} closed={closed} fire={fire} fix={onMap}
       activeFloor={onMapFloor} displayRoutes={showCandidates} door={door} placeMode={placeMode} place={place} assets={assets}
       air={air} smoke={smoke} roomSOS={roomSOS} markers={markers} pick={inspectConnection} historical={historical}/>:
       <div className="vr-scene" ref={host}/>}
      <span className="vr-map-chip">{floor.id} · {floor.label}{floor.exercise?' · Exercise layout':''}</span>
      {!planMode&&<span className="vr-orbit">Drag to orbit · Scroll or pinch to zoom</span>}
      {placeMode&&<span className="vr-place-hint">Click the plan to place {placeMode==='fire'?'the fire':placeMode==='air'?'a mask reading':'the wearer'}</span>}
     </div>
     <div className="vr-map-tools">
      <label><input type="checkbox" checked={showReview} onChange={e=>setShowReview(e.target.checked)}/> Connection markers</label>
      <label><input type="checkbox" checked={allRoutes} onChange={e=>setAllRoutes(e.target.checked)}/> Candidate paths</label>
      {!planMode&&!isHouse&&<label><input type="checkbox" checked={showSmoke} onChange={e=>setShowSmoke(e.target.checked)}/> 3D smoke</label>}
      {!planMode&&<label><input type="checkbox" checked={stack} onChange={e=>setStack(e.target.checked)}/> <Layers size={14}/> Full route cutaway</label>}
      {!planMode&&!isHouse&&<label><input type="checkbox" checked={wholeBuilding} onChange={e=>setWholeBuilding(e.target.checked)}/> All storeys</label>}
      <a className="vr-btn vr-inspect-link" href="#vr-review-title">Route review</a>
      <button className="vr-btn" data-place="fire" aria-pressed={placeMode==='fire'} onClick={()=>startPlacement('fire')} disabled={floor.referenceOnly||!floor.band}><Flame size={15}/> Place fire</button>
      <button className="vr-btn" data-place="wearer" aria-pressed={placeMode==='wearer'} onClick={()=>startPlacement('wearer')} disabled={!floor.band}><MapPin size={15}/> Place wearer</button>
       {!isHouse&&<button className="vr-btn" data-place="air" aria-pressed={placeMode==='air'} onClick={()=>startPlacement('air')} disabled={!floor.band||readings.length>=24}>Place mask reading</button>}
     </div>
     <div className="vr-legend" aria-label="Map legend">
      <span><i className="vr-dot wearer"/> Wearer fix</span><span><i className="vr-dot fire"/> Placed fire</span>
      {!isHouse&&<><span><i className="vr-dot forecast"/> Modeled smoke</span><span><i className="vr-dot smoke"/> Mask evidence</span></>}
      <span><i className="vr-dot route"/> Selected path</span><span><i className="vr-dot alternate"/> Candidate</span>
      <span><i className="vr-dot review"/> Review marker</span>
      <span><i className="vr-dot blocked"/> Excluded connection</span>
     </div>
     {!isHouse&&<details className="vr-directory"><summary>Route directory · {model.routes.length} modeled paths</summary>
      <ul>{model.zones.filter(zone=>!zone.displayOnly).map(zone=><li key={zone.id}>
       <button onClick={()=>chooseOrigin(zone.id,true)}>{zone.floor} · {zone.label}</button>
       <span>{model.routes.filter(route=>route.zone===zone.id).map(route=>'Gate '+route.gate).join(' · ')}</span>
      </li>)}</ul>
     </details>}
     <p className="vr-floor-note">{floor.note}{!planMode&&stack&&displayedFixFloor&&floorId!==displayedFixFloor?' Select the wearer floor to see the complete cutaway.':''}{fallback?' The 2D plan is available on this device.':''}</p>
     <ConnectionReview edges={inspectable} edge={inspected} edits={edits} reviewMode={reviewMode} setReviewMode={setReviewMode}
      select={pickConnection} blocked={closedLinks.includes(selection)} blocker={blockers.get(selection)}
      toggle={()=>setClosedLinks(current=>current.includes(selection)?current.filter(id=>id!==selection):[...current,selection])}
      save={saveConnection} message={reviewMessage}/>
    </section>
    <aside className="vr-sidebar">
     <section className="vr-control">
      <div className="vr-section-title"><h2>Wearer location</h2><span className="vr-sos">SOS ACTIVE</span></div>
      <div className="vr-controls-row">
       <label>Starting position<select id="vr-origin" value={customFix?'map':origin} onChange={e=>chooseOrigin(e.target.value,true)}>
        {customFix&&<option value="map" disabled>Placed on the map</option>}
        {model.zones.filter(z=>!isHouse||!z.displayOnly).map(z=><option key={z.id} value={z.id}>{z.floor} · {z.label}</option>)}
       </select></label>
       <label>Reading quality<select id="vr-quality" value={fixMode} onChange={e=>chooseMode(e.target.value as FixMode)}>
        <option value="precise">Precise</option>{!isHouse&&<option value="boundary">Hall 3/4 boundary</option>}
        <option value="height">Conflicting height</option><option value="lost">Signal lost</option>
       </select></label>
      </div>
      <div className={'vr-position '+(location.state==='identified'?'':'uncertain')} aria-live="polite">
       <MapPin size={16}/>
       <div><strong data-test="location">{locationText}</strong>
        {location.state==='identified'&&fix?<small>Simulated X {fix.x} · Y {fix.y} · Z {fix.height} m ± {fix.heightError} m</small>:
         <small>{location.reason}{candidateLabels.length?' '+candidateLabels.join(' / '):''}</small>}
        {historyShown&&<small>Last known · {historyShown.floor} · X {historyShown.fix.x} · Y {historyShown.fix.y}</small>}
       </div>
      </div>
     </section>
     <section className="vr-control">
      <div className="vr-section-title"><h2>Fire scenario</h2>{fire&&<span className="vr-fixtag">{fire.source==='alarm'?'Alarm origin':fire.floor+' fire area'}</span>}</div>
      <label>Fire location<select id="vr-incident" value={incident} onChange={e=>chooseFire(e.target.value)}>
       {incident==='alarm'&&<option value="alarm">Automatic · building alarm</option>}
       {incident==='full-walk'&&<option value="full-walk">Timed smoke · west upper stairs</option>}
       <option value="clear">No placed fire</option>
       {presets.map(p=><option value={p.id} key={p.id}>{p.label}</option>)}
       <option value="inside">At the wearer position</option>
       {incident==='custom'&&<option value="custom">Custom · click on plan</option>}
      </select></label>
      {isHouse&&fire&&<div className="vr-slider"><label htmlFor="vr-growth">Scripted spread <b>+{elapsed} s</b></label>
       <input id="vr-growth" type="range" min="0" max="180" step="5" value={elapsed} onChange={e=>setElapsed(Number(e.target.value))}/>
      </div>}
      <details className="vr-gates"><summary>Gate availability{closed.length?' · '+closed.length+' closed':''}</summary>
       <div><button type="button" onClick={()=>setClosed(allGatesClosed?[]:mappedGates)}>{allGatesClosed?'Reopen mapped gates':'Close all mapped gates'}</button>{model.gates.map(g=><button key={g.id} aria-pressed={closed.includes(g.id)} disabled={!g.routeEvidence} title={g.label} onClick={()=>
        setClosed(v=>v.includes(g.id)?v.filter(id=>id!==g.id):[...v,g.id])}>{isHouse?g.label:'Gate '+g.id}{!g.routeEvidence?' · plan only':''}</button>)}</div>
      </details>
     </section>
     <section className="vr-control vr-result" aria-live="polite" data-engine={engine} data-phase={guidance?.phase??(selected?'route':'hold')}>
      <div className="vr-section-title"><h2>Route decision</h2><span className="vr-count">{guidance?'Room → hallway':evaluation.options.length+' candidate'+(evaluation.options.length===1?'':'s')}</span></div>
      <p className="vr-solver-status">{engine==='server'?'Calculated by server':engine==='offline'?'Offline simulation':engine==='fallback'?'Browser fallback · server unavailable':'Browser preview · awaiting server'}</p>
      <div className={'vr-route-call '+(selected||guidance?.phase==='room'?'':'withheld')} data-test="decision">
       {selected?<><div className="vr-suggestion"><ArrowRight size={18}/><strong>{routeGate(selected).label}</strong></div>
        {selected.landing&&<p>{selected.landing.retreat?'Return to ':'Continue to '}{selected.landing.floor} landing</p>}
        <p>{selected.door}{selected.legs.length>1?' · '+selected.legs[0].floor+' to 1F · Exercise stairs':''}</p>
        {selected.outside&&<p className="vr-outdoor-point">Continues to {selected.outside.name.toLowerCase()}</p>}</>:<>
        <strong>{guidance?.phase==='room'?'Go to the doorway':guidance?'Directions paused':evaluation.outside?'Wearer outside':'No route shown'}</strong><p>{evaluation.reason}</p></>}
      </div>
      {selected&&selected.legs.length>1&&<div className="vr-steps">
       {selected.legs.map((leg,i)=><button key={leg.floor} onClick={()=>switchFloor(leg.floor)} aria-pressed={floorId===leg.floor}>
        {i>0&&(model.floors.find(f=>f.id===leg.floor)!.z>model.floors.find(f=>f.id===selected.legs[i-1].floor)!.z?
         <ArrowUp size={13}/>:<ArrowDown size={13}/>)}<b>{leg.floor}</b> {leg.instruction}
       </button>)}
      </div>}
      {!!evaluation.options.length&&<ul className="vr-options" aria-label="Candidate route comparison">
       {evaluation.options.map(r=><li key={r.id} data-route={r.id} data-state={r.state}>
        <span><strong>{isHouse?routeGate(r).label:'Gate '+r.gate}</strong><small>{r.door}</small></span>
        {r.blocker?<button className={'vr-route-status vr-explain '+r.state} onClick={()=>inspectConnection(r.blocker!)}>
         {r.explanation} · {r.blockedOn}
        </button>:<span className={'vr-route-status '+r.state}>{selected?.id===r.id?'Selected':r.explanation||states[r.state]}</span>}
       </li>)}
      </ul>}
      {!guidance&&<button className="vr-btn vr-voice" onClick={()=>playVoice()}><Volume2 size={16}/> Preview mask voice</button>}
      <p className="vr-voice-copy">{voiceText}{voice&&<span role="status"> {voice}.</span>}</p>
     </section>
     {!isHouse&&<section className="vr-control vr-air" aria-labelledby="vr-air-heading">
      <div className="vr-section-title"><h2 id="vr-air-heading">Mask air readings</h2><span className="vr-count">Simulated</span></div>
      <p className="vr-air-summary" data-test="air-summary" aria-live="polite">
       {air.regions.length?('Mask evidence · '+[...new Set(air.regions.map(region=>region.floor))].join(', ')):
        air.observations.some(reading=>reading.state==='unlinked')?'VOC alert · unlinked to incident':
        air.observations.length?'No corroborated smoke signal':'No mask readings'}
      </p>
      <p className="vr-voice-copy">After fire identification, two nearby elevated TVOC readings can corroborate smoke along a modeled connection. Other elevated readings stay visible as VOC alerts.</p>
      <label>Reading to place<select value={airProfile} onChange={e=>setAirProfile(e.target.value as AirProfile)}>
       <option value="elevated">Elevated VOC</option><option value="background">Background air</option><option value="warming">Sensor warming up</option>
      </select></label>
      <div className="vr-air-actions">
       <button className="vr-btn" onClick={()=>loadSpreadDrill(westReadingTime)}>Load mask check</button>
       <button className="vr-btn" disabled={!readings.length} onClick={()=>{setReadings([]);setSpreadDrill(false);}}>Clear readings</button>
      </div>
      {!!air.observations.length&&<ul className="vr-air-list">
       {air.observations.map(reading=><li key={reading.id} data-air-state={reading.state}>
        <button type="button" onClick={()=>switchFloor(reading.floor)}>{reading.floor} · {reading.id}</button>
        <small>{reading.atSecond??0} s · TVOC {reading.tvoc} ppb · eCO₂ {reading.eco2} ppm</small>
        <small>{{background:'Background',elevated:'Elevated · waiting for another mask',warming:'Warming up · excluded','possible-smoke':'Elevated · supports modeled smoke',unlinked:'Elevated · unlinked to incident'}[reading.state]}</small>
       </li>)}
      </ul>}
     </section>}
    </aside>
   </div>
   <footer className="vr-footer">
    <p>Exercise prototype. Position and fire inputs are simulated. The engine searches the available connections for the shortest modeled exit route. {isHouse?'The IFC records support the model geometry. Walking centerlines and stair landings are exercise inputs.':'Basement and upper-floor connections include exercise geometry. Smoke uses exercise travel times along modeled connections and rises through stairs by default. Readings are simulated. The colors represent zones to avoid in the exercise.'} Vertical scale is exaggerated for readability.</p>
    <div><a href={isHouse?model.source:sources} target="_blank" rel="noreferrer">{isHouse?'Source IFC sample':'Published floor plans'}</a>{!isHouse&&<a href={model.personnel} target="_blank" rel="noreferrer">Personnel egress drawing</a>}
     {!offline&&<a href="/escape-model/examples">Other building examples</a>}
    </div>
   </footer>
  </div>
 </main>;
}
