import {env} from 'cloudflare:workers';
import {z} from 'zod';
import {getChatGPTUser} from '../../../chatgpt-auth';
import {FactoryCloudError,factoryCanWrite,factoryRequest,readBrowserBody,validateBrowserMutation} from '../../../../lib/factory-cloud';
import {parseVenueBatch} from '../../../../backends/supabase-v2/functions/firemask-venue-live/packets.mjs';

export const dynamic='force-dynamic';
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}});

export async function POST(request:Request){
 const user=await getChatGPTUser();
 if(!user)return json({error:'sign_in_required'},401);
 if(!factoryCanWrite(user,env))return json({error:'operator_required'},403);
 try{
  validateBrowserMutation(request);
  const body=await readBrowserBody(request);
  if(body.action==='all_clear'){
   const clearance=z.object({incident_id:z.string().uuid(),note:z.string().trim().min(8).max(240)}).safeParse(body);
   if(!clearance.success)return json({error:'invalid_clearance'},422);
   return json(await factoryRequest(env,'/venue/control','POST',{action:'all_clear',...clearance.data}));
  }
  if(body.action==='pause'||body.action==='release'){
   if(typeof body.run_id!=='string'||!z.string().uuid().safeParse(body.run_id).success)return json({error:'run_required'},422);
   return json(await factoryRequest(env,'/venue/control','POST',{action:body.action,run_id:body.run_id}));
  }
  // Older console tabs can still send VOC evidence. A room they selected does
  // not supply independent detector evidence.
  const {air_alarm_room:legacyAirRoom,...wireBody}=body;
  const batch=parseVenueBatch(wireBody);
  if(!batch)return json({error:'invalid_packets'},422);
  if(legacyAirRoom!==undefined&&batch.alarm_events?.length)return json({error:'invalid_alarm_room'},422);
  return json(await factoryRequest(env,'/venue/packets','POST',batch));
 }catch(error){
  return error instanceof FactoryCloudError?json({error:error.code},error.status):json({error:'send_failed'},503);
 }
}
