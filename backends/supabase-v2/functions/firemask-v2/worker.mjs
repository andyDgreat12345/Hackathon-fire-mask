import {signRequest,sha256Hex,iso,stablePacketJson} from './protocol.mjs';
import {simulationPacket} from './simulation.mjs';
import {drainQueue} from './processor.mjs';
import {advanceLab} from './lab-worker.mjs';

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function simulateBatch(rpc,{projectUrl,fetcher=fetch,paceMs=1100,batchSize=8,wait=sleep}={}) {
  const run=await rpc('fm_pipeline_sim_claim');
  if(!run)return {sent:0};
  let sent=0,error=null;
  try{
    const credential=await rpc('fm_v2_credential',{p_key_id:'shenzhen-demo-ingest'});
    if(credential?.device_id!==run.device_id||credential.source_mode!=='synthetic_fixture') throw new Error('simulator_binding');
    for(let n=0;n<batchSize;n++){
      const packet=await rpc('fm_pipeline_sim_packet',{p_run:run.run_id,p_lease:run.lease_id,p_packet:simulationPacket(run)});
      if(!packet)break;
      const body=stablePacketJson(packet), target='/reports', keyId='shenzhen-demo-ingest';
      const signature=await signRequest(credential.secret,{method:'POST',target,keyId,body});
      const response=await fetcher(projectUrl+'/functions/v1/firemask-v2'+target,{method:'POST',body,
        redirect:'error',signal:AbortSignal.timeout(12000),headers:{'content-type':'application/json',
          'x-firemask-key-id':keyId,'x-firemask-signature':signature}});
      const receipt=await response.json();
      if(![202,409].includes(response.status)||receipt.status!==(response.status===202?'accepted':'duplicate')||
        receipt.source_mode!=='synthetic_fixture'||receipt.device_id!==packet.device_id||receipt.stream_id!==packet.stream_id||
        receipt.seq!==packet.seq||receipt.report_sha256!==await sha256Hex(body)||!iso(receipt.server_received_at)) throw new Error('simulator_upload_failed');
      sent++;run.next_seq=packet.seq+1;
      if(n+1<batchSize)await wait(paceMs);
    }
  }catch{error='simulator_delivery_failed';}
  finally{await rpc('fm_pipeline_sim_release',{p_run:run.run_id,p_lease:run.lease_id,p_error:error});}
  return {sent,error};
}
export function createWorker({rpc,projectUrl,fetcher=fetch,waitUntil=()=>{}}) {
  return async request=>{
    const token=request.headers.get('x-firemask-worker-token')??'';
    if(request.method!=='POST'||!/^[a-f0-9]{64}$/.test(token))return Response.json({error:'unauthorized'},{status:401});
    try{
      if(!await rpc('fm_pipeline_worker_auth',{p_token:token}))return Response.json({error:'unauthorized'},{status:401});
      waitUntil((async()=>{
        await drainQueue(rpc);
        await advanceLab(rpc);
        await simulateBatch(rpc,{projectUrl,fetcher});
        await drainQueue(rpc);
      })().catch(()=>console.error('pipeline_tick_failed')));
      return Response.json({status:'scheduled'});
    }catch{return Response.json({error:'worker_unavailable'},{status:503});}
  };
}
