import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {signRequest,stablePacketJson} from '../../backends/supabase-v2/functions/firemask-v2/protocol.mjs';
import {simulationPacket} from '../../backends/supabase-v2/functions/firemask-v2/simulation.mjs';
const base='https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-v2';
console.log('Ready for credential JSON on stdin (input is hidden).');
process.stdin.setRawMode(true);
const keys=await new Promise((resolve,reject)=>{
  let text='';function read(chunk){text+=chunk;if(text.includes('\x03'))process.exit(130);
    const end=text.search(/[\r\n]/);if(end<0)return;
    process.stdin.off('data',read);process.stdin.setRawMode(false);process.stdin.pause();
    try{resolve(JSON.parse(text.slice(0,end)));}catch{reject(new Error('invalid_key_input'));}}
  process.stdin.setEncoding('utf8');process.stdin.on('data',read);
});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function send(path,payload,keyId=payload?'dashboard-admin':'dashboard-read'){
  const method=payload?'POST':'GET',body=payload?(keyId==='shenzhen-demo-ingest'?stablePacketJson(payload):JSON.stringify(payload)):'',timestamp=keyId.startsWith('dashboard-')?new Date().toISOString():'';
  const signature=await signRequest(keys[keyId],{method,target:path,keyId,timestamp,body});
  const response=await fetch(base+path,{method,redirect:'error',signal:AbortSignal.timeout(18000),headers:{
    'content-type':'application/json','x-firemask-key-id':keyId,'x-firemask-time':timestamp,'x-firemask-signature':signature,
  },...(payload?{body}:{})});
  return {status:response.status,body:await response.json()};
}
const evidence={checked_at:new Date().toISOString(),environment:'Hosted Supabase; server-driven sender; no dashboard or replay requests',scenarios:[]};
const selected=process.argv.find(a=>a.startsWith('--scenario='))?.split('=')[1];
if(selected)assert.ok(['dropout','ambiguous','clear','quality'].includes(selected));
for(const scenario of selected?[selected]:['dropout','ambiguous','clear']){
  const start=await send('/admin/pipeline/control',{action:'start',scenario,actor:'pipeline-verification'});
  assert.equal(start.status,200,JSON.stringify(start.body));
  const run=start.body.run;assert.ok(run?.stream_id);
  console.log('Started server-driven '+scenario+' stream.');
  const observations=[],deadline=Date.now()+150000;let final;
  while(Date.now()<deadline){
    await pause(2000);
    const response=await send('/pipeline/snapshot');assert.equal(response.status,200,JSON.stringify(response.body));
    const state=response.body,device=state.devices.find(d=>d.stream_id===run.stream_id);
    if(device&&!observations.some(o=>o.seq===device.seq))observations.push({seq:device.seq,
      floors:device.result.current.estimate.floors,reason:device.result.current.estimate.reason,
      candidates:device.result.current.candidates,last_known:device.result.last_known,
      computed_at:device.computed_at,sample_time:device.result.sample_time,quality:device.result.quality,anomaly:device.result.anomaly,brief:device.result.brief});
    if(state.run?.stream_id===run.stream_id&&state.run.status==='completed'&&
      device?.seq===state.run.next_seq-1&&state.cases.some(c=>c.stream_id===run.stream_id&&c.analysis)){
      final=state;break;
    }
    assert.ok(!state.queue.dead,'A processing job reached the dead queue');
  }
  assert.ok(final,'Server stream did not finish independently');
  const cases=final.cases.filter(c=>c.stream_id===run.stream_id);assert.equal(cases.length,1);
  const incident=cases[0];
  if(scenario==='dropout'){
    assert.deepEqual(incident.analysis.current.estimate.floors,[]);
    assert.ok(incident.analysis.last_known.floors.includes('8'));
    assert.ok(final.devices[0].result.current.estimate.floors.includes('8'));
    assert.ok(observations.some(o=>o.reason==='GPS fix unavailable'));
  }else if(scenario==='ambiguous'){
    assert.equal(incident.analysis.current.candidates.length,2);
    assert.deepEqual(incident.analysis.current.estimate.floors,[]);
  }else {
    assert.ok(incident.analysis.current.estimate.floors.includes('5'));
    if(scenario==='quality'){
      assert.ok(incident.analysis.quality.findings.some(f=>f.code==='abrupt_change'));
      const codes=new Set(final.devices[0].result.quality.recent_findings.map(f=>f.code));
      for(const code of ['unchanged_channel','abrupt_change','channel_not_valid','fix_time_mismatch','height_reference_mismatch','horizontal_uncertainty_missing','sender_drops'])assert.ok(codes.has(code),code);
    }
  }
  const seq=incident.analysis.seq;
  const packet=simulationPacket({device_id:run.device_id,stream_id:run.stream_id,scenario,next_seq:seq},Date.parse(incident.occurred_at));
  assert.equal((await send('/reports',packet,'shenzhen-demo-ingest')).status,409);
  assert.equal((await send('/reports',{...packet,firmware_version:'changed'},'shenzhen-demo-ingest')).status,422);
  const ack=await send('/admin/evacuation/ack',{case_id:incident.id,actor:'pipeline-verification'});
  assert.equal(ack.status,200);
  const after=await send('/pipeline/snapshot');
  assert.equal(after.body.cases.filter(c=>c.stream_id===run.stream_id).length,1);
  assert.equal(after.body.cases.find(c=>c.id===incident.id).acknowledged_by,'pipeline-verification');
  let workflow=null;
  if(process.argv.includes('--workflow')){
    const request={action:'resolve',case_id:incident.id,operation_id:crypto.randomUUID(),outcome:'exit_confirmed',
      note:'Synthetic observer confirms arrival at the exercise exit.',actor:'pipeline-verification'};
    assert.equal((await send('/admin/pipeline/case-action',request)).status,200);
    const duplicate=await send('/admin/pipeline/case-action',request);assert.equal(duplicate.status,200);assert.equal(duplicate.body.duplicate,true);
    assert.equal((await send('/admin/pipeline/case-action',{...request,note:'Changed outcome evidence for the same operation.'})).status,409);
    let c=(await send('/pipeline/snapshot')).body.cases.find(c=>c.id===incident.id);
    assert.equal(c.workflow_status,'resolved');assert.equal(c.outcome,'exit_confirmed');assert.equal(c.timeline.length,3);
    const reopen={...request,action:'reopen',outcome:null,operation_id:crypto.randomUUID(),note:'Correcting the synthetic observation; retain previous evidence.'};
    assert.equal((await send('/admin/pipeline/case-action',reopen)).status,200);
    c=(await send('/pipeline/snapshot')).body.cases.find(c=>c.id===incident.id);
    assert.equal(c.workflow_status,'acknowledged');assert.equal(c.timeline.length,4);
    assert.equal((await send('/admin/pipeline/case-action',{...request,operation_id:crypto.randomUUID(),outcome:'test_completed'})).status,200);
    workflow=(await send('/pipeline/snapshot')).body.cases.find(c=>c.id===incident.id);
    assert.equal(workflow.workflow_status,'resolved');assert.equal(workflow.timeline.length,5);
  }
  let learning=null;
  if(process.argv.includes('--learning')){
    assert.equal(final.devices[0].result.anomaly.status,'scored');assert.equal(final.devices[0].result.anomaly.shadow,true);
    assert.ok(incident.analysis.brief.facts.every(f=>f.source.seq<=incident.analysis.seq));
    const queue=await send('/learning/snapshot');assert.equal(queue.status,200);
    const item=queue.body.items.find(i=>i.stream_id===run.stream_id&&i.seq===incident.analysis.seq);assert.ok(item);
    const review={input_id:item.input_id,operation_id:crypto.randomUUID(),label:'insufficient_evidence',
      note:'Automated verification of an injected synthetic reading; no physical evidence or human approval.',
      reference:'synthetic-verification:'+run.stream_id,hardware_revision:'simulation-v1',training_approved:false,origin:'verification',actor:'learning-verification'};
    assert.equal((await send('/admin/learning/review',{...review,training_approved:true})).status,422);
    assert.equal((await send('/admin/learning/review',review)).status,200);
    const retry=await send('/admin/learning/review',review);assert.equal(retry.status,200);assert.equal(retry.body.duplicate,true);
    assert.equal((await send('/admin/learning/review',{...review,note:'Different contents with the same operation ID.'})).status,409);
    const revised={...review,operation_id:crypto.randomUUID(),note:'Revised automated verification note; independent physical evidence remains unavailable.'};
    assert.equal((await send('/admin/learning/review',revised)).status,200);
    const afterReview=await send('/learning/snapshot');const record=afterReview.body.items.find(i=>i.input_id===item.input_id);
    assert.equal(record.review_history.length,2);assert.equal(record.latest_review.training_approved,false);
    const dataset=await send('/learning/export?after=0&limit=100');assert.equal(dataset.status,200);
    assert.ok(dataset.body.rows.every(r=>r.input_id!==item.input_id),'Automated unapproved annotations must not enter a training export');
    learning={reviewed:record,export_metadata:{as_of_review_id:dataset.body.as_of_review_id,rows:dataset.body.rows.length},duplicate_review:true,conflicting_review_http:409,automated_approval_http:422};
  }
  evidence.scenarios.push({scenario,run_id:run.run_id,stream_id:run.stream_id,observations,
    status:final.run.status,final_seq:final.devices[0].seq,case:after.body.cases.find(c=>c.id===incident.id),
    exact_retry_http:409,changed_retry_http:422,queue:after.body.queue,workflow,learning});
  writeFileSync(process.argv[2],JSON.stringify(evidence,null,2)+'\n');
  console.log('Passed '+scenario+': '+final.devices[0].seq+' samples, automatic analysis, one SOS, retry deduplication and persisted acknowledgement.');
}
console.log('Hosted automatic pipeline passed selected scenarios. Evidence: '+process.argv[2]);
