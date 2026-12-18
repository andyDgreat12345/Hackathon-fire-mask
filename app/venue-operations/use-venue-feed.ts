'use client';
import {useEffect,useState} from 'react';
import type {CheckedRoute,Fire,Fix,Location,Point,SmokeMap,VoiceCue} from '../escape-model/venue/types';

export type Reading={id:string;measuredAt:string;receivedAt:string;fresh:boolean;latitude?:number;longitude?:number;fix:Fix|null;location:Location;
 air:{tvoc:number;eco2:number;state:string};sos:boolean;emergencyAlert?:'evacuate'|null;heading:number|null;
 guidance:{phase?:'route'|'doorway'|'stairs'|'exit'|'outdoor'|'blocked'|'unlocated'|'outside';route:CheckedRoute|null;alternatives?:CheckedRoute[];door:{floor:string;point:Point}|null;cue:VoiceCue;reason:string;gate:string|null}|null};
export type Feed={delivery?:'local-replay';sourceMode:'synthetic_fixture';generatedAt:string;producer?:'console'|'scheduled';sequence?:number|null;
 runId?:string|null;paused?:boolean;lastPacketAt?:string|null;readings:Reading[];
 assessment?:{state:'possible'|'air_anomaly'|'monitoring'|'panel_alarm'|'confirmed';probability:null;reporting:number;
  elevatedMasks:string[];affectedFloors:string[];corroboratingMasks:number};
 incident?:{id:string;openedAt:string}|null;
 status:'waiting'|'monitoring'|'elevated'|'corroborated';hazardFloor:string|null;smoke:SmokeMap;evidenceMasks:number;fire:Fire|null;evacuation?:{scope:'building';floorCount:number}|null;alarm:'investigating'|'located'|'conflict'|'monitoring'|null};

const routePalette:Record<string,string>={
 'FM-01':'#68ffcd','FM-02':'#78c9ff','FM-03':'#c7a5ff','FM-04':'#ffd18a','FM-05':'#8ce1a2',
};
export const maskRouteColor=(id:string|undefined)=>routePalette[id??'']??'#68ffcd';

export function maskGuidanceLabel(guidance:Reading['guidance']){
 if(!guidance)return 'Guidance paused';
 if(guidance.phase==='outside')return 'Outside position reported';
 if(guidance.phase==='unlocated')return 'Position unconfirmed';
 if(guidance.phase==='stairs')return guidance.cue.landing?'Stairs to '+guidance.cue.landing:'On the stairs';
 if(guidance.phase==='exit')return guidance.gate?'Exit via '+guidance.gate:'Exit approach';
 if(guidance.phase==='outdoor')return 'Continue to outdoor checkpoint';
 if(guidance.phase==='doorway'||guidance.cue.kind==='room')return guidance.gate?'Doorway, then '+guidance.gate:'Go to the doorway';
 return guidance.gate??'Route blocked';
}

export function useVenueFeed(enabled=true,endpoint="/api/venue/live",competitionReplay=false){
 const [feed,setFeed]=useState<Feed|null>(null);
 const [disconnected,setDisconnected]=useState(false);
 const [ageSeconds,setAgeSeconds]=useState<number|null>(null);
 const [clockOffsetMs,setClockOffsetMs]=useState(0);
 useEffect(()=>{
  if(!enabled)return;
  let active=true,controller:AbortController|undefined,timer:number|undefined;
  let timing:{age:number;received:number}|null=null;
  function updateAge(){
   if(timing&&active)setAgeSeconds(Math.floor(timing.age+(performance.now()-timing.received)/1000));
  }
  function accept(next:Feed){
   if(!active)return;
   const packetTime=next.lastPacketAt??next.readings[0]?.receivedAt;
   timing=packetTime?{age:Math.max(0,(Date.parse(next.generatedAt)-Date.parse(packetTime))/1000),received:performance.now()}:null;
   if(timing)updateAge();else setAgeSeconds(null);
   setClockOffsetMs(Date.parse(next.generatedAt)-Date.now());
   setFeed(next);
   setDisconnected(false);
  }
  async function poll(){
   if(!active||controller||document.visibilityState==='hidden')return;
   const request=new AbortController();
   controller=request;
   const timeout=window.setTimeout(()=>request.abort(),8500);
   try{
    const response=await fetch(endpoint,{cache:'no-store',signal:request.signal});
    if(!response.ok)throw Error('Feed unavailable');
    const next=await response.json() as Feed;
    if(!Array.isArray(next.readings)||next.sourceMode!=='synthetic_fixture'||!Number.isFinite(Date.parse(next.generatedAt)))throw Error('Invalid feed');
    accept(next);
   }catch{
    if(!active)return;
    if(competitionReplay){
     try{
      const {localScenario}=await import('../../judge/offline-scenario.mjs');
      accept(localScenario(Date.now()) as Feed);
     }catch{if(active)setDisconnected(true);}
    }else setDisconnected(true);
   }finally{
    controller=undefined;window.clearTimeout(timeout);
    if(active)timer=window.setTimeout(poll,3000);
   }
  }
  function refresh(){
   if(document.visibilityState!=='visible')return;
   window.clearTimeout(timer);
   void poll();
  }
  void poll();
  const clock=window.setInterval(updateAge,1000);
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('online',refresh);
  return ()=>{
   active=false;controller?.abort();window.clearTimeout(timer);window.clearInterval(clock);
   document.removeEventListener('visibilitychange',refresh);
   window.removeEventListener('online',refresh);
  };
 },[enabled,endpoint,competitionReplay]);
 const usableFeed=disconnected||feed?.paused||(ageSeconds!==null&&ageSeconds>32)?null:feed;
 return {feed,disconnected,ageSeconds,usableFeed,clockOffsetMs};
}
