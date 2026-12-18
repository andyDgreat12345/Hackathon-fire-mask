import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { replay } from '../../lib/shenzhen/replay.mjs';
import { scenarios } from '../../lib/shenzhen/replay-data.mjs';
import { modelHeight } from '../../lib/shenzhen/floorlab.mjs';
import { validateReport } from '../../backends/supabase-v2/functions/firemask-v2/protocol.mjs';
import { makeWireReport } from './wire-report.mjs';

test('exported Floor Lab matches Python probes including missing features',()=>{
  const {values,results}=JSON.parse(readFileSync(new URL('../../lib/shenzhen/floor-model-probes.json',import.meta.url)));
  for(let i=0;i<values.length;i++) assert.ok(Math.abs(modelHeight(values[i])-results[i])<1e-10);
});

test('GPS dropout ages the last fix while readings and SOS continue, then reacquires',()=>{
  const s=scenarios.find(s=>s.id==='dropout');
  const d=replay(s,s.sos,'median');
  assert.equal(d.frame.fix,null);
  assert.equal(d.location.signal,'lost');
  assert.deepEqual(d.location.estimate.floors,[]);
  assert.equal(d.lastFix.fix.at,8);
  assert.ok(d.lastFix.estimate.floors.includes('8'));
  assert.ok(d.frame.tvoc>0);
  assert.equal(d.incident.id,'dropout-sos-1');
  const r=replay(s,s.seconds,'median');
  assert.equal(r.location.signal,'fix');
  assert.equal(r.incident.id,d.incident.id);
  assert.equal(r.timeline.filter(e=>e.label==='Manual SOS received').length,1);
});

test('overlapping uncertainty cannot generate a floor estimate; SOS stays independent',()=>{
  const s=scenarios.find(s=>s.id==='ambiguous');
  for(const method of ['median','ai']){
    const d=replay(s,s.sos,method);
    assert.deepEqual(d.location.candidates,['tower-a','tower-b']);
    assert.equal(d.location.estimate.state,'unknown');
    assert.ok(d.incident);
  }
});

test('both methods cover all usable scripted fixes and use the same denominator',()=>{
  for(const s of scenarios){
    const r=replay(s,s.seconds,'median');
    assert.ok(r.compare.ai.covered > 0);
    for(const c of Object.values(r.compare)) {
      assert.equal(c.covered,c.emitted);
      assert.equal(c.emitted+c.unknown,s.seconds+1);
    }
  }
});

test('the same replay frames produce valid receiver payloads with synthetic origin',()=>{
  const now=new Date().toISOString();
  for(const s of scenarios){
    const report=makeWireReport(replay(s,s.sos,'median').frame,{time:now,streamId:'test-run'});
    assert.deepEqual(validateReport(report),{ok:true});
    assert.equal(report.source_mode,'synthetic_fixture');
    assert.equal(report.events[0].kind,'manual_alarm');
    assert.equal(report.position.fix_valid,s.id!=='dropout');
  }
});
