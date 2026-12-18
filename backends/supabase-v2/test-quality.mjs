import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assessDataQuality} from './functions/firemask-v2/quality.mjs';
import {simulationPacket} from './functions/firemask-v2/simulation.mjs';
import {simulateBatch} from './functions/firemask-v2/worker.mjs';
import {drainQueue} from './functions/firemask-v2/processor.mjs';
import {pipelineHarness} from './pipeline-harness.mjs';
const origin=Date.parse('2026-11-18T12:00:00.000Z');
const sample=(seq,scenario='clear')=>simulationPacket({device_id:'SIM-SHENZHEN-01',stream_id:'quality-test',scenario,next_seq:seq},origin+seq*1000);
const assess=(packet,history,extra={})=>assessDataQuality({packet,history,receivedAt:packet.sample_time,...extra});

test('quality checks preserve raw packets and distinguish stable sensors, a spike and invalid sensor states',()=>{
  const history=Array.from({length:8},(_,i)=>sample(i+1));history.forEach(p=>{p.observations[0].value=120;});
  const constant=assess(history.at(-1),history);
  assert.ok(constant.findings.some(f=>f.code==='unchanged_channel'&&f.severity==='info'));
  assert.ok(!constant.findings.some(f=>f.channel==='battery_percent'),'Stable battery charge is normal');
  const spike=sample(9);spike.observations[0].value=5000;const original=structuredClone(spike);
  const quality=assess(spike,[...history,spike]);
  assert.equal(quality.current_status,'review');assert.ok(quality.findings.some(f=>f.code==='abrupt_change'));
  assert.deepEqual(spike,original);
  const warming=sample(10);warming.observations[0].state='warming_up';warming.observations[0].value=null;
  const q=assess(warming,[...history,warming]);assert.ok(q.findings.some(f=>f.code==='channel_not_valid'));
  assert.ok(!q.findings.some(f=>f.code==='abrupt_change'));
});

test('metadata, clock, transport, position and model findings have evidence and suggested checks',()=>{
  const old=sample(1),p=sample(4);p.health.dropped_reports=3;p.health.queued_reports=2;
  p.position.horizontal_uncertainty_m=null;p.position.altitude_datum='mean_sea_level_m';
  p.position.fix_time=new Date(Date.parse(p.sample_time)-8000).toISOString();
  const q=assess(p,[old,p],{receivedAt:new Date(Date.parse(p.sample_time)+20000).toISOString(),location:{estimate:{floors:['5']},baseline:{floors:['8']}}});
  const codes=q.findings.map(f=>f.code);
  for(const code of ['late_delivery','sequence_gap','sender_drops','sender_backlog','horizontal_uncertainty_missing','height_reference_mismatch','fix_time_mismatch','model_disagreement'])assert.ok(codes.includes(code),code);
  assert.ok(q.findings.every(f=>f.recommendation&&f.message&&f.sample_seq&&f.evidence));
  const ahead=assess(p,[p],{receivedAt:new Date(Date.parse(p.sample_time)-4000).toISOString()});assert.ok(ahead.findings.some(f=>f.code==='clock_ahead'));
  const moved=sample(2);moved.position.longitude+=.02;
  assert.ok(assess(moved,[old,moved]).findings.some(f=>f.code==='position_jump'));
});

test('diagnostics exclude later sequences, other devices and old firmware baselines; history is bounded',()=>{
  const p=sample(2),future=sample(8);future.observations[0].value=60000;
  const other={...sample(1),device_id:'OTHER'},firmware={...sample(1),firmware_version:'old'};
  const q=assess(p,[other,firmware,p,future],{previous:{stream_id:p.stream_id,seq:8,quality:{recent_findings:[{code:'future',sample_seq:8}]}}});
  assert.equal(q.baseline_samples,0);assert.ok(!q.recent_findings.some(f=>f.code==='future'));
  const far=sample(30),prev={stream_id:far.stream_id,seq:29,quality:{recent_findings:[{code:'ancient',sample_seq:1,channel:null}]}};
  assert.ok(!assess(far,[far],{previous:prev}).recent_findings.some(f=>f.code==='ancient'));
});

test('the quality scenario runs through signed intake, saves diagnostics and retains one SOS without changing raw values',async()=>{
  const h=await pipelineHarness();
  try{
    const start=await h.send('/admin/pipeline/control',{action:'start',scenario:'quality',actor:'quality-test'},'dashboard-admin');assert.equal(start.status,200);
    const fetcher=async(url,options)=>{await h.allowNext();return h.handler(new Request(url,options));};
    for(let i=0;i<4;i++)await simulateBatch(h.rpc,{projectUrl:h.base,fetcher,wait:async()=>{}});
    await drainQueue(h.rpc,{limit:64});
    const s=await h.rpc('fm_pipeline_snapshot');assert.equal(s.run.status,'completed');assert.equal(s.queue.done,25);assert.equal(s.cases.length,1);
    const c=s.cases[0];assert.equal(c.analysis.observations[0].value,5000);assert.ok(c.analysis.quality.findings.some(f=>f.code==='abrupt_change'));
    assert.ok(c.analysis.current.estimate.floors.includes('5'),'A TVOC spike does not suppress height-based floor estimation or SOS');
    const {rows}=await h.db.query('select i.seq,i.packet,e.result from public.fm_pipeline_inputs i join public.fm_pipeline_estimates e using(input_id) order by i.seq');
    const flags=new Set(rows.flatMap(r=>r.result.quality.findings.map(f=>f.code)));
    for(const code of ['abrupt_change','channel_not_valid','fix_time_mismatch','height_reference_mismatch','horizontal_uncertainty_missing','late_delivery','sender_drops'])assert.ok(flags.has(code),code);
    assert.equal(rows.find(r=>r.seq===13).packet.observations[0].value,5000);
    assert.equal(s.devices[0].result.quality.recent_status,'review');
  }finally{await h.db.close();}
});
