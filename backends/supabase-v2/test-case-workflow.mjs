import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pipelineHarness} from './pipeline-harness.mjs';
import {simulationPacket} from './functions/firemask-v2/simulation.mjs';
import {drainQueue} from './functions/firemask-v2/processor.mjs';

test('SOS requires acknowledgement and explicit observed outcome; retried actions are idempotent and reopening preserves history',async()=>{
  const h=await pipelineHarness();
  try{
    const packet=simulationPacket({device_id:'SIM-SHENZHEN-01',stream_id:'case-workflow',scenario:'dropout',next_seq:14});packet.observations=[];
    assert.equal((await h.send('/sos',packet)).status,202);await drainQueue(h.rpc);
    let c=(await h.rpc('fm_pipeline_snapshot')).cases[0];
    assert.equal(c.workflow_status,'open');assert.equal(c.resolved_at,null);assert.equal(c.timeline.length,1);
    const action={action:'resolve',case_id:c.id,operation_id:crypto.randomUUID(),outcome:'exit_confirmed',note:'Observer confirmed the synthetic wearer at the marked exit.',actor:'test-operator'};
    const send=p=>h.send('/admin/pipeline/case-action',p,'dashboard-admin');
    assert.equal((await send(action)).status,409,'Acknowledgement is required first');
    assert.equal((await h.send('/admin/evacuation/ack',{case_id:c.id,actor:'test-operator'},'dashboard-admin')).status,200);
    assert.equal((await send(action)).status,200);
    assert.equal((await send(action)).body.duplicate,true);
    assert.equal((await send({...action,note:'Changed request at the same operation ID.'})).status,409);
    c=(await h.rpc('fm_pipeline_snapshot')).cases[0];
    assert.equal(c.workflow_status,'resolved');assert.equal(c.outcome,'exit_confirmed');assert.equal(c.timeline.length,3);
    assert.equal((await send({...action,operation_id:crypto.randomUUID()})).status,409,'Resolution cannot silently overwrite the earlier outcome');
    const reopen={...action,action:'reopen',outcome:null,note:'Observer corrected the simulated exit confirmation.',operation_id:crypto.randomUUID()};
    assert.equal((await send(reopen)).status,200);
    c=(await h.rpc('fm_pipeline_snapshot')).cases[0];
    assert.equal(c.workflow_status,'acknowledged');assert.equal(c.outcome,null);assert.equal(c.timeline.length,4);
    assert.equal(c.timeline[2].outcome,'exit_confirmed','Earlier observation is retained after correction');
    assert.equal((await send({...action,operation_id:crypto.randomUUID(),outcome:'test_completed'})).status,200);
    assert.equal((await send({...reopen,operation_id:crypto.randomUUID(),note:'short'})).status,422);
    assert.equal((await h.send('/admin/pipeline/case-action',action,'dashboard-read')).status,401);
    for(const role of ['anon','authenticated']){
      const row=(await h.db.query("select has_function_privilege($1,'public.fm_pipeline_case_action(jsonb)','execute') rpc,has_table_privilege($1,'public.fm_pipeline_case_actions','select') history,has_table_privilege($1,'public.fm_pipeline_case_outcomes','update') outcomes",[role])).rows[0];
      assert.deepEqual(row,{rpc:false,history:false,outcomes:false});
    }
  }finally{await h.db.close();}
});
