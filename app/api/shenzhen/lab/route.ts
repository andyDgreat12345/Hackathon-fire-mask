import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '../../../chatgpt-auth';
import {FactoryCloudError,factoryCanWrite,factoryRequest,readBrowserBody,validateBrowserMutation} from '../../../../lib/factory-cloud';
export const dynamic='force-dynamic';
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}});
const fail=(e:unknown)=>e instanceof FactoryCloudError?json({error:e.code},e.status):json({error:'incident_lab_unavailable'},503);
export async function GET(request:Request){
 const user=await getChatGPTUser();if(!user)return json({error:'authentication_required'},401);
 try{
  const u=new URL(request.url),run=u.searchParams.get('run_id');
  if([...u.searchParams.keys()].some(k=>!['run_id','report'].includes(k))||['run_id','report'].some(k=>u.searchParams.getAll(k).length>1)||
   run!==null&&!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(run)||
   u.searchParams.has('report')&&(u.searchParams.get('report')!=='1'||!run))return json({error:'invalid_query'},400);
  if(u.searchParams.has('report'))return json(await factoryRequest(env,'/lab/report?run_id='+run));
  return json({...await factoryRequest(env,'/lab/snapshot'+(run?'?run_id='+run:'')) as object,can_write:factoryCanWrite(user,env)});
 }catch(e){return fail(e);}
}
export async function POST(request:Request){
 const user=await getChatGPTUser();if(!user)return json({error:'authentication_required'},401);
 if(!factoryCanWrite(user,env))return json({error:'operator_required'},403);
 try{
  validateBrowserMutation(request);const body=await readBrowserBody(request);
  const actor='site-'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(user.userId))),b=>b.toString(16).padStart(2,'0')).join('');
  if(body.action==='ack')return json(await factoryRequest(env,'/admin/lab/ack','POST',{
   case_id:body.case_id,operation_id:body.operation_id,note:body.note,actor}));
  if(!['start','stop'].includes(body.action as string))return json({error:'invalid_action'},400);
  return json(await factoryRequest(env,'/admin/lab/control','POST',{
   action:body.action,scenario:body.scenario,mask_count:body.mask_count,operation_id:body.operation_id,actor}));
 }catch(e){return fail(e);}
}
