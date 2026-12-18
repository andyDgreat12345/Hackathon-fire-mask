import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {pipelineHarness} from './pipeline-harness.mjs';
import {advanceLab} from './functions/firemask-v2/lab-worker.mjs';
import {scoreLab} from './functions/firemask-v2/lab-scorecard.mjs';
import {projectLabSnapshot,fuseLabEvidence} from './functions/firemask-v2/lab-fusion.mjs';
import {labFrame} from './functions/firemask-v2/lab-simulation.mjs';
import {stablePacketJson} from './functions/firemask-v2/protocol.mjs';
const reports=[];
let challenge=null;
await test('Incident Lab: 20/35/50 masks, all three failures and a combined incident',async t=>{
 const h=await pipelineHarness();t.after(()=>h.db.close());
 for(const [mask_count,scenario] of [[20,'gps_loss'],[35,'offline_sos'],[50,'conflicting'],[35,'combined'],[20,'height_calibration'],[50,'common_height_bias'],[50,'placement_proximity'],[50,'device_auth'],[50,'independent_checks']]){
  await t.test(mask_count+' masks / '+scenario,async()=>{
   const request={action:'start',scenario,mask_count,actor:'lab-regression',operation_id:crypto.randomUUID()};
   const start=await h.send('/admin/lab/control',request,'dashboard-admin');assert.equal(start.status,200);
   assert.equal((await h.send('/admin/lab/control',request,'dashboard-admin')).body.duplicate,true);
   assert.equal((await h.send('/admin/lab/control',{...request,mask_count:mask_count===50?35:50},'dashboard-admin')).status,409);
   const run=start.body.run_id;
   for(let tick=0;tick<24;tick++){
    const advanced=await advanceLab(h.rpc,{ticks:1,wait:async()=>{}});assert.equal(advanced.error,null);assert.equal(advanced.ticks,1);
    if(tick===9){
     const response=await h.send('/lab/snapshot?run_id='+run,null,'dashboard-read');assert.equal(response.status,200,JSON.stringify(response.body));const snap=response.body;
     assert.equal(snap.devices.length,mask_count);
     if(['combined','offline_sos'].includes(scenario)){
      assert.ok(snap.queue.outbox>0);assert.ok(!snap.cases.some(c=>c.device_id==='LAB-02'));
      assert.ok(!JSON.stringify(snap).includes('answer_key'));
      const d=snap.devices.find(d=>d.device_id==='LAB-02');assert.equal(d.seq,5,'The cloud cannot see offline samples');
     }
     if(['combined','gps_loss'].includes(scenario)){
      const d=snap.devices.find(d=>d.device_id==='LAB-01');assert.deepEqual(d.fusion.current.estimate.floors,[]);
      assert.ok(d.fusion.last_known.floors.includes('1'));assert.ok(d.fusion.last_known.seq<d.seq);
     }
     if(['combined','conflicting'].includes(scenario)){
      const d=snap.devices.find(d=>d.device_id==='LAB-03');assert.equal(d.fusion.conflict,true);assert.deepEqual(d.fusion.current.estimate.floors,[]);
      assert.ok(d.mask_estimate.floors.length);assert.ok(d.fusion.evidence.some(s=>s.kind==='floor_beacon'));
     }
    }
   }
   const report=(await h.send('/lab/report?run_id='+run,null,'dashboard-read')).body;
   assert.equal(report.status,'completed');assert.equal(report.scorecard.complete,true);
   assert.equal(report.scorecard.passed_checks,report.scorecard.total_checks,JSON.stringify(report.scorecard.checks));
   assert.equal(report.scorecard.floors.scored,mask_count*24);
   const snap=await h.rpc('fm_pipeline_lab_snapshot',{p_run:run});
   const bounded=await h.send('/lab/snapshot?run_id='+run,null,'dashboard-read');assert.equal(bounded.status,200,JSON.stringify(bounded.body));
   assert.ok(new TextEncoder().encode(JSON.stringify(bounded.body)).length<512000,'50-mask dashboard/case snapshots stay inside the bridge limit');
   assert.ok(bounded.body.devices.every(d=>d.fusion.evidence.every(s=>!Object.hasOwn(s,'ranges'))),'Raw ranges remain in immutable sources, not repeated map summaries');
   assert.equal(snap.devices.filter(d=>d.exit_observation).length,Math.floor((mask_count+1)/5));
   const projected=projectLabSnapshot(snap,Date.now()+300000);assert.equal(projected.historical,true);
   const stale=projectLabSnapshot({...snap,run:{...snap.run,status:'running'}},Date.now()+300000);
   assert.ok(stale.devices.every(d=>!d.fusion.current.estimate.floors.length));
   const c=snap.cases[0];const ack={case_id:String(c.case_id),operation_id:crypto.randomUUID(),actor:'lab-regression',note:'Regression verifies the simulated SOS was reviewed.'};
   assert.equal((await h.send('/admin/lab/ack',ack,'dashboard-admin')).status,200);
   assert.equal((await h.send('/admin/lab/ack',ack,'dashboard-admin')).body.duplicate,true);
   assert.equal((await h.send('/admin/lab/ack',{...ack,note:'Different evidence for the same operation.'},'dashboard-admin')).status,409);
   reports.push(report);
   if(scenario==='combined'){
    const data=await h.rpc('fm_pipeline_lab_score_data',{p_run:run});
    const missing=structuredClone(data);missing.cases.shift();assert.ok((await scoreLab(missing)).checks.some(c=>c.name==='sos_complete_and_unique'&&!c.passed));
    const duplicate=structuredClone(data);duplicate.cases.push(duplicate.cases[0]);assert.ok((await scoreLab(duplicate)).sos.duplicates>0);
    const leaked=structuredClone(data);leaked.cases.find(c=>c.device_id==='LAB-02').delivered_tick=9;assert.ok((await scoreLab(leaked)).sos.premature>0);
    const wrong=structuredClone(data);wrong.readings.find(r=>r.device_id==='LAB-01'&&r.tick===9).floors=['12'];
    const score=await scoreLab(wrong);assert.ok(score.floors.wrong>0);assert.ok(score.checks.some(c=>c.name==='gps_loss_withholds_current_floor'&&!c.passed));
    const fakeExit=structuredClone(data);fakeExit.exits[0].source.source_id='inferred-from-motion';assert.ok((await scoreLab(fakeExit)).checks.some(c=>c.name==='exits_require_separate_observer_evidence'&&!c.passed));
    const row=(await h.db.query('select input_id from public.fm_lab_readings where run_id=$1 limit 1',[run])).rows[0];
    await assert.rejects(h.db.query("update public.fm_lab_readings set raw_body='{}' where input_id=$1",[row.input_id]),/lab_raw_immutable/);
   }
  });
 }
 await t.test('Private bounds, authentication and source isolation',async()=>{
  const invalid={action:'start',scenario:'combined',mask_count:51,actor:'lab-regression',operation_id:crypto.randomUUID()};
  assert.equal((await h.send('/admin/lab/control',invalid,'dashboard-admin')).status,422);
  assert.equal((await h.send('/lab/snapshot?run_id=bad',null,'dashboard-read')).status,400);
  assert.equal((await h.send('/lab/snapshot?run_id='+crypto.randomUUID()+'&run_id='+crypto.randomUUID(),null,'dashboard-read')).status,400);
  assert.equal((await h.send('/lab/snapshot',null,'shenzhen-demo-ingest')).status,401);
  const rows=await h.db.query("select relname,relrowsecurity,has_table_privilege('anon',oid,'select') as public_select from pg_class where relname in ('fm_lab_runs','fm_lab_readings','fm_lab_cases','fm_lab_actions')");
  assert.equal(rows.rows.length,4);assert.ok(rows.rows.every(r=>r.relrowsecurity&&!r.public_select));
  assert.equal((await h.db.query("select count(*) as n from public.fm_pipeline_inputs")).rows[0].n,0,'Lab runs do not pollute the original device pipeline');
  const reads=readFileSync(new URL('./functions/firemask-v2/lab-scorecard.mjs',import.meta.url),'utf8');
  assert.ok(!/from ['"].*(analysis|simulation|fusion|floorlab)/.test(reads));
 });
 await t.test('Leases, durable exact retries, changed-packet rejection and stop',async()=>{
  const start=await h.rpc('fm_pipeline_lab_control',{p_request:{action:'start',scenario:'combined',mask_count:20,actor:'lab-regression',operation_id:crypto.randomUUID()}});
  const run=await h.rpc('fm_pipeline_lab_claim');assert.equal(run.run_id,start.run_id);assert.equal(await h.rpc('fm_pipeline_lab_claim'),null);
  const batch=labFrame(run).map(({packet,link_up,sources})=>({device_id:packet.device_id,raw_body:stablePacketJson(packet),link_up,sources}));
  const args={p_run:run.run_id,p_lease:run.lease_id,p_tick:0,p_batch:batch};
  assert.equal((await h.rpc('fm_pipeline_lab_stage',args)).next_tick,1);assert.equal((await h.rpc('fm_pipeline_lab_stage',args)).duplicate,true);
  const changed=structuredClone(args);changed.p_batch[0].raw_body=changed.p_batch[0].raw_body.replace('incident-lab-v1','changed-lab-v1');
  await assert.rejects(h.rpc('fm_pipeline_lab_stage',changed),/lab_retry_conflict/);
  await h.rpc('fm_pipeline_lab_control',{p_request:{action:'stop',scenario:'combined',mask_count:20,actor:'lab-regression',operation_id:crypto.randomUUID()}});
  await assert.rejects(h.rpc('fm_pipeline_lab_stage',{...args,p_tick:1}),/lab_lease_lost/);
  assert.equal((await advanceLab(h.rpc)).ticks,0);
  const c=(await h.db.query('select case_id from public.fm_lab_cases limit 1')).rows[0];
  const ack={case_id:String(c.case_id),actor:'lab-regression',note:'Concurrent retry of an exercise acknowledgement.',operation_id:crypto.randomUUID()};
  const results=await Promise.all([h.rpc('fm_pipeline_lab_ack',{p_request:ack}),h.rpc('fm_pipeline_lab_ack',{p_request:ack})]);
  assert.ok(results.every(r=>r.status===200));assert.equal(results.filter(r=>r.duplicate).length,1);
 });
 await t.test('The original +8 m height challenge is withheld using independent reference inputs',async()=>{
  const start=await h.rpc('fm_pipeline_lab_control',{p_request:{action:'start',scenario:'combined',mask_count:20,actor:'lab-challenge',operation_id:crypto.randomUUID()}});
  const biasedRPC=async(name,args)=>{
   if(name==='fm_pipeline_lab_stage'){
    args=structuredClone(args);const row=args.p_batch.find(e=>e.device_id==='LAB-05');const packet=JSON.parse(row.raw_body);
    packet.position.altitude_m+=8;row.raw_body=stablePacketJson(packet);
   }
   return h.rpc(name,args);
  };
  for(let i=0;i<8;i++)assert.equal((await advanceLab(biasedRPC,{ticks:3,paceMs:0,wait:async()=>{}})).error,null);
  const report=await h.rpc('fm_pipeline_lab_report',{p_run:start.run_id});
  assert.equal(report.scorecard.complete,true);assert.equal(report.scorecard.floors.wrong,0);
  assert.equal(report.scorecard.passed_checks,report.scorecard.total_checks);
  const rows=(await h.db.query("select fusion,result from public.fm_lab_readings where run_id=$1 and device_id='LAB-05' order by seq",[start.run_id])).rows;
  assert.equal(rows.length,24);assert.ok(rows.every(r=>r.fusion.calibration.state==='disagreement'&&!r.fusion.current.estimate.floors.length&&!r.fusion.last_known));
  assert.ok(rows.every(r=>!r.result.current.estimate.floors.includes('5')),'The original model still emits the wrong unchecked floor candidates');
  challenge={environment:'Isolated PGlite; original deliberate +8 m bias on LAB-05 mask data before ingestion; separate reference channel unchanged; accelerated ticks',
    interpretation:'The model remains biased on 24/24 packets, but fusion withholds every current floor and does not seed a false last-known floor. This is fault detection/abstention, not repaired physical calibration.',
    targeted_packets:24,withheld:24,unchecked_model_wrong:24,scorecard:report.scorecard};
 });
});
if(process.env.FIREMASK_LAB_REPORT){mkdirSync(new URL('../',new URL('file://'+process.env.FIREMASK_LAB_REPORT)),{recursive:true});writeFileSync(process.env.FIREMASK_LAB_REPORT,JSON.stringify({environment:'Isolated PGlite + actual worker/analyzer; accelerated ticks, not real network timing',checked_at:new Date().toISOString(),reports,challenge},null,2));}
