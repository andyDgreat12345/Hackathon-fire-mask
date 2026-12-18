import assert from 'node:assert/strict';
import {test} from 'node:test';
import {writeFileSync} from 'node:fs';
import {pipelineHarness} from './pipeline-harness.mjs';
import {analyzeJob} from './functions/firemask-v2/analysis.mjs';
import {fuseLabEvidence,projectLabSnapshot} from './functions/firemask-v2/lab-fusion.mjs';
import {labFrame} from './functions/firemask-v2/lab-simulation.mjs';
import {advanceLab} from './functions/firemask-v2/lab-worker.mjs';
import {stablePacketJson} from './functions/firemask-v2/protocol.mjs';
import {scoreLab} from './functions/firemask-v2/lab-scorecard.mjs';
import {checkpointFixture,unitAuthentication,unitBuildingObserver} from './lab-test-fixtures.mjs';

await test('Independent height references fail closed across stale, incompatible and biased evidence',async t=>{
 const h=await pipelineHarness();t.after(()=>h.db.close());
 const profiles=(await h.db.query('select * from public.fm_pipeline_profiles')).rows;
 const {frame,challenge}=checkpointFixture();
 const calculate=(packet=frame.packet,sources=frame.sources,previous=null,profileSet=profiles)=>{
   const result=analyzeJob({input:{input_id:1,packet,received_at:packet.sample_time},history:[packet],profiles:profileSet,previous:null});
   return {result,fusion:fuseLabEvidence(result,sources,previous,profileSet,{challenge,authentication:unitAuthentication,building_observer:unitBuildingObserver(frame.packet)})};
 };
 const normal=calculate();assert.equal(normal.fusion.calibration.state,'supported');assert.ok(normal.fusion.current.estimate.floors.includes('5'));
 for(const [label,edit,state] of [
  ['missing',()=>[], 'missing'],
  ['malformed unrelated source',()=>[null], 'missing'],
  ['stale',s=>{s[0].sample_time=new Date(Date.parse(frame.packet.sample_time)-2001).toISOString();return s;},'stale'],
  ['future',s=>{s[0].sample_time=new Date(Date.parse(frame.packet.sample_time)+1).toISOString();return s;},'stale'],
  ['wrong device',s=>{s[0].device_id='LAB-06';return s;},'reference_mismatch'],
  ['wrong stream',s=>{s[0].stream_id='previous-run';return s;},'reference_mismatch'],
  ['wrong sequence',s=>{s[0].seq=2;return s;},'reference_mismatch'],
  ['wrong revision',s=>{s[0].profile_revision='demo-v0';return s;},'reference_mismatch'],
  ['wrong datum',s=>{s[0].altitude_datum='WGS84';return s;},'reference_mismatch'],
  ['unregistered source',s=>{s[0].source_id='made-up-reference';return s;},'reference_mismatch'],
  ['physical origin mixed into simulation',s=>{s[0].source_mode='gateway_live';return s;},'reference_mismatch'],
  ['excessive reference uncertainty',s=>{s[0].uncertainty_m=100;return s;},'reference_mismatch'],
  ['negative uncertainty',s=>{s[0].uncertainty_m=-1;return s;},'reference_mismatch'],
  ['null height',s=>{s[0].height_m=null;return s;},'reference_mismatch'],
  ['multiple contradictory references',s=>[...s,{...s[0],height_m:s[0].height_m+8}], 'disagreement'],
 ])await t.test(label,()=>{
   const fusion=calculate(frame.packet,edit(structuredClone(frame.sources)),normal.fusion).fusion;
   assert.equal(fusion.calibration.state,state);assert.deepEqual(fusion.current.estimate.floors,[]);
   assert.deepEqual(fusion.last_known,normal.fusion.last_known,'Failed evidence cannot replace a supported last-known floor');
 });
 await t.test('Mask uncertainty cannot be inflated to hide the bias',()=>{
   const p=structuredClone(frame.packet);p.position.altitude_m+=8;p.position.vertical_uncertainty_m=10;
   assert.equal(calculate(p).fusion.calibration.state,'uncertainty_rejected');
 });
 await t.test('A matching raw value does not excuse a wrong smoothed model estimate',()=>{
   const result=structuredClone(normal.result);result.current.estimate.height+=8;
   const fusion=fuseLabEvidence(result,frame.sources,null,profiles,{challenge,authentication:unitAuthentication,building_observer:unitBuildingObserver(frame.packet)});
   assert.equal(fusion.calibration.state,'model_disagreement');assert.deepEqual(fusion.current.estimate.floors,[]);
 });
 await t.test('Unsupported building revision invalidates the reference',()=>{
   const changed=structuredClone(profiles);changed.find(p=>p.building_id==='tower-a').revision='revised';
   assert.equal(calculate(frame.packet,frame.sources,null,changed).fusion.calibration.state,'reference_mismatch');
 });
 await t.test('A legacy last-known floor cannot bypass the new check, including saved SOS',()=>{
   const old={...normal.fusion,version:'lab-evidence-fusion-v1'};
   assert.equal(calculate(frame.packet,[],old).fusion.last_known,null);
   const snapshot=projectLabSnapshot({run:{status:'running'},devices:[{fusion:old,sample_time:frame.packet.sample_time}],cases:[{fusion:old}]});
   assert.deepEqual(snapshot.devices[0].fusion.current.estimate.floors,[]);assert.equal(snapshot.devices[0].fusion.last_known,null);
   assert.deepEqual(snapshot.cases[0].fusion.current.estimate.floors,[]);assert.equal(snapshot.cases[0].fusion.last_known,null);
 });
 await t.test('Scorer checks source data, not a fabricated supported label',async()=>{
   const fake={run:{run_id:crypto.randomUUID(),scenario:'combined',mask_count:20},readings:[{device_id:'LAB-05',seq:1,tick:0,status:'done',floors:['5'],calibration:{state:'supported'}}],cases:[]};
   assert.equal((await scoreLab(fake)).calibration.unsupported_emitted,1);
 });
});

const experiments=[];
await test('Height calibration integration challenges retain the failure cases',async t=>{
 const h=await pipelineHarness();t.after(()=>h.db.close());
 for(const kind of ['mask_bias','missing_all_references','common_mode_bias','all_three_wrong','missing_checkpoints','drift_and_recovery'])await t.test(kind,async()=>{
   const start=await h.rpc('fm_pipeline_lab_control',{p_request:{action:'start',scenario:'combined',mask_count:20,actor:'height-regression',operation_id:crypto.randomUUID()}});
   const rpc=async(name,args)=>{
    if(name==='fm_pipeline_lab_stage'){
     args=structuredClone(args);
     for(const row of args.p_batch){
      if(kind==='missing_all_references')row.sources=row.sources.filter(s=>s.kind!=='height_reference');
      if(kind==='missing_checkpoints')row.sources=row.sources.filter(s=>s.kind!=='floor_checkpoint');
      if(row.device_id!=='LAB-05')continue;
      const packet=JSON.parse(row.raw_body),biased=!['missing_all_references','missing_checkpoints'].includes(kind)&&(kind!=='drift_and_recovery'||args.p_tick>=8&&args.p_tick<=15);
      if(biased){packet.position.altitude_m+=8;row.raw_body=stablePacketJson(packet);
       if(['common_mode_bias','all_three_wrong'].includes(kind))for(const s of row.sources)if(s.kind==='height_reference')s.height_m+=8;
       if(kind==='all_three_wrong')for(const s of row.sources)if(s.kind==='floor_checkpoint')s.checkpoint_id='tower-a-cp-08';}
     }
    }
    return h.rpc(name,args);
   };
   for(let i=0;i<24;i++)assert.equal((await advanceLab(rpc,{ticks:1,wait:async()=>{}})).error,null);
   const report=await h.rpc('fm_pipeline_lab_report',{p_run:start.run_id});
   const rows=(await h.db.query("select seq,fusion,result from public.fm_lab_readings where run_id=$1 and device_id='LAB-05' order by seq",[start.run_id])).rows;
   const withheld=rows.filter(r=>!r.fusion.current.estimate.floors.length).length;
   const wrongModel=rows.filter(r=>r.result.current.estimate.floors.length&&!r.result.current.estimate.floors.includes('5')).length;
   const wrongEmitted=rows.filter(r=>r.fusion.current.estimate.floors.length&&!r.fusion.current.estimate.floors.includes('5')).length;
   if(kind==='mask_bias'){assert.equal(withheld,24);assert.equal(wrongEmitted,0);assert.equal(wrongModel,24);}
   if(kind==='missing_all_references'){assert.equal(report.scorecard.floors.emitted,0);assert.equal(report.scorecard.floors.unknown,480);}
   if(kind==='common_mode_bias'){
     assert.equal(wrongEmitted,0);assert.equal(withheld,24);assert.ok(rows.every(r=>r.fusion.calibration.state==='supported'&&r.fusion.checkpoint.state==='disagreement'));
     assert.equal(report.scorecard.passed_checks,report.scorecard.total_checks);
   }
   if(kind==='all_three_wrong'){
     assert.equal(wrongEmitted,0);assert.equal(withheld,24);assert.equal(report.scorecard.calibration.unsupported_emitted,0);
     assert.equal(report.scorecard.checkpoint.unsupported_emitted,0);
     assert.ok(rows.every(r=>r.fusion.checkpoint.state==='placement_mismatch'),'The unchanged independent placement audit catches the falsely reported checkpoint');
   }
   if(kind==='missing_checkpoints'){assert.equal(report.scorecard.floors.emitted,0);assert.equal(report.scorecard.floors.unknown,480);}
   if(kind==='drift_and_recovery'){
     assert.equal(wrongEmitted,0);assert.ok(rows.slice(8,16).every(r=>r.fusion.calibration.state==='disagreement'));
     assert.ok(rows.slice(8,16).every(r=>r.fusion.last_known.seq<=8));
     assert.ok(rows.at(-1).fusion.current.estimate.floors.includes('5'));
   }
   experiments.push({kind,environment:'Isolated PostgreSQL; actual raw intake, worker, Floor Lab, reference gate and independent scorer; accelerated test ticks',
    targeted_packets:24,withheld,unchecked_model_wrong:wrongModel,wrong_emitted:wrongEmitted,
    targeted_history:rows.map(r=>({seq:r.seq,state:r.fusion.calibration.state,checkpoint_state:r.fusion.checkpoint.state,checkpoint_floors:r.fusion.checkpoint.observed_floors,
      current:r.fusion.current.estimate.floors,last_known:r.fusion.last_known?.floors??null,last_known_seq:r.fusion.last_known?.seq??null,unchecked:r.result.current.estimate.floors})),scorecard:report.scorecard});
 });
});
if(process.env.FIREMASK_HEIGHT_REPORT)writeFileSync(process.env.FIREMASK_HEIGHT_REPORT,JSON.stringify({checked_at:new Date().toISOString(),experiments,
 interpretation:'Checkpoint placement/proximity guards now catch the previous three-input failure. No physical checkpoint, radio authentication, reference, hardware or 119 feed has been validated.'},null,2));
