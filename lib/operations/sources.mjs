import saved from './data/public-sources.json' with {type:'json'};
import {FEED_URLS,parseStation,parseWarnings,parseFutianForecast,parseEonet} from './public-feed-parsers.mjs';
import {digest} from './store.mjs';
const parsers={station:parseStation,warnings:parseWarnings,forecast:parseFutianForecast,eonet:parseEonet};
const inFlight=new Map();
export async function refreshSource(db,id,{fetcher=fetch,now=Date.now()}={}){
 if(inFlight.has(id))return inFlight.get(id);
 const task=(async()=>{
  const prior=await db.prepare('select * from fm_ops_source_snapshots where source_id=?').bind(id).first();
  if(prior&&now-Date.parse(prior.fetched_at)<300000)return {record:JSON.parse(prior.payload),transport:'cached'};
  try{
   const response=await fetcher(FEED_URLS[id],{redirect:'error',signal:AbortSignal.timeout(6500),headers:{accept:id==='eonet'?'application/json':'text/plain'}});
   if(!response.ok||response.redirected)throw Error('source_http_error');
   const reader=response.body?.getReader();if(!reader)throw Error('empty_source');let size=0;const parts=[];
   try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>262144){await reader.cancel();throw Error('source_limit');}parts.push(value);}}finally{reader.releaseLock();}
   const all=new Uint8Array(size);let at=0;for(const p of parts){all.set(p,at);at+=p.length;}
   const data=parsers[id](new TextDecoder('utf-8',{fatal:true}).decode(all));
   const sourceTime=data.observed_at??data.issued_at??data.cache_generated_at;if(sourceTime&&Date.parse(sourceTime)>now+300000)throw Error('source_clock_future');
   const record={...saved.sources.find(s=>s.id===id),fetched_at:new Date(now).toISOString(),data,response_sha256:await digest(all),snapshot_mode:'public_https_fetch'};
   await db.prepare('insert into fm_ops_source_snapshots values(?,?,?,?,?) on conflict(source_id) do update set fetched_at=excluded.fetched_at,observed_at=excluded.observed_at,payload=excluded.payload,digest=excluded.digest where (excluded.observed_at is not null and (fm_ops_source_snapshots.observed_at is null or excluded.observed_at>=fm_ops_source_snapshots.observed_at)) or (excluded.observed_at is null and fm_ops_source_snapshots.observed_at is null and excluded.fetched_at>=fm_ops_source_snapshots.fetched_at)')
    .bind(id,record.fetched_at,data.observed_at??data.issued_at??data.cache_generated_at??null,JSON.stringify(record),record.response_sha256).run();
   const stored=await db.prepare('select payload from fm_ops_source_snapshots where source_id=?').bind(id).first();
   const kept=JSON.parse(stored.payload);return {record:kept,transport:kept.response_sha256===record.response_sha256?'live':'cached_older_response_rejected'};
  }catch{
   return {record:prior?JSON.parse(prior.payload):saved.sources.find(s=>s.id===id),transport:prior?'cached_after_error':'bundled_snapshot',fetch_failed:true};
  }
 })();inFlight.set(id,task);try{return await task;}finally{inFlight.delete(id);}
}
export async function readSources(db,deps={}){
 const now=deps.now??Date.now();const sources=await Promise.all(Object.keys(FEED_URLS).map(async id=>{
  const value=await refreshSource(db,id,deps),r=value.record;
  const observed=r.data.observed_at??r.data.issued_at??r.data.cache_generated_at??r.fetched_at;
  const age=now-Date.parse(observed),max=id==='warnings'?1800000:id==='forecast'?86400000:id==='eonet'?3600000:5400000;
  return {...r,transport:value.transport,fetch_failed:!!value.fetch_failed,age_seconds:Math.max(0,Math.floor(age/1000)),
   freshness:!Number.isFinite(age)?'unknown':age< -300000?'future':age>max?'stale':'fresh',
   source_time:observed,refresh_interval_seconds:300};
 }));
 return {sources,server_time:new Date(now).toISOString(),agency_integration:{status:'not_connected',name:'Shenzhen 119',message:'Public government context is connected; dispatch records require an authorized data-sharing agreement.'}};
}
