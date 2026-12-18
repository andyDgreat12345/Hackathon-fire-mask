import {analyzeVenueFeed} from '../../../../lib/operations/venue-feed.mjs';
import {buildVenueReview} from '../../../../lib/operations/venue-review.mjs';
import {buildVenueSmokeNetwork} from '../../../../lib/operations/venue-smoke.mjs';
import venue from '../../../../public/models/escape/whole/venue.json';

const graph=buildVenueReview(venue);
const network=buildVenueSmokeNetwork(venue,graph);
const headers={
 'access-control-allow-origin':'*',
 'access-control-allow-methods':'GET, OPTIONS',
 'content-type':'application/json',
 'cache-control':'no-store',
 'x-content-type-options':'nosniff',
};
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers});
const finite=(n:unknown)=>typeof n==='number'&&Number.isFinite(n);
const iso=(s:unknown)=>typeof s==='string'&&Number.isFinite(Date.parse(s));

Deno.serve(async (request:Request)=>{
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(request.method!=='GET')return reply({error:'read_only'},405);
 const url=new URL(request.url);
 const mode=url.searchParams.get('mode')??'demo';
 if(!['demo','live'].includes(mode))return reply({error:'invalid_mode'},400);
 try{
  let key='';
  try{key=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')??'{}').default??'';}catch{}
  key ||= Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'';
  const rpc=mode==='live'?'fm_pipeline_venue_snapshot':'fm_conrad_demo_snapshot';
  const upstream=await fetch(Deno.env.get('SUPABASE_URL')+'/rest/v1/rpc/'+rpc,{
   method:'POST',headers:{apikey:key, authorization:'Bearer '+key,'content-type':'application/json'},body:'{}',
   signal:AbortSignal.timeout(7000),
  });
  if(!upstream.ok)return reply({error:'database_unavailable'},503);
  const row=await upstream.json();
  if(!iso(row.server_time)||!Array.isArray(row.reports)||row.reports.length>5||!['console','scheduled'].includes(row.producer))return reply({error:'invalid_demo_feed'},503);
  const reports=row.reports.map((r:any)=>{
   if(r.source_mode!=='synthetic_fixture'||!/^FM-0[1-5]$/.test(r.mask_id)||
    !iso(r.measured_at)||!iso(r.received_at)||
    (![r.x,r.y,r.height,r.height_error,r.radius,r.heading,r.tvoc,r.eco2].every(finite))||
    ![r.sensor_ready,r.sos,r.fix_valid].every(v=>typeof v==='boolean'))throw Error('invalid report');
   return {
    mask_id:r.mask_id,source_mode:'synthetic_fixture',measured_at:r.measured_at,received_at:r.received_at,
    x:r.x,y:r.y,height:r.height,height_error:r.height_error,radius:r.radius,heading:r.heading,tvoc:r.tvoc,eco2:r.eco2,
    ...(finite(r.longitude)&&finite(r.latitude)?{longitude:r.longitude,latitude:r.latitude}:{}),
    sensor_ready:r.sensor_ready,sos:r.sos,fix_valid:r.fix_valid,
   };
  });
  if(new Set(reports.map(r=>r.mask_id)).size!==reports.length)throw Error('duplicate report');
  const allowed=new Set(venue.zones.filter(z=>z.kind!=='outside'&&!z.displayOnly).flatMap(z=>[z.id+'/smoke',z.id+'/heat']));
  const events=(input:any)=>Array.isArray(input)?input.slice(0,128).filter(e=>allowed.has(e.address)&&iso(e.observed_at)&&['alarm','trouble'].includes(e.state)).map(e=>({address:e.address,observed_at:e.observed_at,state:e.state})):[];
  const incident=row.incident&&typeof row.incident.id==='string'&&iso(row.incident.opened_at)?
   {id:row.incident.id,opened_at:row.incident.opened_at,alarm_events:events(row.incident.alarm_events)}:null;
  const analysis=analyzeVenueFeed(venue,graph,reports,Date.parse(row.server_time),{
   alarmEvents:incident?.alarm_events??events(row.alarm_events),incident,network,
  });
  return reply({...analysis,producer:row.producer,sequence:Number.isSafeInteger(row.sequence)?row.sequence:null,
   paused:row.paused===true,lastPacketAt:iso(row.last_packet_at)?row.last_packet_at:null,
   demoMode:mode, database:'Supabase',sourceMode:'synthetic_fixture'});
 }catch(error){console.error('Conrad demo read failed',error instanceof Error?error.message:'unknown');return reply({error:'feed_unavailable'},503);}
});
