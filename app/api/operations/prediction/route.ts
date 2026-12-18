import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '../../../chatgpt-auth';
import {factoryCanWrite,validateBrowserMutation,readBrowserBody} from '../../../../lib/factory-cloud';
import {readCatalog,saveOperation,digest} from '../../../../lib/operations/store.mjs';
import {predictSimulatedFloor,PredictionInputError} from '../../../../lib/operations/floor-prediction.mjs';
export const dynamic='force-dynamic';
const json=(d:unknown,s=200)=>Response.json(d,{status:s,headers:{'cache-control':'no-store'}});
export async function POST(request:Request){
 const user=await getChatGPTUser();if(!user)return json({error:'Sign in required'},401);if(!factoryCanWrite(user,env))return json({error:'Operator access required'},403);if(!env.DB)return json({error:'Database unavailable'},503);
 try{
  validateBrowserMutation(request);const p=await readBrowserBody(request);if(!['evaluate','record_sos'].includes(String(p.action)))throw new PredictionInputError('Choose evaluate or record_sos');
  const buildings=await readCatalog(env.DB,user.userId),b=buildings.find((b:{id:string})=>b.id===p.building_id);if(!b)throw new PredictionInputError('Select a registered building');
  const input=p.evidence as Record<string,unknown>,analysis=predictSimulatedFloor(b,input);
  if(p.action==='evaluate')return json({analysis,planning_prediction:b.planning_prediction});
  if(input.sos!==true)throw new PredictionInputError('An explicit simulated SOS is required');
  const hash=await digest(new TextEncoder().encode(JSON.stringify(input)));
  // Retry the immutable saved analysis, even if the original sample is now stale.
  // A changed payload must use a new operation ID.
  if(typeof p.id==='string'){
   const prior=await env.DB.prepare('select * from fm_ops_incidents where id=? and owner=?').bind(p.id,user.userId).first();
   if(prior){const context=JSON.parse(String(prior.context??'null')),saved=context?.building?.prediction;
    if(prior.building_id!==b.id||prior.source_mode!=='simulation'||saved?.input_sha256!==hash)return json({error:'Changed retry rejected'},409);
    return json({incident:prior,analysis:saved.analysis,duplicate:true});
   }
  }
  const floor=analysis.state==='estimated'?(analysis.candidate_labels.length?'Simulated candidate labels: '+analysis.candidate_labels.join(' / '):'Simulated storey indices: '+analysis.candidate_storeys.join(' / ')):'Unknown';
  const result=await saveOperation(env.DB,user.userId,{id:p.id,action:'create',building_id:b.id,title:'Simulated mask SOS · '+input.device_id,
   source_mode:'simulation',floor_text:floor,note:'Operator-generated simulation only. '+analysis.reason+' Input SHA-256: '+hash},new Set(buildings.map((b:{id:string})=>b.id)),
   {id:b.id,name:b.name,height_m:b.height_m,reported_storeys:b.levels,floor_labels:b.floor_labels,floor_profile:b.floor_profile,profile_uncertainty_m:b.profile_uncertainty_m,evidence:b.evidence,floor_model_operationally_approved:false,
    prediction:{input,analysis,input_sha256:hash},planning_prediction:b.planning_prediction});
  return json({...result,analysis});
 }catch(e){const error=e as {status?:number;message:string};return json({error:error.status?error.message:'Prediction unavailable'},error.status??503);}
}
