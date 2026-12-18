import assert from 'node:assert/strict';
import {test} from 'node:test';
import {writeFileSync} from 'node:fs';
import plan from './functions/firemask-v2/lab-anchor-plan.json' with {type:'json'};
import {locateRanges,distance3} from './functions/firemask-v2/ranging.mjs';
import {checkLabProximity} from './functions/firemask-v2/lab-proximity.mjs';
import {checkpointFixture} from './lab-test-fixtures.mjs';
import {pipelineHarness} from './pipeline-harness.mjs';
import {advanceLab} from './functions/firemask-v2/lab-worker.mjs';
import {stablePacketJson} from './functions/firemask-v2/protocol.mjs';
const ranges=(point,uncertainty_m=.025)=>Object.entries(plan.anchors).map(([anchor_id,a])=>({anchor_id,distance_m:distance3(point,a),uncertainty_m}));
const geometryProbe={total:100,located:0,unknown:0,bound_violations:0,availability_check_passed:null};
await test('Multilateration bounds cover emitted positions; noise-related availability loss is measured',()=>{
 let seed=928514;const rand=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296;};
 for(let i=0;i<100;i++){
  const truth=[2+16*rand(),2+16*rand(),2+30*rand()];
  const exact=locateRanges(ranges(truth),plan);assert.equal(exact.state,'located');assert.ok(distance3(exact.point,truth)<1e-8);
  const rs=ranges(truth).map(r=>({...r,distance_m:r.distance_m+(rand()*2-1)*r.uncertainty_m}));
  const located=locateRanges(rs,plan);
  if(located.state==='located'){geometryProbe.located++;const covered=distance3(located.point,truth)<=located.radius_m;geometryProbe.bound_violations+=Number(!covered);assert.ok(covered);}
  else geometryProbe.unknown++;
 }
 geometryProbe.availability_check_passed=geometryProbe.unknown===0;
 const flat={...plan,anchors:{A1:[0,0,0],A2:[10,0,0],A3:[0,10,0],A4:[10,10,0]}};
 assert.equal(locateRanges(Object.entries(flat.anchors).map(([anchor_id,a])=>({anchor_id,distance_m:distance3(a,[4,5,6]),uncertainty_m:.025})),flat).state,'invalid');
 const broken=ranges([6,8,13.6]);broken[2].distance_m+=5;assert.equal(locateRanges(broken,plan).state,'invalid');
});
await test('Placement, proximity, radio identity and server challenge checks reject independent faults',async t=>{
 const {frame,challenge}=checkpointFixture(),p=frame.packet;
 const result={device_id:p.device_id,stream_id:p.stream_id,seq:p.seq,sample_time:p.sample_time};
 const cp=frame.sources.find(s=>s.kind==='floor_checkpoint');
 const check=(sources=frame.sources,c=challenge,checkpoint=cp)=>checkLabProximity(result,sources,checkpoint,c);
 const normal=check();assert.equal(normal.state,'supported');assert.ok(normal.proximity.distance_upper_m<2);assert.ok(normal.placement.offset_upper_m<1);
 for(const [label,change,state] of [
  ['missing survey',s=>s.filter(x=>x.kind!=='checkpoint_placement'),'placement_missing'],
  ['missing mask ranges',s=>s.filter(x=>x.kind!=='mask_ranging'),'proximity_missing'],
  ['moved checkpoint',s=>{s.find(x=>x.kind==='checkpoint_placement').ranges=ranges([9,8,13.6],.02);return s;},'placement_mismatch'],
  ['another radio',s=>{s.find(x=>x.kind==='mask_ranging').radio_tag_id='radio-LAB-08';return s;},'mask_mismatch'],
  ['another radio at one anchor',s=>{s.find(x=>x.kind==='mask_ranging').ranges[0].radio_tag_id='radio-LAB-08';return s;},'mask_mismatch'],
  ['copied challenge',s=>{s.find(x=>x.kind==='mask_ranging').challenge_id=crypto.randomUUID();return s;},'challenge_mismatch'],
  ['stale survey',s=>{s.find(x=>x.kind==='checkpoint_placement').sample_time=new Date(Date.parse(p.sample_time)-2001).toISOString();return s;},'proof_stale'],
  ['future ranging',s=>{s.find(x=>x.kind==='mask_ranging').sample_time=new Date(Date.parse(p.sample_time)+1).toISOString();return s;},'proof_stale'],
  ['insufficient anchors',s=>{s.find(x=>x.kind==='mask_ranging').ranges.splice(3);return s;},'range_invalid'],
  ['duplicated anchor',s=>{const rs=s.find(x=>x.kind==='mask_ranging').ranges;rs[1]={...rs[0]};return s;},'range_invalid'],
  ['inflated uncertainty',s=>{s.find(x=>x.kind==='mask_ranging').ranges[0].uncertainty_m=10;return s;},'range_invalid'],
  ['inconsistent ranges',s=>{s.find(x=>x.kind==='mask_ranging').ranges[2].distance_m+=5;return s;},'range_invalid'],
  ['far mask',s=>{const x=s.find(x=>x.kind==='mask_ranging');x.ranges=ranges([15,8,13.65]).map(r=>({...r,radio_tag_id:x.radio_tag_id,challenge_id:x.challenge_id}));return s;},'not_near'],
 ])await t.test(label,()=>assert.equal(check(change(structuredClone(frame.sources))).state,state));
 await t.test('relabelled checkpoint with all IDs changed is caught geometrically',()=>{
  const sources=structuredClone(frame.sources),checkpoint={...cp,checkpoint_id:'tower-a-cp-08'};
  for(const s of sources)if(s.kind==='checkpoint_placement'||s.kind==='mask_ranging')s.checkpoint_id=checkpoint.checkpoint_id;
  assert.equal(check(sources,challenge,checkpoint).state,'placement_mismatch');
 });
 await t.test('a valid remote checkpoint does not establish this mask is near it',()=>{
  const sources=structuredClone(frame.sources),checkpoint={...cp,checkpoint_id:'tower-a-cp-08'};
  for(const s of sources)if(s.kind==='checkpoint_placement'||s.kind==='mask_ranging')s.checkpoint_id=checkpoint.checkpoint_id;
  sources.find(s=>s.kind==='checkpoint_placement').ranges=ranges([6,8,22.9],.02);
  assert.equal(check(sources,challenge,checkpoint).state,'not_near');
 });
 await t.test('server context is required and cannot be supplied by a source envelope',()=>{
  assert.equal(check(frame.sources,null).state,'challenge_mismatch');
  assert.equal(check(frame.sources,{...challenge,challenge_id:crypto.randomUUID()}).state,'challenge_mismatch');
  assert.equal(check(frame.sources,{...challenge,issued_at:new Date(Date.parse(p.sample_time)-2001).toISOString()}).state,'challenge_mismatch');
 });
});

const experiments=[];
await test('Durable challenges and the previous all-three-wrong challenge run end to end',async t=>{
 const h=await pipelineHarness();t.after(()=>h.db.close());
 await t.test('Challenge retries retain their nonce and lease/device bounds are enforced',async()=>{
  const start=await h.rpc('fm_pipeline_lab_control',{p_request:{action:'start',scenario:'combined',mask_count:20,actor:'challenge-regression',operation_id:crypto.randomUUID()}});
  const run=await h.rpc('fm_pipeline_lab_claim'),args={p_run:start.run_id,p_lease:run.lease_id,p_tick:0,p_devices:['LAB-05']};
  const a=await h.rpc('fm_pipeline_lab_challenges',args),b=await h.rpc('fm_pipeline_lab_challenges',args);
  assert.equal(a[0].challenge_id,b[0].challenge_id);assert.equal(a[0].radio_tag_id,'radio-LAB-05');
  await assert.rejects(h.rpc('fm_pipeline_lab_challenges',{...args,p_lease:crypto.randomUUID()}),/lab_lease_lost/);
  await assert.rejects(h.rpc('fm_pipeline_lab_challenges',{...args,p_tick:1}),/lab_lease_lost/);
  await assert.rejects(h.rpc('fm_pipeline_lab_challenges',{...args,p_devices:['LAB-05','LAB-05']}),/lab_challenge_devices/);
  await assert.rejects(h.rpc('fm_pipeline_lab_challenges',{...args,p_devices:['LAB-51']}),/lab_challenge_device/);
  await h.rpc('fm_pipeline_lab_control',{p_request:{action:'stop'}});
 });
 for(const kind of ['previous_failure','wrong_placement','wrong_mask_nearby','coherent_forged_ranges'])await t.test(kind,async()=>{
  const start=await h.rpc('fm_pipeline_lab_control',{p_request:{action:'start',scenario:'combined',mask_count:20,actor:'placement-regression',operation_id:crypto.randomUUID()}});
  const rpc=async(name,args)=>{
   if(name==='fm_pipeline_lab_stage'){
    args=structuredClone(args);const row=args.p_batch.find(r=>r.device_id==='LAB-05'),packet=JSON.parse(row.raw_body);
    packet.position.altitude_m+=8;row.raw_body=stablePacketJson(packet);
    const cp=row.sources.find(s=>s.kind==='floor_checkpoint'),height=row.sources.find(s=>s.kind==='height_reference'),audit=row.sources.find(s=>s.kind==='checkpoint_placement'),sight=row.sources.find(s=>s.kind==='mask_ranging');
    height.height_m+=8;cp.checkpoint_id='tower-a-cp-08';
    if(kind!=='previous_failure'){
     audit.checkpoint_id=cp.checkpoint_id;sight.checkpoint_id=cp.checkpoint_id;
     if(['wrong_mask_nearby','coherent_forged_ranges'].includes(kind))audit.ranges=ranges([6,8,22.9],.02);
     if(kind==='coherent_forged_ranges')sight.ranges=ranges([6.5,8.4,21.65]).map(r=>({...r,radio_tag_id:sight.radio_tag_id,challenge_id:sight.challenge_id}));
    }
   }
   return h.rpc(name,args);
  };
  for(let i=0;i<24;i++)assert.equal((await advanceLab(rpc,{ticks:1,wait:async()=>{}})).error,null);
  const report=await h.rpc('fm_pipeline_lab_report',{p_run:start.run_id});
  const rows=(await h.db.query("select seq,fusion from public.fm_lab_readings where run_id=$1 and device_id='LAB-05' order by seq",[start.run_id])).rows;
  const wrong=rows.filter(r=>r.fusion.current.estimate.floors.length&&!r.fusion.current.estimate.floors.includes('5')).length;
  const withheld=rows.filter(r=>!r.fusion.current.estimate.floors.length).length;
  if(kind==='coherent_forged_ranges'){
   assert.equal(wrong,0);assert.equal(withheld,24);assert.ok(rows.every(r=>r.fusion.authentication.mask.valid===false),'Post-signing coherent forgery cannot impersonate the mask or anchors');
   assert.equal(report.scorecard.passed_checks,report.scorecard.total_checks);
  }else{
   assert.equal(wrong,0);assert.equal(withheld,24);assert.ok(rows.every(r=>r.fusion.last_known===null));
   const state=kind==='wrong_mask_nearby'?'not_near':'placement_mismatch';assert.ok(rows.every(r=>r.fusion.checkpoint.state===state));
   assert.equal(report.scorecard.passed_checks,report.scorecard.total_checks);
  }
  const nonceRows=await h.db.query('select device_id,seq,challenge_id from public.fm_lab_challenges where run_id=$1',[start.run_id]);
  assert.equal(new Set(nonceRows.rows.map(r=>r.challenge_id)).size,nonceRows.rows.length);
  assert.equal(nonceRows.rows.length,480-4*9,'Offline masks receive no server challenge while their link is down');
  const privileges=(await h.db.query("select relrowsecurity,has_table_privilege('anon','public.fm_lab_challenges','select') as public_read,has_table_privilege('service_role','public.fm_lab_challenges','update') as worker_update from pg_class where relname='fm_lab_challenges'")).rows[0];
  assert.equal(privileges.relrowsecurity,true);assert.equal(privileges.public_read,false);assert.equal(privileges.worker_update,false);
  experiments.push({kind,targeted:24,withheld,wrong_emitted:wrong,states:rows.map(r=>r.fusion.checkpoint.state),scorecard:report.scorecard});
 });
});
if(process.env.FIREMASK_PLACEMENT_REPORT)writeFileSync(process.env.FIREMASK_PLACEMENT_REPORT,JSON.stringify({checked_at:new Date().toISOString(),environment:'Isolated PostgreSQL, actual worker, durable server challenges, declared synthetic range bounds',geometry_probe:geometryProbe,experiments,
 limitation:'Post-signing coherent forgeries are rejected. Signers holding authorized private keys can still sign false measurements; see the device-auth challenge report. No real radio authentication, relay resistance, survey accuracy or physical proximity has been validated.'},null,2));
