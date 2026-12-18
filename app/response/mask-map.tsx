'use client';

import {useEffect,useState} from 'react';
import {Radio} from 'lucide-react';
import type {FactoryDevice} from '../factory-dashboard';
import {FACTORY_MASK_ID,selectFactoryMask} from './factory-mask';
import './response-display.css';
import './mask-map.css';

const SENSORS=[['eco2_ppm','Estimated CO₂','ppm'],['tvoc_ppb','TVOC','ppb']] as const;

function lastReport(value: string | null | undefined){
 const date=value ? new Date(value) : null;
 return date && Number.isFinite(date.getTime())
  ? new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'Asia/Shanghai'}).format(date)+' Shenzhen time'
  : 'No report yet';
}

export function MaskMap({initialDevice,initialError=false}:{initialDevice:FactoryDevice|null;initialError?:boolean}){
 const [device,setDevice]=useState(initialDevice);
 const [error,setError]=useState(initialError);
 useEffect(()=>{
  let pending:AbortController|null=null;
  async function refresh(){
   if(pending)return;
   const controller=new AbortController();
   pending=controller;
   const timeout=setTimeout(()=>controller.abort(),10000);
   try{
    const res=await fetch('/api/factory/snapshot',{cache:'no-store',signal:controller.signal});
    if(!res.ok)throw new Error('factory_snapshot_unavailable');
    setDevice(selectFactoryMask(await res.json()));
    setError(false);
   }catch{
    if(pending===controller)setError(true);
   }finally{
    clearTimeout(timeout);
    if(pending===controller)pending=null;
   }
  }
  const timer=setInterval(()=>void refresh(),20000);
  void refresh();
  return ()=>{clearInterval(timer);const controller=pending;pending=null;controller?.abort();};
 },[]);

 const recent=!error&&device?.connection.state==='recent';
 const status=error?'Feed unavailable':recent?'Receiving':device?.connection.state==='offline'?'Offline':device?.connection.state==='stale'?'Report overdue':'Awaiting report';
 return <main className="rw-page mask-map-page">
  <header className="rw-header">
   <div className="rw-heading"><strong>FIREMASK</strong><h1>Nanshan response</h1></div>
   <nav aria-label="Firemask pages"><a href="/response?area=nanshan" aria-current="page">Nanshan live mask</a><a href="/response?area=futian">Futian exercise</a><a href="/devices">Devices</a></nav>
  </header>
  <div className="mask-map-body">
   <figure className="mask-map-figure">
    <figcaption><h2>Shenzhen district map</h2><span><i aria-hidden="true"/> Reported district</span></figcaption>
    <img src="/shenzhen/nanshan-district-map.webp" alt="Shenzhen district map. Nanshan is highlighted west of Futian." width="1280" height="752"/>
    <div className="mask-map-credit"><a href="https://datav.aliyun.com/portal/school/atlas/area_selector" target="_blank" rel="noreferrer">Boundary data © Alibaba Cloud DataV</a></div>
   </figure>
   <aside className="mask-map-device" aria-label="Factory mask readings">
    <div className="mask-map-name"><h2>{device?.label??'Factory mask'}</h2><span>{FACTORY_MASK_ID}</span></div>
    <p className="rw-status" data-live={recent} role="status"><Radio size={17} aria-hidden="true"/><b>{status}</b></p>
    <dl className="mask-map-location"><dt>Reported district</dt><dd>Nanshan, Shenzhen</dd><dt>Location source</dt><dd>Manually reported · district only</dd></dl>
    <div className="mask-map-sensors">
     {SENSORS.map(([id,label,unit])=>{
      const channel=device?.channels.find(row=>row.channel===id);
      const value=recent&&channel?.state==='valid'&&typeof channel.value==='number'?channel.value.toLocaleString('en-US'):null;
      return <div key={id}><h3>{label}</h3><p>{value??'—'} {value!==null&&<small>{unit}</small>}</p></div>;
     })}
    </div>
    <p className="mask-map-time">Last report · {lastReport(device?.last_received_at)}</p>
    <a className="rw-button" href="/devices">View device and history</a>
   </aside>
  </div>
 </main>;
}
