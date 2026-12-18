import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {forestScore} from './functions/firemask-v2/forest.mjs';
import {assessAnomaly} from './functions/firemask-v2/anomaly.mjs';
import {buildFeatures} from './functions/firemask-v2/features.mjs';
import {simulationPacket} from './functions/firemask-v2/simulation.mjs';
import {pipelineHarness} from './pipeline-harness.mjs';
import {drainQueue} from './functions/firemask-v2/processor.mjs';
const root=new URL('../../tools/learning/',import.meta.url);
const model=JSON.parse(readFileSync(new URL('./functions/firemask-v2/anomaly-model.json',import.meta.url)));

test('portable trained forest matches independent Python scores on held-out probes',()=>{
 const probes=JSON.parse(readFileSync(new URL('parity-probes.json',root)));
 assert.equal(probes.length,120);
 for(const p of probes)assert.ok(Math.abs(forestScore(model,p.vector)-p.score)<1e-10);
 const evaluation=JSON.parse(readFileSync(new URL('evaluation.json',root)));
 assert.equal(evaluation.manifest.scope,'synthetic');assert.equal(evaluation.manifest.model_kind,'random_forest_classifier');
 assert.equal(typeof evaluation.model_test.fn,'number');assert.equal(typeof evaluation.model_test.fp,'number');
 assert.ok(evaluation.model_test.tp+evaluation.model_test.fn>0&&evaluation.model_test.tn+evaluation.model_test.fp>0,'Both positive and normal test denominators must remain visible');
 assert.equal(evaluation.manifest.training_windows>0,true);
});

test('features are causal and immutable; insufficient history and physical sources abstain',()=>{
 const start=Date.now()-15000;
 const history=Array.from({length:12},(_,i)=>simulationPacket({device_id:'SIM-SHENZHEN-01',stream_id:'learn-test',next_seq:i+1,scenario:'clear'},start+i*1100));
 const packet=history.at(-1),original=structuredClone(history),context={packet,history,receivedAt:new Date().toISOString()};
 const base=buildFeatures(context);
 const future={...packet,seq:99};future.observations=structuredClone(packet.observations);future.observations[0].value=65000;
 assert.deepEqual(buildFeatures({...context,history:[...history,future]}),base);assert.deepEqual(history,original);
 assert.equal(assessAnomaly({...context,packet:history[1],history:history.slice(0,2)}).status,'insufficient_history');
 const physical=history.map(p=>({...p,source_mode:'gateway_live'}));
 const p=assessAnomaly({...context,packet:physical.at(-1),history:physical});assert.equal(p.status,'not_applicable');assert.equal(p.score,null);assert.equal(p.feature_status,'ready');
 const s=assessAnomaly(context);assert.equal(s.status,'scored');assert.ok(s.score>=0&&s.score<=1);assert.equal(s.shadow,true);
});

test('review revisions, retry integrity, frozen export and source provenance run through signed APIs',async()=>{
 const h=await pipelineHarness();
 try{
  const start=Date.now()-2000;
  for(let seq=1;seq<=13;seq++){
   const p=simulationPacket({device_id:'SIM-SHENZHEN-01',stream_id:'review-stream',next_seq:seq,scenario:'quality'},start+seq*100);
   await h.allowNext();assert.equal((await h.send('/reports',p)).status,202);
  }
  await drainQueue(h.rpc,{limit:64});
  const response=await h.send('/learning/snapshot',null,'dashboard-read');assert.equal(response.status,200);const snapshot=response.body;assert.equal(snapshot.items.length,13);
  const item=snapshot.items[0];assert.equal(item.analysis.anomaly.status,'scored');assert.ok(item.analysis.brief.facts.every(f=>f.source.seq<=item.seq));
  const request={input_id:item.input_id,operation_id:crypto.randomUUID(),label:'normal',note:'Independent synthetic test observation with a recorded fixture reference.',reference:'synthetic-fixture:test-learning',hardware_revision:'simulation-v1',training_approved:true,origin:'site_operator',actor:'test-operator'};
  const send=p=>h.send('/admin/learning/review',p,'dashboard-admin');
  assert.equal((await send({...request,origin:'verification'})).status,422);
  assert.equal((await send({...request,reference:''})).status,422);
  assert.equal((await send({...request,label:'insufficient_evidence'})).status,422);
  const saved=await send(request);assert.equal(saved.status,200);assert.equal(saved.body.review.source_mode,'synthetic_fixture');
  assert.equal((await send(request)).body.duplicate,true);
  assert.equal((await send({...request,note:'Changed evidence at the same operation ID.'})).status,409);
  assert.equal((await h.send('/admin/learning/review',request,'dashboard-read')).status,401);
  assert.equal((await send({...request,source_mode:'device_live'})).status,422);
  const exported=await h.rpc('fm_pipeline_learning_export',{p_after:'0',p_limit:1,p_as_of:null});
  assert.equal(exported.rows.length,1);assert.equal(exported.rows[0].physical_training_eligible,false);assert.equal(exported.rows[0].source_mode,'synthetic_fixture');
  const correction={...request,operation_id:crypto.randomUUID(),label:'mapping_error',note:'Corrected independent observation; preserve the first review.'};
  assert.equal((await send(correction)).status,200);
  const frozen=await h.rpc('fm_pipeline_learning_export',{p_after:'0',p_limit:100,p_as_of:exported.as_of_review_id});assert.equal(frozen.rows[0].label,'normal');
  const latest=await h.rpc('fm_pipeline_learning_export',{p_after:'0',p_limit:100,p_as_of:null});assert.equal(latest.rows[0].label,'mapping_error');
  const after=(await h.send('/learning/snapshot',null,'dashboard-read')).body;assert.equal(after.counts.approved_synthetic,1);assert.equal(after.counts.approved_physical,0);assert.equal(after.items[0].review_history.length,2);
  assert.equal((await h.send('/learning/export?after=0&limit=100',null,'dashboard-read')).status,200);
  assert.equal((await h.send('/learning/export?after=0&after=1',null,'dashboard-read')).status,400);
  for(const role of ['anon','authenticated']){
   const row=(await h.db.query("select has_function_privilege($1,'public.fm_pipeline_learning_review(jsonb)','execute') rpc,has_table_privilege($1,'public.fm_pipeline_learning_reviews','insert') write,has_table_privilege($1,'public.fm_pipeline_learning_reviews','select') read",[role])).rows[0];assert.deepEqual(row,{rpc:false,write:false,read:false});
  }
 }finally{await h.db.close();}
});
