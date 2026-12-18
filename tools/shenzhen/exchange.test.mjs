import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exampleBundle,correlate,handoff,exerciseReceipt} from '../../lib/shenzhen/partner-exchange.mjs';

test('matching source identities permit a training packet while preserving independent floor evidence',()=>{
  const bundle=exampleBundle('matched');
  assert.equal(correlate(bundle).state,'proposed');
  const packet=handoff(bundle);
  assert.equal(packet.facilityAlarm.floor,'7');
  assert.equal(packet.wearerEvidence.likelyFloor,null);
  assert.deepEqual(packet.wearerEvidence.lastKnown.floors,['8','9']);
  assert.equal(packet.incidentReference,bundle.dispatch.id);
  assert.equal(packet.environment,'training_only');
  assert.deepEqual(packet.correlation.sourceEventIds,[bundle.panel.id,bundle.dispatch.id,bundle.mask.id]);
  assert.equal(exerciseReceipt(packet).incidentReference,bundle.dispatch.id);
});

test('ambiguous, conflicting, delayed, and stale evidence cannot generate a handoff',()=>{
  for(const [id,state] of [['ambiguous','review'],['different','separate']]){
    const bundle=exampleBundle(id);
    assert.equal(correlate(bundle).state,state);
    assert.equal(handoff(bundle),null);
  }
  const old=exampleBundle('matched');
  old.mask.lastKnown.at='2026-11-14T00:00:00.000Z';
  assert.equal(correlate(old).state,'review');
  assert.equal(handoff(old),null);
  const delayed=exampleBundle('matched');
  delayed.panel.at='2026-11-14T00:15:00.000Z';
  assert.equal(correlate(delayed).state,'separate');
  assert.equal(handoff(delayed),null);
});
