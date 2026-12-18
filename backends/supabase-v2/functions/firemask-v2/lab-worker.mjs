import {analyzeJob} from './analysis.mjs';
import {validateReport,stablePacketJson} from './protocol.mjs';
import {labFrame} from './lab-simulation.mjs';
import {fuseLabEvidence} from './lab-fusion.mjs';
import {scorePagedLab} from './lab-paged-score.mjs';
import {verifyLabAuthentication} from './lab-auth.mjs';
import {labSigningKeys,signLabFrame,authenticationFault} from './lab-signing.mjs';
export async function drainLab(rpc,runId,{rounds=16}={}){
  let done=0;
  for(let n=0;n<rounds;n++){
    const batch=await rpc('fm_pipeline_lab_jobs',{p_run:runId});if(!batch)break;
    const results=await Promise.all(batch.jobs.map(async job=>{
      try{
        const result=analyzeJob({input:job.input,history:job.history,profiles:batch.profiles,previous:null,freshness_seconds:15});
        const authentication=await verifyLabAuthentication(job.input,job.sources,job.challenge,batch.credentials);
        result.authentication=authentication;result.raw_sos=result.sos;result.sos=result.sos&&authentication.mask.valid;
        const fusion=fuseLabEvidence(result,job.sources,job.previous_fusion,batch.profiles,{challenge:job.challenge,authentication,building_observer:job.building_observer});
        return {input_id:job.input.input_id,lease_id:job.lease_id,result,fusion};
      }catch{return {input_id:job.input.input_id,lease_id:job.lease_id,result:null,fusion:null};}
    }));
    done+=await rpc('fm_pipeline_lab_finish',{p_results:results});
  }
  return done;
}
export async function advanceLab(rpc,{ticks=3,paceMs=1600,wait=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now}={}){
  const run=await rpc('fm_pipeline_lab_claim');if(!run)return {ticks:0,analyzed:0};
  let advanced=0,analyzed=0,error=null;
  try{
    const keys=await labSigningKeys(rpc,run);
    if(run.scenario==='device_auth'){
      const revoked=keys.find(k=>k.role==='mask'&&k.subject_id==='LAB-40');
      if(revoked&&!revoked.revoked_at)await rpc('fm_pipeline_lab_revoke_key',{p_run:run.run_id,p_lease:run.lease_id,p_key:revoked.key_id,p_reason:'Explicit exercise: revoked mask credential'});
    }
    analyzed+=await drainLab(rpc,run.run_id);
    for(let i=0;i<ticks&&run.next_tick<24;i++){
      const online=labFrame(run,now()).filter(f=>f.link_up).map(f=>f.packet.device_id);
      const challenges=await rpc('fm_pipeline_lab_challenges',{p_run:run.run_id,p_lease:run.lease_id,p_tick:run.next_tick,p_devices:online});
      // The building fixture publishes through a different, parameter-limited DB path.
      // It reads no packet, device range, model or answer-key values.
      const observationTime=await rpc('fm_pipeline_lab_building_tick',{p_run:run.run_id,p_lease:run.lease_id,p_tick:run.next_tick});
      const frames=labFrame(run,new Date(observationTime).getTime(),challenges);
      const batch=await Promise.all(frames.map(async frame=>{
        const valid=validateReport(frame.packet,now());if(!valid.ok)throw new Error('invalid_simulation_'+valid.reason);
        const signed=authenticationFault(await signLabFrame(frame,keys,challenges.find(c=>c.device_id===frame.packet.device_id)),run,keys);
        return {device_id:signed.packet.device_id,raw_body:signed.raw_body,link_up:signed.link_up,sources:signed.sources};
      }));
      const next=await rpc('fm_pipeline_lab_stage',{p_run:run.run_id,p_lease:run.lease_id,p_tick:run.next_tick,p_batch:batch});
      run.next_tick=next.next_tick;advanced++;
      analyzed+=await drainLab(rpc,run.run_id);
      if(i+1<ticks&&run.next_tick<24)await wait(paceMs);
    }
    if(run.next_tick===24){
      await rpc('fm_pipeline_lab_save_score',{p_run:run.run_id,p_lease:run.lease_id,p_score:await scorePagedLab(rpc,run.run_id)});
    }
  }catch(e){error='lab_tick_failed';console.error(error,e?.message);}
  finally{await rpc('fm_pipeline_lab_release',{p_run:run.run_id,p_lease:run.lease_id,p_error:error});}
  return {ticks:advanced,analyzed,error};
}
