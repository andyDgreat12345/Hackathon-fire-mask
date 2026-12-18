import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPublicKey,verify as nodeVerify} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {checkpointFixture} from './lab-test-fixtures.mjs';
import {createLabKey,signLabFrame} from './functions/firemask-v2/lab-signing.mjs';
import {verifyLabAuthentication} from './functions/firemask-v2/lab-auth.mjs';
import {auditLabSignatures} from './functions/firemask-v2/lab-auth-score.mjs';
import {pipelineHarness} from './pipeline-harness.mjs';
import {advanceLab} from './functions/firemask-v2/lab-worker.mjs';
import {stablePacketJson} from './functions/firemask-v2/protocol.mjs';
import plan from './functions/firemask-v2/lab-anchor-plan.json' with {type:'json'};
async function fixture(){
 const {frame,challenge}=checkpointFixture(),at=Date.parse(frame.packet.sample_time);
 const generated=await Promise.all([['mask','LAB-05'],...['A1','A2','A3','A4','A5'].map(a=>['anchor',a])].map(([r,s])=>createLabKey(r,s)));
 const keys=generated.map(k=>({...k,run_id:frame.packet.stream_id.slice(4),source_mode:'synthetic_fixture',valid_from:new Date(at-1000).toISOString(),expires_at:new Date(at+60000).toISOString(),revoked_at:null}));
 const signed=await signLabFrame(frame,keys,challenge),credentials=keys.map(({private_jwk,...p})=>p);
 const input={packet:signed.packet,raw_body:signed.raw_body,received_at:new Date(at+500).toISOString()};
 return {signed,challenge,keys,credentials,input};
}
await test('Mask and per-anchor Ed25519 signatures reject tampering and credential substitution',async t=>{
 const f=await fixture();
 const check=(sources=f.signed.sources,input=f.input,credentials=f.credentials,challenge=f.challenge)=>verifyLabAuthentication(input,sources,challenge,credentials);
 assert.equal((await check()).state,'supported');
 assert.deepEqual(await auditLabSignatures({...f.input,sources:f.signed.sources,challenge:f.challenge},f.credentials),{mask_valid:true,anchors_valid:true});
 const a=f.signed.sources.find(s=>s.kind==='mask_auth'),p=f.input.packet;
 await t.test('Signatures interoperate with the independent Node crypto API',()=>{
  const fields=['firemask-mask-v1',a.key_id,p.source_mode,p.device_id,p.stream_id,p.seq,a.packet_digest,a.challenge_id,a.radio_tag_id,a.checkpoint_id];
  assert.equal(nodeVerify(null,Buffer.from(JSON.stringify(fields)),createPublicKey({key:f.credentials.find(k=>k.key_id===a.key_id).public_jwk,format:'jwk'}),Buffer.from(a.signature,'base64url')),true);
 });
 for(const [label,change,expected] of [
  ['missing mask signature',s=>s.filter(x=>x.kind!=='mask_auth'),'mask_rejected'],
  ['duplicate mask envelope',s=>[...s,{...s.find(x=>x.kind==='mask_auth')}],'mask_rejected'],
  ['disabled signature algorithm',s=>{s.find(x=>x.kind==='mask_auth').algorithm='none';return s;},'mask_rejected'],
  ['rewritten nonce',s=>{s.find(x=>x.kind==='mask_auth').challenge_id=crypto.randomUUID();return s;},'mask_rejected'],
  ['rewritten radio identity',s=>{s.find(x=>x.kind==='mask_auth').radio_tag_id='radio-LAB-06';return s;},'mask_rejected'],
  ['rewritten checkpoint',s=>{s.find(x=>x.kind==='floor_checkpoint').checkpoint_id='tower-a-cp-08';return s;},'mask_rejected'],
  ['unknown key plus caller-provided public key',s=>{const x=s.find(x=>x.kind==='mask_auth');x.key_id=crypto.randomUUID();x.public_jwk=f.credentials[0].public_jwk;return s;},'mask_rejected'],
  ['anchor signing key impersonates a mask',s=>{s.find(x=>x.kind==='mask_auth').key_id=f.credentials.find(k=>k.role==='anchor').key_id;return s;},'mask_rejected'],
  ['tampered signed range',s=>{s.find(x=>x.kind==='mask_ranging').ranges[0].distance_m+=.01;return s;},'anchor_rejected'],
  ['tampered signed uncertainty',s=>{s.find(x=>x.kind==='mask_ranging').ranges[0].uncertainty_m+=.01;return s;},'anchor_rejected'],
  ['tampered signed source identity',s=>{s.find(x=>x.kind==='mask_ranging').source_id='different-service';return s;},'anchor_rejected'],
  ['mask key impersonates an anchor',s=>{s.find(x=>x.kind==='mask_ranging').ranges[0].key_id=a.key_id;return s;},'anchor_rejected'],
  ['missing anchor signature',s=>{delete s.find(x=>x.kind==='mask_ranging').ranges[0].signature;return s;},'anchor_rejected'],
  ['signature copied from another anchor',s=>{const rs=s.find(x=>x.kind==='mask_ranging').ranges;rs[0].signature=rs[1].signature;return s;},'anchor_rejected'],
  ['mask range signature reused as placement survey',s=>{s.find(x=>x.kind==='checkpoint_placement').ranges[0].signature=s.find(x=>x.kind==='mask_ranging').ranges[0].signature;return s;},'anchor_rejected'],
 ])await t.test(label,async()=>assert.equal((await check(change(structuredClone(f.signed.sources)))).state,expected));
 await t.test('Every raw byte is authenticated and parsed packet matches those bytes',async()=>{
  assert.equal((await check(f.signed.sources,{...f.input,raw_body:f.input.raw_body+' '})).state,'mask_rejected');
  const changed=structuredClone(f.input);changed.packet.position.altitude_m+=8;assert.equal((await check(f.signed.sources,changed)).state,'mask_rejected');
 });
 await t.test('Expired, revoked, cross-run and cross-device keys are rejected despite valid signatures',async()=>{
  for(const patch of [{expires_at:f.input.received_at},{revoked_at:f.input.received_at},{run_id:crypto.randomUUID()},{subject_id:'LAB-06'}]){
   const credentials=f.credentials.map(k=>k.key_id===a.key_id?{...k,...patch}:k);
   assert.equal((await check(f.signed.sources,f.input,credentials)).mask.valid,false);
  }
  const after=f.credentials.map(k=>k.key_id===a.key_id?{...k,revoked_at:new Date(Date.parse(f.input.received_at)+1).toISOString()}:k);
  assert.equal((await check(f.signed.sources,f.input,after)).mask.valid,true,'Revocation policy preserves evidence accepted before the server cutoff');
 });
 await t.test('Revoked anchor rejects location without invalidating the signed mask',async()=>{
  const credentials=f.credentials.map(k=>k.subject_id==='A1'?{...k,revoked_at:f.input.received_at}:k);
  const v=await check(f.signed.sources,f.input,credentials);assert.equal(v.mask.valid,true);assert.equal(v.anchors.valid,false);
 });
});

const experiments=[];
const makeRanges=(point,uncertainty_m)=>Object.entries(plan.anchors).map(([anchor_id,a])=>({anchor_id,distance_m:Math.hypot(...a.map((x,j)=>x-point[j])),uncertainty_m}));
function coherentForgery(row){
 const packet=JSON.parse(row.raw_body);packet.position.altitude_m+=8;row.raw_body=stablePacketJson(packet);
 const cp=row.sources.find(s=>s.kind==='floor_checkpoint'),height=row.sources.find(s=>s.kind==='height_reference'),survey=row.sources.find(s=>s.kind==='checkpoint_placement'),sight=row.sources.find(s=>s.kind==='mask_ranging');
 height.height_m+=8;cp.checkpoint_id='tower-a-cp-08';survey.checkpoint_id=cp.checkpoint_id;sight.checkpoint_id=cp.checkpoint_id;
 survey.ranges=makeRanges([6,8,22.9],.02);
 sight.ranges=makeRanges([6.5,8.4,21.65],.025).map(r=>({...r,radio_tag_id:sight.radio_tag_id,challenge_id:sight.challenge_id}));
 return packet;
}
await test('Authenticated cloud pipeline rejects the old forgery and authorized false data through the separate building feed',async t=>{
 const h=await pipelineHarness();t.after(()=>h.db.close());
 await t.test('Key enrollment, rotation and revocation use private registry state',async()=>{
  const start=await h.rpc('fm_pipeline_lab_control',{p_request:{action:'start',scenario:'combined',mask_count:20,actor:'key-rotation-test',operation_id:crypto.randomUUID()}}),run=await h.rpc('fm_pipeline_lab_claim');
  const first=await createLabKey('mask','LAB-05');await h.rpc('fm_pipeline_lab_register_keys',{p_run:start.run_id,p_lease:run.lease_id,p_keys:[first]});
  await assert.rejects(h.rpc('fm_pipeline_lab_signing_keys',{p_run:start.run_id,p_lease:crypto.randomUUID()}),/lab_lease_lost/);
  await h.rpc('fm_pipeline_lab_revoke_key',{p_run:start.run_id,p_lease:run.lease_id,p_key:first.key_id,p_reason:'Credential rotated in an isolated test'});
  const second=await createLabKey('mask','LAB-05');await h.rpc('fm_pipeline_lab_register_keys',{p_run:start.run_id,p_lease:run.lease_id,p_keys:[second]});
  const pub=await h.rpc('fm_pipeline_lab_public_keys',{p_run:start.run_id});assert.equal(pub.length,2);assert.ok(pub.every(k=>!Object.hasOwn(k,'private_jwk')));
  const {frame,challenge}=checkpointFixture();frame.packet.stream_id='lab-'+start.run_id;challenge.stream_id=frame.packet.stream_id;
  for(const key of [first,second]){
   const signed=await signLabFrame(frame,[key],challenge,{maskOnly:true});
   const result=await verifyLabAuthentication({packet:signed.packet,raw_body:signed.raw_body,received_at:new Date().toISOString()},signed.sources,challenge,pub);
   assert.equal(result.mask.valid,key.key_id===second.key_id);
  }
  await assert.rejects(h.db.query('update public.fm_lab_signers set revoked_at=null where key_id=$1',[first.key_id]),/lab_key_immutable/);
  await h.rpc('fm_pipeline_lab_control',{p_request:{action:'stop'}});
 });
 await t.test('A scoring interruption recovers after the run enters draining with a revoked fixture key',async()=>{
  const start=await h.rpc('fm_pipeline_lab_control',{p_request:{action:'start',scenario:'device_auth',mask_count:40,actor:'auth-recovery-test',operation_id:crypto.randomUUID()}});
  let interrupted=false;
  const rpc=async(name,args)=>{if(name==='fm_pipeline_lab_save_score'&&!interrupted){interrupted=true;return false;}return h.rpc(name,args);};
  for(let i=0;i<8;i++)assert.equal((await advanceLab(rpc,{ticks:3,paceMs:0,wait:async()=>{}})).error,null);
  assert.equal((await h.rpc('fm_pipeline_lab_report',{p_run:start.run_id})).status,'draining');
  assert.equal((await advanceLab(h.rpc,{ticks:1})).error,null);
  const final=await h.rpc('fm_pipeline_lab_report',{p_run:start.run_id});assert.equal(final.status,'completed');assert.equal(final.scorecard.passed_checks,final.scorecard.total_checks);
 });
 for(const kind of ['aggregator_forgery','mask_key_only','authorized_false_data','unsigned_sos','valid_sos_bad_anchor'])await t.test(kind,async()=>{
  const target=kind==='valid_sos_bad_anchor'?'LAB-01':'LAB-05';
  const start=await h.rpc('fm_pipeline_lab_control',{p_request:{action:'start',scenario:kind==='valid_sos_bad_anchor'?'offline_sos':'combined',mask_count:20,actor:'auth-regression',operation_id:crypto.randomUUID()}});
  const rpc=async(name,args)=>{
   if(name==='fm_pipeline_lab_stage'){
    args=structuredClone(args);const row=args.p_batch.find(r=>r.device_id===target);
    if(['aggregator_forgery','mask_key_only','authorized_false_data'].includes(kind)){
     const packet=coherentForgery(row);
     if(kind!=='aggregator_forgery'){
      const keys=await h.rpc('fm_pipeline_lab_signing_keys',{p_run:start.run_id,p_lease:args.p_lease});
      const challenge=(await h.db.query('select * from public.fm_lab_challenges where run_id=$1 and device_id=$2 and seq=$3',[start.run_id,target,packet.seq])).rows[0];
      const signed=await signLabFrame({packet,sources:row.sources,link_up:true},keys,challenge,{maskOnly:kind==='mask_key_only'});
      row.raw_body=signed.raw_body;row.sources=signed.sources;
     }
    }else if(args.p_tick===9){
     const packet=JSON.parse(row.raw_body);packet.events=[{event_id:'auth-challenge-sos',kind:'manual_alarm',state:'pressed',occurred_at:packet.sample_time}];row.raw_body=stablePacketJson(packet);
     if(kind==='valid_sos_bad_anchor'){
      const keys=await h.rpc('fm_pipeline_lab_signing_keys',{p_run:start.run_id,p_lease:args.p_lease});
      const challenge=(await h.db.query('select * from public.fm_lab_challenges where run_id=$1 and device_id=$2 and seq=$3',[start.run_id,target,packet.seq])).rows[0];
      const signed=await signLabFrame({packet,sources:row.sources,link_up:true},keys,challenge);row.raw_body=signed.raw_body;row.sources=signed.sources;
      row.sources.find(s=>s.kind==='mask_ranging').ranges[0].signature='x'.repeat(86);
     }
    }
   }
   const value=await h.rpc(name,args);
   if(name==='fm_pipeline_lab_stage'&&args.p_tick===9&&['unsigned_sos','valid_sos_bad_anchor'].includes(kind)){
    const before=(await h.db.query('select count(*) as n from public.fm_lab_cases where run_id=$1 and device_id=$2',[start.run_id,target])).rows[0].n;
    assert.equal(before,0,'An unverified intake row cannot open a trusted SOS case before signature processing');
   }
   return value;
  };
  for(let i=0;i<24;i++)assert.equal((await advanceLab(rpc,{ticks:1,wait:async()=>{}})).error,null);
  const report=await h.rpc('fm_pipeline_lab_report',{p_run:start.run_id});
  const rows=(await h.db.query("select seq,fusion from public.fm_lab_readings where run_id=$1 and device_id=$2 order by seq",[start.run_id,target])).rows;
  const truth=String((Number(target.slice(4))-1)%10+1),wrong=rows.filter(r=>r.fusion.current.estimate.floors.length&&!r.fusion.current.estimate.floors.includes(truth)).length,withheld=rows.filter(r=>!r.fusion.current.estimate.floors.length).length;
  if(kind==='authorized_false_data'){
   assert.equal(wrong,0);assert.equal(withheld,24);assert.ok(rows.every(r=>r.fusion.authentication.state==='supported'));
   assert.ok(rows.every(r=>r.fusion.building_observer.state==='disagreement'));
   assert.equal(report.scorecard.passed_checks,report.scorecard.total_checks);
  }else if(['aggregator_forgery','mask_key_only'].includes(kind)){assert.equal(wrong,0);assert.equal(withheld,24);assert.equal(report.scorecard.passed_checks,report.scorecard.total_checks);}
  else{
   const cases=(await h.db.query("select count(*) as n from public.fm_lab_cases where run_id=$1 and device_id=$2",[start.run_id,target])).rows[0].n;
   assert.equal(cases,kind==='valid_sos_bad_anchor'?1:0);
   const snap=await h.rpc('fm_pipeline_lab_snapshot',{p_run:start.run_id});
   assert.equal(snap.unverified_sos.filter(r=>r.device_id===target).length,kind==='unsigned_sos'?1:0);
   if(kind==='valid_sos_bad_anchor'){const sosRow=rows.find(r=>r.seq===10);assert.equal(sosRow.fusion.authentication.mask.valid,true);assert.deepEqual(sosRow.fusion.current.estimate.floors,[]);}
  }
  const publicKeys=await h.rpc('fm_pipeline_lab_public_keys',{p_run:start.run_id});assert.ok(publicKeys.every(k=>!Object.hasOwn(k,'private_jwk')&&!Object.hasOwn(k.public_jwk,'d')));
  const priv=(await h.db.query("select relrowsecurity,has_table_privilege('anon','public.fm_lab_signers','select') as public_read from pg_class where relname='fm_lab_signers'")).rows[0];assert.equal(priv.relrowsecurity,true);assert.equal(priv.public_read,false);
  experiments.push({kind,target_device:target,targeted_packets:24,withheld,wrong_emitted:wrong,states:rows.map(r=>r.fusion.authentication.state),scorecard:report.scorecard});
 });
});
if(process.env.FIREMASK_AUTH_REPORT)writeFileSync(process.env.FIREMASK_AUTH_REPORT,JSON.stringify({checked_at:new Date().toISOString(),environment:'Isolated PostgreSQL + real Ed25519 fixture signatures + independent signature grader',experiments,
 limitation:'Authorized signers can sign false data. Exercise private keys are colocated in the cloud simulator, not physical secure elements. Relay resistance and physical radio identity are unvalidated.'},null,2));
