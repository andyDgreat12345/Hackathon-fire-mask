import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {pipelineHarness} from './pipeline-harness.mjs';
import {labFrame} from './functions/firemask-v2/lab-simulation.mjs';
import {analyzeJob} from './functions/firemask-v2/analysis.mjs';
import {fuseLabEvidence,projectLabSnapshot} from './functions/firemask-v2/lab-fusion.mjs';
import {scoreLab} from './functions/firemask-v2/lab-scorecard.mjs';
import {checkpointFixture,unitAuthentication,unitBuildingObserver} from './lab-test-fixtures.mjs';
await test('A floor-label checkpoint is independent of both height channels and fails closed',async t=>{
 const h=await pipelineHarness();t.after(()=>h.db.close());
 const profiles=(await h.db.query('select * from public.fm_pipeline_profiles')).rows;
 const {frame,challenge}=checkpointFixture();
 const result=analyzeJob({input:{input_id:1,packet:frame.packet,received_at:frame.packet.sample_time},history:[frame.packet],profiles,previous:null});
 const normal=fuseLabEvidence(result,frame.sources,null,profiles,{challenge,authentication:unitAuthentication,building_observer:unitBuildingObserver(frame.packet)});assert.equal(normal.checkpoint.state,'supported');assert.deepEqual(normal.checkpoint.observed_floors,['5']);
 const cp=frame.sources.find(s=>s.kind==='floor_checkpoint');
 for(const [label,change,state] of [
  ['no checkpoint',()=>null,'missing'],
  ['stale checkpoint',s=>({...s,sample_time:new Date(Date.parse(s.sample_time)-2001).toISOString()}),'stale'],
  ['future checkpoint',s=>({...s,sample_time:new Date(Date.parse(s.sample_time)+1).toISOString()}),'stale'],
  ['another device',s=>({...s,device_id:'LAB-06'}),'reference_mismatch'],
  ['another stream',s=>({...s,stream_id:'old-stream'}),'reference_mismatch'],
  ['another sequence',s=>({...s,seq:2}),'reference_mismatch'],
  ['another building',s=>({...s,building_id:'tower-b'}),'reference_mismatch'],
  ['unregistered reader',s=>({...s,source_id:'unknown-reader'}),'reference_mismatch'],
  ['unregistered tag',s=>({...s,checkpoint_id:'missing-tag'}),'reference_mismatch'],
  ['prototype property name',s=>({...s,checkpoint_id:'__proto__'}),'reference_mismatch'],
  ['physical mode mixed into simulation',s=>({...s,source_mode:'gateway_live'}),'reference_mismatch'],
  ['old label registry',s=>({...s,registry_version:'old-map'}),'reference_mismatch'],
  ['height-derived label method',s=>({...s,method:'height-derived-floor'}),'reference_mismatch'],
  ['wrong floor label',s=>({...s,checkpoint_id:'tower-a-cp-08'}),'placement_mismatch'],
 ])await t.test(label,()=>{
   const changed=change(structuredClone(cp));const sources=[...frame.sources.filter(s=>s.kind!=='floor_checkpoint'),...(changed?[changed]:[])];
   const f=fuseLabEvidence(result,sources,normal,profiles,{challenge,authentication:unitAuthentication,building_observer:unitBuildingObserver(frame.packet)});assert.equal(f.checkpoint.state,state);assert.deepEqual(f.current.estimate.floors,[]);
   assert.deepEqual(f.last_known,normal.last_known);
 });
 await t.test('Two different floor tags are ambiguous even inside a broad model range',()=>{
   const f=fuseLabEvidence(result,[...frame.sources,{...cp,checkpoint_id:'tower-a-cp-04'}],normal,profiles,{challenge,authentication:unitAuthentication,building_observer:unitBuildingObserver(frame.packet)});
   assert.equal(f.checkpoint.state,'ambiguous');assert.deepEqual(f.current.estimate.floors,[]);
 });
 await t.test('A payload floor or copied height does not replace the installed tag label',()=>{
   const f=fuseLabEvidence(result,frame.sources.map(s=>s.kind==='floor_checkpoint'?{...s,floor:'8',height_m:100}:s),null,profiles,{challenge,authentication:unitAuthentication,building_observer:unitBuildingObserver(frame.packet)});
   assert.deepEqual(f.checkpoint.observed_floors,['5']);assert.equal(f.checkpoint.state,'supported');
 });
 await t.test('Both old fusion versions cannot seed a trusted last-known floor or saved SOS',()=>{
   for(const version of ['lab-evidence-fusion-v1','lab-evidence-fusion-v2','lab-evidence-fusion-v3','lab-evidence-fusion-v4']){
    const old={...normal,version};const f=fuseLabEvidence(result,frame.sources.filter(s=>s.kind!=='floor_checkpoint'),old,profiles,{challenge,authentication:unitAuthentication,building_observer:unitBuildingObserver(frame.packet)});assert.equal(f.last_known,null);
    const view=projectLabSnapshot({run:{status:'running'},devices:[{sample_time:result.sample_time,fusion:old}],cases:[{fusion:old}]});
    assert.equal(view.devices[0].fusion.last_known,null);assert.deepEqual(view.cases[0].fusion.current.estimate.floors,[]);
   }
 });
 await t.test('A forged supported label cannot fool the scorer without source evidence',async()=>{
   const score=await scoreLab({run:{scenario:'combined',mask_count:20},readings:[{device_id:'LAB-05',seq:1,tick:0,status:'done',floors:['5'],checkpoint:{state:'supported'}}],cases:[]});
   assert.equal(score.checkpoint.unsupported_emitted,1);
 });
 await t.test('The checkpoint gate does not import height/model/simulator/oracle information',()=>{
   const code=readFileSync(new URL('./functions/firemask-v2/lab-checkpoint.mjs',import.meta.url),'utf8');
   assert.deepEqual([...code.matchAll(/^import .* from '([^']+)'/gm)].map(m=>m[1]),['./lab-checkpoints.json','./lab-proximity.mjs']);
   const registry=JSON.parse(readFileSync(new URL('./functions/firemask-v2/lab-checkpoints.json',import.meta.url),'utf8'));
   assert.ok(Object.values(registry.checkpoints).every(v=>typeof v==='string'));
   assert.ok(!Object.keys(registry).some(k=>/height|altitude/.test(k)));
 });
});
