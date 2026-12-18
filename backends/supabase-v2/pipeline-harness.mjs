import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {createHandler} from './functions/firemask-v2/handler.mjs';
import {signRequest,PROFILE_ID,validateReport} from './functions/firemask-v2/protocol.mjs';
import {drainQueue} from './functions/firemask-v2/processor.mjs';
import {projectPipelineSnapshot} from './functions/firemask-v2/analysis.mjs';
import {simulationPacket} from './functions/firemask-v2/simulation.mjs';
import {simulateBatch,createWorker} from './functions/firemask-v2/worker.mjs';
const {PGlite}=await import(process.env.FIREMASK_PGLITE_MODULE??'@electric-sql/pglite');

export async function pipelineHarness({automatic=false}={}){
  const db=new PGlite(),base='https://abcdefghijklmnopqrst.supabase.co';
  const keys={'dashboard-read':'a'.repeat(64),'dashboard-admin':'b'.repeat(64),'shenzhen-demo-ingest':'c'.repeat(64)};
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create schema vault;create table vault.secrets(name text);create table vault.decrypted_secrets(name text,decrypted_secret text);');
  const dir=new URL('./migrations/',import.meta.url);
  for(const file of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync(new URL(file,dir),'utf8'));
  for(const [name,key] of Object.entries(keys)){
    await db.query('insert into vault.secrets values($1)',['firemask_v2_'+name]);
    await db.query('insert into vault.decrypted_secrets values($1,$2)',['firemask_v2_'+name,key]);
  }
  const metadata=await db.query("select proname,proargnames from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (proname like 'fm_pipeline_%' or proname like 'fm_v2_%')");
  const argumentsByName=Object.fromEntries(metadata.rows.map(r=>[r.proname,r.proargnames??[]]));
  const rpc=async(name,payload={})=>{
    assert.ok(Object.hasOwn(argumentsByName,name),'Unknown RPC '+name);
    const fields=argumentsByName[name],args=fields.map(f=>typeof payload[f]==='object'&&payload[f]!==null?JSON.stringify(payload[f]):payload[f]);
    const {rows}=await db.transaction(async tx=>{
      await tx.exec('set local role service_role');
      return tx.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as result',args);
    });
    return rows[0].result;
  };
  const handler=createHandler({projectUrl:base,serviceKey:'test-only-service-key-value',
    afterAccepted:automatic?()=>{void drainQueue(rpc).catch(error=>console.error(error.message));}:()=>{},
    fetcher:async(url,options)=>{
    return Response.json(await rpc(new URL(url).pathname.split('/').at(-1),JSON.parse(options.body)));
  }});
  const send=async(path,packet,key='shenzhen-demo-ingest')=>{
    const method=packet?'POST':'GET',body=packet?JSON.stringify(packet):'',timestamp=key.startsWith('dashboard-')?new Date().toISOString():'';
    const sig=await signRequest(keys[key],{method,target:path,keyId:key,timestamp,body});
    const response=await handler(new Request(base+'/functions/v1/firemask-v2'+path,{method,
      headers:{'content-type':'application/json','x-firemask-key-id':key,'x-firemask-time':timestamp,'x-firemask-signature':sig},...(packet?{body}:{})}));
    return {status:response.status,body:await response.json()};
  };
  const device={operation_id:'pipeline-register',actor:'test-operator',device_id:'SIM-SHENZHEN-01',label:'Cloud simulation',
    profile_id:PROFILE_ID,source_mode:'synthetic_fixture',issuer_id:'shenzhen-simulator',credential_id:'shenzhen-demo-ingest',
    ingest_enabled:true,capability_state:'documented',hardware_revision:null,firmware_version:'cloud-simulator-v1',
    enabled_channels:['tvoc_ppb','battery_percent'],position_enabled:true};
  assert.equal((await send('/admin/devices',device,'dashboard-admin')).status,201);
  await db.query('insert into public.fm_pipeline_devices(device_id,enabled) values($1,true)',[device.device_id]);
  // Only the isolated test clock is moved to avoid sleeping between fixtures.
  // Hosted verification exercises the original rate limit with paced real requests.
  const allowNext=()=>db.query("update public.fm_v2_devices set last_received_at=now()-interval '2 seconds' where device_id=$1",[device.device_id]);
  return {db,rpc,send,handler,base,keys,allowNext};
}

