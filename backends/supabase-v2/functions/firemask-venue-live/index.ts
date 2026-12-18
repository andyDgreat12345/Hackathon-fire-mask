import {databaseClient} from '../firemask-v2/database.mjs';
import {readBoundedText} from '../firemask-v2/handler.mjs';
import {iso,secretValid,verifyRequest} from '../firemask-v2/protocol.mjs';
import {parseVenueBatch} from './packets.mjs';

const headers={'cache-control':'no-store','x-content-type-options':'nosniff'};
const reply=(status:number,value:unknown)=>Response.json(value,{status,headers});
let key='';
try{key=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')??'{}').default??'';}catch{}
const projectUrl=Deno.env.get('SUPABASE_URL')??'';
const rpc=databaseClient(projectUrl,key||Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'');

Deno.serve(async(request:Request)=>{
 const url=new URL(request.url);
 const target=url.pathname.replace(/^\/(?:functions\/v1\/)?firemask-venue-live(?=\/)/,'');
 const write=['/venue/packets','/venue/release','/venue/control'].includes(target);
 if(url.search||(!write&&target!=='/venue/live')||request.method!==(write?'POST':'GET'))
  return reply(404,{error:'not_found'});
 const keyId=request.headers.get('x-firemask-key-id')??'';
 const timestamp=request.headers.get('x-firemask-time')??'';
 const signature=request.headers.get('x-firemask-signature')??'';
 if(keyId!==(write?'dashboard-admin':'dashboard-read')||!iso(timestamp)||Math.abs(Date.now()-Date.parse(timestamp))>60000||
  !/^[0-9a-f]{64}$/.test(signature))return reply(401,{error:'invalid_credential'});
 let body='';
 if(write){
  if(!request.headers.get('content-type')?.startsWith('application/json'))return reply(415,{error:'json_required'});
  try{body=await readBoundedText(request.body,8192);}catch{return reply(413,{error:'body_limit'});}
 }
 try{
  const credential=await rpc('fm_v2_credential',{p_key_id:keyId});
  if(!secretValid(credential?.secret)||!await verifyRequest(credential.secret,{method:request.method,target,keyId,timestamp,body},signature))
   return reply(401,{error:'invalid_credential'});
  if(!write)return reply(200,await rpc('fm_pipeline_venue_snapshot'));
  if(target==='/venue/release'){
   const result=await rpc('fm_pipeline_venue_release');
   return reply(result.status==='rejected'?409:200,result);
  }
  if(target==='/venue/control'){
   let payload;try{payload=JSON.parse(body);}catch{return reply(422,{error:'invalid_control'});}
   if(payload?.action==='all_clear'){
    if(!/^[0-9a-f-]{36}$/.test(payload.incident_id??'')||
     typeof payload.note!=='string'||payload.note.trim().length<8||payload.note.length>240)
     return reply(422,{error:'invalid_clearance'});
    const result=await rpc('fm_pipeline_venue_all_clear',{p_incident:payload.incident_id,p_note:payload.note.trim()});
    return reply(result.status==='rejected'?409:200,result);
   }
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(payload?.run_id??'')||
    !['pause','release'].includes(payload?.action))return reply(422,{error:'invalid_control'});
   const result=await rpc('fm_pipeline_venue_control',{p_run:payload.run_id,p_action:payload.action});
   return reply(result.status==='rejected'?409:200,result);
  }
  let payload;
  try{payload=parseVenueBatch(JSON.parse(body));}catch{return reply(422,{error:'invalid_packets'});}
  if(!payload)return reply(422,{error:'invalid_packets'});
  const receipt=await rpc('fm_pipeline_venue_receive',{p_request:payload});
  return reply(receipt.status==='rejected'?409:receipt.status==='accepted'?201:200,receipt);
 }catch{return reply(503,{error:'feed_unavailable'});}
});
