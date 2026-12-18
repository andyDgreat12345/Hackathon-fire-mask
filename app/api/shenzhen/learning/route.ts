import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '../../../chatgpt-auth';
import {FactoryCloudError,factoryCanWrite,factoryRequest,readBrowserBody,validateBrowserMutation} from '../../../../lib/factory-cloud';
export const dynamic='force-dynamic';
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}});
const fail=(e:unknown)=>e instanceof FactoryCloudError?json({error:e.code},e.status):json({error:'learning_unavailable'},503);
export async function GET(request:Request){
 const user=await getChatGPTUser();if(!user)return json({error:'authentication_required'},401);
 try{
  const url=new URL(request.url);
  if(url.searchParams.get('export')==='1'){
   if([...url.searchParams.keys()].some(k=>!['export','after','as_of'].includes(k))||['export','after','as_of'].some(k=>url.searchParams.getAll(k).length>1))return json({error:'invalid_query'},400);
   const after=url.searchParams.get('after')??'0',asOf=url.searchParams.get('as_of');
   if(!/^\d{1,18}$/.test(after)||asOf!==null&&!/^\d{1,18}$/.test(asOf))return json({error:'invalid_cursor'},400);
   return json(await factoryRequest(env,`/learning/export?after=${after}&limit=100${asOf!==null?'&as_of='+asOf:''}`));
  }
  if(url.search)return json({error:'invalid_query'},400);
  return json({...await factoryRequest(env,'/learning/snapshot') as object,can_write:factoryCanWrite(user,env)});
 }catch(e){return fail(e);}
}
export async function POST(request:Request){
 const user=await getChatGPTUser();if(!user)return json({error:'authentication_required'},401);
 if(!factoryCanWrite(user,env))return json({error:'operator_required'},403);
 try{
  validateBrowserMutation(request);const body=await readBrowserBody(request);
  const actor='site-'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(user.userId))),b=>b.toString(16).padStart(2,'0')).join('');
  return json(await factoryRequest(env,'/admin/learning/review','POST',{
   input_id:body.input_id,operation_id:body.operation_id,label:body.label,note:body.note,
   reference:body.reference,hardware_revision:body.hardware_revision,training_approved:body.training_approved,
   origin:'site_operator',actor,
  }));
 }catch(e){return fail(e);}
}
