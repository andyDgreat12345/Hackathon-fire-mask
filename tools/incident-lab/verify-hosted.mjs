import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {signRequest} from '../../backends/supabase-v2/functions/firemask-v2/protocol.mjs';
console.log('Ready for hosted credential JSON on stdin (input is hidden).');
process.stdin.setRawMode(true);
const keys=await new Promise((resolve,reject)=>{let text='';function read(chunk){text+=chunk;if(text.includes('\x03'))process.exit(130);const end=text.search(/[\r\n]/);if(end<0)return;process.stdin.off('data',read);process.stdin.setRawMode(false);process.stdin.pause();try{resolve(JSON.parse(text.slice(0,end)));}catch{reject(new Error('invalid_credentials'));}}process.stdin.setEncoding('utf8');process.stdin.on('data',read);});
const base='https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-v2';
async function send(path,payload){const method=payload?'POST':'GET',body=payload?JSON.stringify(payload):'',keyId=payload?'dashboard-admin':'dashboard-read',timestamp=new Date().toISOString();
 const signature=await signRequest(keys[keyId],{method,target:path,keyId,timestamp,body});
 const r=await fetch(base+path,{method,redirect:'error',signal:AbortSignal.timeout(18000),headers:{'content-type':'application/json','x-firemask-key-id':keyId,'x-firemask-time':timestamp,'x-firemask-signature':signature},...(payload?{body}:{})});
 return {status:r.status,body:await r.json()};}
const mask_count=Number(process.argv.find(a=>a.startsWith('--masks='))?.split('=')[1]??35);
const scenario=process.argv.find(a=>a.startsWith('--scenario='))?.split('=')[1]??'combined';
assert.ok(['combined','height_calibration','common_height_bias','placement_proximity','device_auth','independent_checks'].includes(scenario));
assert.ok(mask_count>=20&&mask_count<=50);
const resume=process.argv.find(a=>a.startsWith('--run-id='))?.split('=')[1];
if(resume)assert.match(resume,/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
const start=resume?{status:200,body:{run_id:resume}}:await send('/admin/lab/control',{action:'start',scenario,mask_count,operation_id:crypto.randomUUID(),actor:'incident-lab-hosted-verification'});
assert.equal(start.status,200,JSON.stringify(start.body));const runId=start.body.run_id;
console.log((resume?'Resuming ':'Started ')+mask_count+'-mask hosted '+scenario+' incident.');
const observations=[];let final;const deadline=Date.now()+420000;
while(Date.now()<deadline){
 await new Promise(r=>setTimeout(r,2000));const response=await send('/lab/snapshot?run_id='+runId);assert.equal(response.status,200);
 const s=response.body;assert.equal(s.devices.length,mask_count);assert.equal(s.run.scenario,scenario);assert.ok(!s.queue.dead,'Dead analysis jobs');
 if(!observations.some(o=>o.tick===s.run.next_tick)){
  const one=s.devices.find(d=>d.device_id==='LAB-01'),two=s.devices.find(d=>d.device_id==='LAB-02'),three=s.devices.find(d=>d.device_id==='LAB-03');
  observations.push({tick:s.run.next_tick,status:s.run.status,queue:s.queue,cases:s.cases.map(c=>({device_id:c.device_id,pressed_at:c.occurred_at,received_at:c.received_at})),
    gps:{seq:one.seq,fusion:one.fusion},offline:{seq:two.seq,fusion:two.fusion},conflicting:{seq:three.seq,fusion:three.fusion},
    height:s.devices.filter(d=>['LAB-05','LAB-10','LAB-15','LAB-20'].includes(d.device_id)).map(d=>({device_id:d.device_id,seq:d.seq,fusion:d.fusion}))});
  console.log('Hosted frame '+s.run.next_tick+'/24 · '+s.queue.done+' analyzed · '+s.cases.length+' SOS');
 }
 if(s.run.status==='completed'){final=s;break;}
 assert.ok(!['expired','stopped'].includes(s.run.status),'Run ended before completion');
}
assert.ok(final,'Hosted run did not complete before deadline');
const report=await send('/lab/report?run_id='+runId);assert.equal(report.status,200);
const score=report.body.scorecard;assert.ok(score?.complete);assert.equal(score.passed_checks,score.total_checks,JSON.stringify(score.checks));
assert.equal(score.floors.scored,mask_count*24);assert.equal(score.sos.duplicates,0);assert.equal(score.sos.premature,0);
if(scenario==='combined'){
assert.ok(observations.some(o=>o.gps.seq>=7&&o.gps.seq<=15&&!o.gps.fusion.current.estimate.floors.length&&o.gps.fusion.last_known));
assert.ok(observations.some(o=>o.tick>=10&&o.tick<=14&&o.offline.seq===5&&!o.cases.some(c=>c.device_id==='LAB-02')),'Observed offline SOS stays invisible before receipt');
assert.ok(observations.some(o=>o.conflicting.fusion?.conflict&&!o.conflicting.fusion.current.estimate.floors.length));
}else if(scenario==='independent_checks'){
 assert.equal(score.building_observer.correct_fault_abstentions,Math.floor(mask_count/5)*24-(mask_count>=40?1:0));
 const d=final.devices.find(d=>d.device_id==='LAB-05');assert.equal(d.fusion.authentication.state,'supported');assert.equal(d.fusion.building_observer.state,'disagreement');assert.deepEqual(d.fusion.current.estimate.floors,[]);assert.equal(d.fusion.last_known,null);
}else{
 const faults=scenario==='height_calibration'?[['LAB-05','disagreement'],['LAB-10','missing'],['LAB-15','stale'],['LAB-20','reference_mismatch']]:
  scenario==='common_height_bias'?[['LAB-05','disagreement'],['LAB-10','stale'],['LAB-15','reference_mismatch'],['LAB-20','missing']]:
  scenario==='placement_proximity'?[['LAB-05','placement_mismatch'],['LAB-10','not_near'],['LAB-15','mask_mismatch'],['LAB-20','challenge_mismatch'],['LAB-25','placement_missing'],['LAB-30','proximity_missing'],['LAB-35','placement_mismatch'],['LAB-40','range_invalid'],['LAB-45','mask_mismatch'],['LAB-50','range_invalid']].filter(([id])=>Number(id.slice(4))<=mask_count):
  [['LAB-05','mask_rejected'],['LAB-10','anchor_rejected'],['LAB-15','mask_rejected'],['LAB-20','mask_rejected'],['LAB-25','mask_rejected'],['LAB-30','anchor_rejected'],['LAB-35','anchor_rejected'],['LAB-40','mask_rejected'],['LAB-45','anchor_rejected'],['LAB-50','mask_rejected']].filter(([id])=>Number(id.slice(4))<=mask_count);
 for(const [id,state] of faults){
  const d=final.devices.find(d=>d.device_id===id);assert.equal(d.fusion[scenario==='height_calibration'?'calibration':scenario==='device_auth'?'authentication':'checkpoint'].state,state);
  assert.deepEqual(d.fusion.current.estimate.floors,[]);assert.equal(d.fusion.last_known,null);
 }
 assert.equal(score[scenario==='height_calibration'?'calibration':scenario==='common_height_bias'?'checkpoint':scenario==='device_auth'?'authentication':'proximity'].correct_fault_abstentions,faults.length*24);
}
const c=final.cases[0],ack={case_id:String(c.case_id),operation_id:crypto.randomUUID(),actor:'incident-lab-hosted-verification',note:'Automated verification acknowledges a synthetic exercise case; no human rescue outcome.'};
assert.equal((await send('/admin/lab/ack',ack)).status,200);assert.equal((await send('/admin/lab/ack',ack)).body.duplicate,true);
assert.equal((await send('/admin/lab/ack',{...ack,note:'Changed contents for the same verification operation.'})).status,409);
const evidence={checked_at:new Date().toISOString(),environment:'Hosted Supabase; autonomous scheduler, no dashboard/replay requests; real paced wall-clock timing',resumed_run:!!resume,run_id:runId,mask_count,scenario,observations,scorecard:score,
 verification:{observed_gps_abstention:scenario==='combined',observed_offline_sos_withheld:scenario==='combined',observed_conflict_abstention:scenario==='combined',height_fault_abstentions:scenario==='height_calibration'?96:null,
  checkpoint_fault_abstentions:scenario==='common_height_bias'?96:null,placement_fault_abstentions:scenario==='placement_proximity'?Math.floor(mask_count/5)*24:null,
  auth_fault_abstentions:scenario==='device_auth'?Math.floor(mask_count/5)*24:null,ack_retry_idempotent:true,ack_changed_retry_http:409}};
writeFileSync(process.argv[2]??'../INCIDENT-LAB-HOSTED.json',JSON.stringify(evidence,null,2));console.log('Hosted Incident Lab passed '+score.passed_checks+'/'+score.total_checks+' checks; '+score.floors.scored+' readings.');
