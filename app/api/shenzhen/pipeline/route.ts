import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '../../../chatgpt-auth';
import {FactoryCloudError,factoryCanWrite,factoryRequest,readBrowserBody,validateBrowserMutation} from '../../../../lib/factory-cloud';
import {projectPipelineSnapshot} from '../../../../backends/supabase-v2/functions/firemask-v2/projection.mjs';

export const dynamic='force-dynamic';
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}});
const failure=(error:unknown)=>error instanceof FactoryCloudError?json({error:error.code},error.status):json({error:'pipeline_unavailable'},503);
export async function GET(){
  const user=await getChatGPTUser();
  if(!user)return json({error:'authentication_required'},401);
  try{
    const raw=await factoryRequest(env,'/pipeline/snapshot');
    return json({...projectPipelineSnapshot(raw),can_write:factoryCanWrite(user,env)});
  }catch(error){return failure(error);}
}
export async function POST(request:Request){
  const user=await getChatGPTUser();
  if(!user)return json({error:'authentication_required'},401);
  if(!factoryCanWrite(user,env))return json({error:'operator_required'},403);
  try{
    validateBrowserMutation(request);
    const body=await readBrowserBody(request);
    const actor='site-'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(user.userId))),b=>b.toString(16).padStart(2,'0')).join('');
    if(['resolve','reopen'].includes(body.action as string)){
      return json(await factoryRequest(env,'/admin/pipeline/case-action','POST',{
        action:body.action,case_id:body.case_id,operation_id:body.operation_id,
        outcome:body.action==='resolve'?body.outcome:null,note:body.note,actor
      }));
    }
    if(body.action==='ack'&&typeof body.case_id==='string'&&/^\d{1,18}$/.test(body.case_id)){
      return json(await factoryRequest(env,'/admin/evacuation/ack','POST',{case_id:body.case_id,actor}));
    }
    if(!['start','stop'].includes(body.action as string)||!['clear','dropout','ambiguous','quality'].includes(body.scenario as string))return json({error:'invalid_control'},400);
    return json(await factoryRequest(env,'/admin/pipeline/control','POST',{action:body.action,scenario:body.scenario,actor}));
  }catch(error){return failure(error);}
}
