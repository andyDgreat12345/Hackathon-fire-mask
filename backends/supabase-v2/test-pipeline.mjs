import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {test} from 'node:test';
import {createHandler} from './functions/firemask-v2/handler.mjs';
import {signRequest,PROFILE_ID,validateReport} from './functions/firemask-v2/protocol.mjs';
import {drainQueue} from './functions/firemask-v2/processor.mjs';
import {analyzeJob,projectPipelineSnapshot} from './functions/firemask-v2/analysis.mjs';
import {simulationPacket} from './functions/firemask-v2/simulation.mjs';
import {simulateBatch,createWorker} from './functions/firemask-v2/worker.mjs';
const {PGlite}=await import(process.env.FIREMASK_PGLITE_MODULE??'@electric-sql/pglite');

import {pipelineHarness} from './pipeline-harness.mjs';

test('signed ingest -> durable queue -> floor results -> dropout SOS -> retry -> recovery and acknowledgement',async()=>{
  const h=await pipelineHarness();
  try{
    const run={device_id:'SIM-SHENZHEN-01',stream_id:'pipeline-test',scenario:'dropout',next_seq:1};
    let sos;
    for(let seq=1;seq<=24;seq++){
      run.next_seq=seq;const packet=simulationPacket(run);
      assert.deepEqual(validateReport(packet),{ok:true});
      await h.allowNext();assert.equal((await h.send('/reports',packet)).status,202);
      const first=await h.rpc('fm_pipeline_claim');
      assert.ok(first);assert.equal(await h.rpc('fm_pipeline_claim'),null,'An in-flight stream is not processed twice');
      // Recover an abandoned lease through the same production processor.
      await h.db.query("update public.fm_pipeline_jobs set lease_until=now()-interval '1 second' where input_id=$1",[first.job.input_id]);
      assert.equal((await drainQueue(h.rpc)).done,1);
      assert.equal(await h.rpc('fm_pipeline_finish',{p_input_id:first.job.input_id,p_lease:first.job.lease_id,p_result:{}}),false);
      const state=await h.rpc('fm_pipeline_snapshot');
      const result=state.devices[0].result;
      assert.equal(result.seq,seq);
      if(seq===8){assert.equal(result.current.building_id,'tower-b');assert.ok(result.current.estimate.floors.includes('8'));}
      if(seq===14){
        sos=packet;assert.equal(result.current.estimate.state,'unknown');
        assert.ok(result.last_known.floors.includes('8'));
        assert.equal(state.cases.length,1);assert.equal(state.cases[0].analysis.sos,true);
        assert.deepEqual(state.cases[0].analysis.current.estimate.floors,[]);
        assert.equal((await h.send('/reports',packet)).status,409);
        assert.equal((await h.send('/reports',{...packet,firmware_version:'changed'})).status,422);
      }
      if(seq===24)assert.ok(result.current.estimate.floors.includes('8'),'Location recovers automatically');
    }
    const state=await h.rpc('fm_pipeline_snapshot');
    assert.equal(state.queue.done,24);assert.equal(state.cases.length,1);
    const aged=projectPipelineSnapshot(state,Date.now()+60000);
    assert.equal(aged.devices[0].result.current.estimate.state,'unknown');
    assert.equal(aged.devices[0].result.current.building_id,null);
    assert.equal(aged.devices[0].result.current.baseline.state,'unknown');
    assert.equal(state.devices[0].result.current.building_id,'tower-b','Projection does not mutate saved evidence');
    assert.ok(aged.devices[0].result.last_known.floors.includes('8'));
    const ack=await h.send('/admin/evacuation/ack',{case_id:state.cases[0].id,actor:'test-operator'},'dashboard-admin');
    assert.equal(ack.status,200);assert.equal(ack.body.case.acknowledged_by,'test-operator');
    assert.equal((await h.rpc('fm_pipeline_snapshot')).cases[0].acknowledged_by,'test-operator');
    // SOS-time evidence stays unchanged after a later fix returns.
    assert.deepEqual((await h.rpc('fm_pipeline_snapshot')).cases[0].analysis.current.estimate.floors,[]);
    assert.equal((await h.send('/reports',sos)).status,409);
    for(const role of ['anon','authenticated']){
      const {rows}=await h.db.query("select has_table_privilege($1,'public.fm_pipeline_inputs','select') as inputs,has_function_privilege($1,'public.fm_pipeline_snapshot()','execute') as snapshot",[role]);
      assert.deepEqual(rows[0],{inputs:false,snapshot:false});
    }
  }finally{await h.db.close();}
});

test('missing references, wrong altitude datum, uncertain towers and stale samples abstain instead of inventing floors',async()=>{
  const h=await pipelineHarness();
  try{
    const {rows:profiles}=await h.db.query('select * from public.fm_pipeline_profiles');
    const run={device_id:'SIM-SHENZHEN-01',stream_id:'evidence-test',scenario:'clear',next_seq:8};
    for(const [change,reason] of [
      [{horizontal_uncertainty_m:null},'Horizontal uncertainty missing'],
      [{reference_id:null},'Entrance reference missing or mismatched'],
      [{reference_id:'wrong-entry'},'Entrance reference missing or mismatched'],
      [{altitude_datum:'mean_sea_level_m'},'Entrance-relative height required'],
    ]){
      const packet=simulationPacket(run);Object.assign(packet.position,change);
      const result=analyzeJob({input:{packet,received_at:packet.sample_time},history:[packet],profiles,previous:null});
      assert.equal(result.current.estimate.state,'unknown');assert.equal(result.current.estimate.reason,reason);
    }
    const ambiguous=simulationPacket({...run,scenario:'ambiguous',next_seq:11});
    const uncertain=analyzeJob({input:{packet:ambiguous,received_at:ambiguous.sample_time},history:[ambiguous],profiles,previous:null});
    assert.equal(uncertain.current.candidates.length,2);assert.equal(uncertain.current.estimate.state,'unknown');
    const old=simulationPacket(run,Date.now()-60000);
    const stale=analyzeJob({input:{packet:old,received_at:new Date().toISOString()},history:[old],profiles,previous:null});
    assert.equal(stale.current.estimate.reason,'Sample arrived stale');assert.equal(stale.current.building_id,null);
    assert.deepEqual(validateReport({...old,position:{...old.position,horizontal_uncertainty_m:-1}}),{ok:false,reason:'invalid_horizontal_uncertainty'});
  }finally{await h.db.close();}
});

test('late no-GPS priority SOS cannot overwrite newer state or acquire future floor evidence',async()=>{
  const h=await pipelineHarness();
  try{
    const run={device_id:'SIM-SHENZHEN-01',stream_id:'late-stream',scenario:'clear',next_seq:4};
    const newer=simulationPacket(run);await h.allowNext();assert.equal((await h.send('/reports',newer)).status,202);
    await drainQueue(h.rpc);
    const old=simulationPacket({...run,scenario:'dropout',next_seq:14},Date.now()-2000);
    old.seq=3;old.observations=[];
    assert.equal((await h.send('/sos',old)).status,202);
    assert.equal((await h.send('/sos',old)).status,409);
    await drainQueue(h.rpc);
    const snapshot=await h.rpc('fm_pipeline_snapshot');
    assert.equal(snapshot.devices[0].seq,4);
    assert.equal(snapshot.cases.length,1);assert.equal(snapshot.cases[0].analysis.last_known,null);
    assert.equal(snapshot.cases[0].analysis.current.estimate.state,'unknown');
    assert.equal(snapshot.queue.done,2);
  }finally{await h.db.close();}
});

test('server simulator persists progress, completes without a browser and stops on operator request',async()=>{
  const h=await pipelineHarness();
  try{
    const start=await h.send('/admin/pipeline/control',{action:'start',scenario:'clear',actor:'test-operator'},'dashboard-admin');
    assert.equal(start.status,200);
    let calls=0;
    const fetcher=async(url,options)=>{calls++;await h.allowNext();return h.handler(new Request(url,options));};
    for(let i=0;i<3;i++)await simulateBatch(h.rpc,{projectUrl:h.base,fetcher,wait:async()=>{}});
    await drainQueue(h.rpc);
    const state=await h.rpc('fm_pipeline_snapshot');
    assert.equal(state.run.status,'completed');assert.equal(state.run.next_seq,22);
    assert.equal(state.queue.done,21);assert.equal(state.cases.length,1);assert.equal(calls,21);
    await h.send('/admin/pipeline/control',{action:'start',scenario:'dropout',actor:'test-operator'},'dashboard-admin');
    const leased=await h.rpc('fm_pipeline_sim_claim');assert.ok(leased);
    assert.equal(await h.rpc('fm_pipeline_sim_claim'),null);
    await h.send('/admin/pipeline/control',{action:'stop',scenario:'dropout',actor:'test-operator'},'dashboard-admin');
    assert.equal(await h.rpc('fm_pipeline_sim_packet',{p_run:leased.run_id,p_lease:leased.lease_id,p_packet:simulationPacket(leased)}),null);
    assert.equal((await h.rpc('fm_pipeline_snapshot')).run.status,'stopped');
    const worker=createWorker({rpc:h.rpc,projectUrl:h.base});
    assert.equal((await worker(new Request(h.base,{method:'POST'}))).status,401);
    assert.equal((await worker(new Request(h.base,{method:'POST',headers:{'x-firemask-worker-token':'d'.repeat(64)}}))).status,401);
  }finally{await h.db.close();}
});
