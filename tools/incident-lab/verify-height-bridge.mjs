// Local integration only: the production Worker is connected to the isolated QA server.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const base=new URL(process.argv[2]);assert.equal(base.hostname,'127.0.0.1','Use the isolated local QA server only');
const evidence={checked_at:new Date().toISOString(),environment:'Local production Site Worker → signed receiver → isolated PostgreSQL → autonomous worker. Local injected test identity only; not hosted owner authentication.',runs:[]};
async function send(path,body){const r=await fetch(new URL(path,base),{method:body?'POST':'GET',headers:{'content-type':'application/json',...(body?{origin:base.origin}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};}
const html=await (await fetch(new URL('/shenzhen',base))).text();
assert.ok(html.includes('Height calibration'));assert.ok(html.includes('Incident Lab'));
for(const [scenario,mask_count] of [['independent_checks',50],['device_auth',20],['combined',20]]){
 const started=await send('/api/shenzhen/lab',{action:'start',scenario,mask_count,operation_id:crypto.randomUUID()});
 assert.equal(started.status,200,JSON.stringify(started.body));const runId=started.body.run_id;
 const observed=[];let lastTick=-1,final;
 const deadline=Date.now()+120000;
 while(Date.now()<deadline){
  await new Promise(r=>setTimeout(r,800));const {status,body:s}=await send('/api/shenzhen/lab?run_id='+runId);assert.equal(status,200);
  assert.equal(s.devices.length,mask_count);assert.equal(s.queue.dead,0);
  if(s.run.next_tick!==lastTick){lastTick=s.run.next_tick;console.log(scenario+' frame '+lastTick+' · '+s.queue.done+' analyzed');
   observed.push({tick:lastTick,devices:s.devices.filter(d=>['LAB-01','LAB-02','LAB-03','LAB-05','LAB-10','LAB-15','LAB-20'].includes(d.device_id)),cases:s.cases.map(c=>c.device_id)});}
  if(s.run.status==='completed'){final=s;break;}
 }
 assert.ok(final,'Run did not complete');
 const {body:report}=await send('/api/shenzhen/lab?report=1&run_id='+runId),score=report.scorecard;
 assert.equal(score.passed_checks,score.total_checks,JSON.stringify(score.checks));assert.equal(score.floors.wrong,0);assert.equal(score.calibration.unsupported_emitted,0);
 if(scenario==='independent_checks'){
  assert.equal(score.building_observer.correct_fault_abstentions,239);
  const d=final.devices.find(d=>d.device_id==='LAB-05');assert.equal(d.fusion.authentication.state,'supported');assert.equal(d.fusion.building_observer.state,'disagreement');assert.deepEqual(d.fusion.current.estimate.floors,[]);
 }else if(scenario==='device_auth'){
  for(const [id,state] of [['LAB-05','mask_rejected'],['LAB-10','anchor_rejected'],['LAB-15','mask_rejected'],['LAB-20','mask_rejected'],['LAB-25','mask_rejected'],['LAB-30','anchor_rejected'],['LAB-35','anchor_rejected'],['LAB-40','mask_rejected'],['LAB-45','anchor_rejected'],['LAB-50','mask_rejected']].filter(([id])=>Number(id.slice(4))<=mask_count)){
   const d=final.devices.find(d=>d.device_id===id);assert.equal(d.fusion.authentication.state,state);assert.deepEqual(d.fusion.current.estimate.floors,[]);assert.equal(d.fusion.last_known,null);
  }
  assert.equal(score.authentication.correct_fault_abstentions,Math.floor(mask_count/5)*24);
 }else if(scenario==='height_calibration'){
  for(const [id,state] of [['LAB-05','disagreement'],['LAB-10','missing'],['LAB-15','stale'],['LAB-20','reference_mismatch']]){
   const d=final.devices.find(d=>d.device_id===id);assert.equal(d.fusion.calibration.state,state);assert.deepEqual(d.fusion.current.estimate.floors,[]);assert.equal(d.fusion.last_known,null);
  }
  assert.equal(score.calibration.correct_fault_abstentions,96);
 }else if(scenario==='placement_proximity'){
  for(const [id,state] of [['LAB-05','placement_mismatch'],['LAB-10','not_near'],['LAB-15','mask_mismatch'],['LAB-20','challenge_mismatch'],['LAB-25','placement_missing'],['LAB-30','proximity_missing'],['LAB-35','placement_mismatch'],['LAB-40','range_invalid'],['LAB-45','mask_mismatch'],['LAB-50','range_invalid']].filter(([id])=>Number(id.slice(4))<=mask_count)){
   const d=final.devices.find(d=>d.device_id===id);assert.equal(d.fusion.checkpoint.state,state);assert.deepEqual(d.fusion.current.estimate.floors,[]);assert.equal(d.fusion.last_known,null);
  }
  assert.equal(score.proximity.correct_fault_abstentions,Math.floor(mask_count/5)*24);
 }else if(scenario==='common_height_bias'){
  for(const [id,state] of [['LAB-05','disagreement'],['LAB-10','stale'],['LAB-15','reference_mismatch'],['LAB-20','missing']]){
   const d=final.devices.find(d=>d.device_id===id);assert.equal(d.fusion.checkpoint.state,state);assert.deepEqual(d.fusion.current.estimate.floors,[]);assert.equal(d.fusion.last_known,null);
  }
  assert.equal(score.checkpoint.correct_fault_abstentions,96);
 }else{
  assert.ok(observed.some(o=>o.devices.some(d=>d.device_id==='LAB-01'&&d.seq>=7&&d.seq<=15&&!d.fusion.current.estimate.floors.length&&d.fusion.last_known)));
  assert.ok(observed.some(o=>o.tick>=10&&o.tick<=14&&!o.cases.includes('LAB-02')));
  assert.ok(observed.some(o=>o.devices.some(d=>d.device_id==='LAB-03'&&d.fusion?.conflict&&!d.fusion.current.estimate.floors.length)));
 }
 evidence.runs.push({scenario,mask_count,run_id:runId,observations:observed,scorecard:score});
}
evidence.completed_at=new Date().toISOString();writeFileSync(process.argv[3],JSON.stringify(evidence,null,2));console.log('All three local production-bridge runs passed.');
