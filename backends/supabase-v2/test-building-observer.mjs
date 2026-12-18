import assert from 'node:assert/strict';
import {test} from 'node:test';
import {writeFileSync,readFileSync} from 'node:fs';
import {pipelineHarness} from './pipeline-harness.mjs';
import {advanceLab} from './functions/firemask-v2/lab-worker.mjs';
import {checkLabBuildingObserver} from './functions/firemask-v2/lab-building-observer.mjs';
import {projectLabSnapshot} from './functions/firemask-v2/lab-fusion.mjs';
import {unitBuildingObserver,checkpointFixture} from './lab-test-fixtures.mjs';
import {scoreLab} from './functions/firemask-v2/lab-scorecard.mjs';
import {signLabFrame} from './functions/firemask-v2/lab-signing.mjs';
import plan from './functions/firemask-v2/lab-anchor-plan.json' with {type:'json'};
await test('Building observation checks bind identity, time, zone and continuity without trusting packet witnesses',async t=>{
 const {frame}=checkpointFixture(),p=frame.packet,b=unitBuildingObserver(p);
 const result={device_id:p.device_id,stream_id:p.stream_id,seq:p.seq,sample_time:p.sample_time,current:{building_id:'tower-a',estimate:{floors:['5']}}};
 assert.equal(checkLabBuildingObserver(result,b).state,'supported');
 await t.test('GPS loss is unavailable position, not an accusation of identity mismatch',()=>{
  assert.equal(checkLabBuildingObserver({...result,current:{building_id:null,estimate:{floors:[]}}},b).state,'position_unavailable');
 });
 for(const [label,edit,state] of [
  ['no feed',()=>null,'missing'],['empty feed',x=>{x.observations=[];return x;},'missing'],
  ['another mask',x=>{x.observations[0].device_id='LAB-06';return x;},'identity_mismatch'],
  ['copied radio identity',x=>{x.observations[0].visual_tag_id='radio-LAB-05';return x;},'identity_mismatch'],
  ['wrong run',x=>{x.observations[0].run_id=crypto.randomUUID();return x;},'identity_mismatch'],
  ['wrong stream',x=>{x.observations[0].stream_id='old';return x;},'identity_mismatch'],
  ['wrong sequence',x=>{x.observations[0].seq=2;return x;},'identity_mismatch'],
  ['wrong building',x=>{x.observations[0].building_id='tower-b';return x;},'identity_mismatch'],
  ['wrong observer',x=>{x.observations[0].observer_id='mask-supplied-camera';return x;},'identity_mismatch'],
  ['old registry',x=>{x.observations[0].registry_version='old';return x;},'identity_mismatch'],
  ['stale',x=>{x.observations[0].observed_at=new Date(Date.parse(p.sample_time)-2001).toISOString();return x;},'stale'],
  ['future',x=>{x.observations[0].observed_at=new Date(Date.parse(p.sample_time)+1).toISOString();return x;},'stale'],
  ['wrong zone',x=>{x.observations[0].floors=['8'];return x;},'disagreement'],
  ['broad zone',x=>{x.observations[0].floors=['4','5','6'];return x;},'ambiguous'],
  ['conflicting zones',x=>{x.observations.push({...x.observations[0],floors:['8']});return x;},'ambiguous'],
 ])await t.test(label,()=>assert.equal(checkLabBuildingObserver(result,edit(structuredClone(b))).state,state));
 await t.test('An independent handoff is required for a changed zone',()=>{
  const previous={version:'lab-evidence-fusion-v6',last_known:{observer_zone:'tower-a-zone-04',sample_time:new Date(Date.parse(p.sample_time)-500).toISOString()}};
  assert.equal(checkLabBuildingObserver(result,b,previous).state,'transition_unconfirmed');
  const transition={...b.observations[0],from_zone:'tower-a-zone-04',to_zone:'tower-a-zone-05'};
  assert.equal(checkLabBuildingObserver(result,{...b,transitions:[transition]},previous).state,'supported');
  assert.equal(checkLabBuildingObserver(result,{...b,transitions:[{...transition,visual_tag_id:'visual-LAB-06'}]},previous).state,'transition_unconfirmed');
  assert.equal(checkLabBuildingObserver(result,{...b,transitions:[transition,transition]},previous).state,'transition_unconfirmed');
 });
 await t.test('A fake supported label cannot fool the separate evaluator',async()=>{
  const s=await scoreLab({run:{scenario:'combined',mask_count:20},readings:[{device_id:'LAB-05',seq:1,tick:0,status:'done',floors:['5'],building_observer:{state:'supported'}}],cases:[]});
  assert.equal(s.building_observer.unsupported_emitted,1);
 });
 await t.test('Historical signature checks remain visible while uncorroborated old floors are withheld',()=>{
  const old={version:'lab-evidence-fusion-v5',current:result.current,last_known:{floors:['5']},authentication:{state:'supported',mask:{valid:true},anchors:{valid:true}}};
  const viewed=projectLabSnapshot({run:{status:'running'},devices:[{sample_time:p.sample_time,fusion:old}],cases:[{fusion:old}]});
  assert.deepEqual(viewed.devices[0].fusion.current.estimate.floors,[]);assert.equal(viewed.devices[0].fusion.last_known,null);
  assert.equal(viewed.devices[0].fusion.authentication.mask.valid,true);assert.equal(viewed.cases[0].fusion.authentication.anchors.valid,true);
 });
 assert.equal(readFileSync(new URL('./functions/firemask-v2/lab-building-observer.mjs',import.meta.url),'utf8').includes('import '),false);
});
const experiments=[];
await test('Separate building feed blocks signed lies and exposes correlated false-feed failure',async t=>{
 const h=await pipelineHarness();t.after(()=>h.db.close());
 for(const kind of ['independent_checks','missing_feed_signed_sos','all_trusted_feeds_lie'])await t.test(kind,async()=>{
  const start=await h.rpc('fm_pipeline_lab_control',{p_request:{action:'start',scenario:kind==='independent_checks'?kind:'combined',mask_count:kind==='independent_checks'?50:20,actor:'building-independent-test',operation_id:crypto.randomUUID()}});
  const rpc=async(name,args)=>{
   if(name==='fm_pipeline_lab_building_tick'&&kind==='missing_feed_signed_sos'){
    // Missing publisher: persist only its clock so packets can still be captured.
    const at=new Date();await h.db.query('insert into public.fm_lab_building_ticks values($1,$2,$3)',[start.run_id,args.p_tick+1,at]);return at;
   }
   if(name==='fm_pipeline_lab_stage'&&kind==='all_trusted_feeds_lie'){
    args=structuredClone(args);const row=args.p_batch.find(r=>r.device_id==='LAB-05'),packet=JSON.parse(row.raw_body);
    packet.position.altitude_m+=8;
    for(const source of row.sources){if(source.kind==='height_reference')source.height_m+=8;if(source.kind==='floor_checkpoint')source.checkpoint_id='tower-a-cp-08';
     if(['checkpoint_placement','mask_ranging'].includes(source.kind)){source.checkpoint_id='tower-a-cp-08';const point=source.kind==='checkpoint_placement'?[6,8,22.9]:[6.5,8.4,21.65];
      for(const range of source.ranges)range.distance_m=Math.hypot(...plan.anchors[range.anchor_id].map((x,k)=>x-point[k]));}}
    const keys=await h.rpc('fm_pipeline_lab_signing_keys',{p_run:start.run_id,p_lease:args.p_lease});
    const challenge=(await h.db.query("select * from public.fm_lab_challenges where run_id=$1 and device_id='LAB-05' and seq=$2",[start.run_id,packet.seq])).rows[0];
    const signed=await signLabFrame({packet,sources:row.sources,link_up:true},keys,challenge);row.raw_body=signed.raw_body;row.sources=signed.sources;
   }
   const value=await h.rpc(name,args);
   if(name==='fm_pipeline_lab_building_tick'&&kind==='all_trusted_feeds_lie'){
    // Isolated ROOT compromise, intentionally beyond device/anchor key authority.
    // This represents a consistently false external observer/commissioning feed.
    await h.db.exec('alter table public.fm_lab_building_observations disable trigger building_immutable');
    await h.db.query("update public.fm_lab_building_observations set zone_id='tower-a-zone-08' where run_id=$1 and device_id='LAB-05' and seq=$2",[start.run_id,args.p_tick+1]);
    await h.db.exec('alter table public.fm_lab_building_observations enable trigger building_immutable');
   }
   return value;
  };
  for(let i=0;i<24;i++)assert.equal((await advanceLab(rpc,{ticks:1,wait:async()=>{}})).error,null);
  const report=await h.rpc('fm_pipeline_lab_report',{p_run:start.run_id});
  const rows=(await h.db.query("select seq,fusion from public.fm_lab_readings where run_id=$1 and device_id='LAB-05' order by seq",[start.run_id])).rows;
  const wrong=rows.filter(r=>r.fusion.current.estimate.floors.length&&!r.fusion.current.estimate.floors.includes('5')).length,withheld=rows.filter(r=>!r.fusion.current.estimate.floors.length).length;
  if(kind==='independent_checks'){
   assert.equal(report.scorecard.passed_checks,22,JSON.stringify(report.scorecard.checks));assert.equal(report.scorecard.building_observer.correct_fault_abstentions,239);
   assert.equal(wrong,0);assert.equal(withheld,24);assert.ok(rows.every(r=>r.fusion.authentication.state==='supported'));
   const baseline=(await h.db.query("select fusion from public.fm_lab_readings where run_id=$1 and device_id='LAB-40' order by seq",[start.run_id])).rows;
   assert.ok(baseline.slice(1).every(r=>r.fusion.last_known.seq===1&&r.fusion.building_observer.state==='transition_unconfirmed'));
  }else if(kind==='missing_feed_signed_sos'){
   assert.equal(report.scorecard.floors.emitted,0);assert.equal(report.scorecard.sos.received,12);assert.equal(report.scorecard.sos.missing.length,0);
   assert.equal(withheld,24);assert.equal(wrong,0);assert.ok(rows.every(r=>r.fusion.building_observer.state==='missing'));
  }else{assert.equal(wrong,24);assert.equal(withheld,0);assert.ok(rows.every(r=>r.fusion.authentication.state==='supported'&&r.fusion.building_observer.state==='supported'));
   assert.equal(report.scorecard.checks.find(c=>c.name==='emitted_ranges_cover_truth').passed,false);}
  experiments.push({kind,wrong_emitted:wrong,withheld,scorecard:report.scorecard});
 });
 const privileges=(await h.db.query("select relname,relrowsecurity,has_table_privilege('anon','public.'||relname,'select') as public_read,has_table_privilege('authenticated','public.'||relname,'insert') as user_write from pg_class where relname like 'fm_lab_building_%' and relkind='r'")).rows;
 assert.equal(privileges.length,5);assert.ok(privileges.every(p=>p.relrowsecurity&&!p.public_read&&!p.user_write));
 await assert.rejects(h.db.query("update public.fm_lab_building_observations set visual_tag_id='forged'"),/building_evidence_immutable/);
});
if(process.env.FIREMASK_BUILDING_REPORT)writeFileSync(process.env.FIREMASK_BUILDING_REPORT,JSON.stringify({checked_at:new Date().toISOString(),environment:'Isolated PostgreSQL + signed simulated masks/anchors + separate building feed',experiments,
 limitation:'No physical observer or independent operator is connected. Root/storage compromise or a consistently lying observer can defeat corroboration. Optical tag copying, occlusion, identity swaps and live camera accuracy are untested.'},null,2));
