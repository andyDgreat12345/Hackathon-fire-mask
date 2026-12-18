import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {buildFeatures} from '../../backends/supabase-v2/functions/firemask-v2/features.mjs';
import {simulationPacket} from '../../backends/supabase-v2/functions/firemask-v2/simulation.mjs';
import {assessDataQuality} from '../../backends/supabase-v2/functions/firemask-v2/quality.mjs';
const output=resolve(process.argv[2]??'../Learning-Lab');mkdirSync(output,{recursive:true});
const random=seed=>()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
// Final test seed reserved after feature/model design; development used a different test seed.
const definitions=[['train',90,20261118],['validation',30,20261119],['test',60,20261123]];
const kinds=['tvoc_spike','stale_fix','transport_delay','uncertainty','queue_drop','battery_jump'];
const rows=[];
for(const [split,sessions,seed] of definitions){
 const rng=random(seed);
 for(let session=0;session<sessions;session++){
  const injected=session%2===1,kind=injected?kinds[Math.floor(session/2)%kinds.length]:null;
  const stream_id=`${split}-session-${session}`,device_id=`SYNTH-${split}-${session%7}`,history=[],receipts={},ruleHistory=[];
  const center=90+rng()*100,charge=65+rng()*30,flat=session%9===0;
  let clock=Date.parse('2026-11-01T00:00:00.000Z')+session*300000;
  for(let seq=1;seq<=28;seq++){
   clock+=1200+Math.floor(rng()*600)+(seq%8===1?1000+Math.floor(rng()*2000):0);
   const p=simulationPacket({device_id,stream_id,next_seq:seq,scenario:'clear'},clock);p.events=[];
   p.observations[0].value=Math.round(center+(flat?0:(rng()-.5)*28)+(seq/28)*(rng()-.5)*10);
   p.observations[1].value=session%2?Math.round(charge-seq*.04):Math.round((charge-seq*.006)*10)/10;
   p.position.altitude_m=13.6+(rng()-.5)*.8;p.position.horizontal_uncertainty_m=7+rng()*15;
   p.position.vertical_uncertainty_m=.3+rng()*.8;p.position.fix_time=new Date(clock-Math.floor(rng()*1200)).toISOString();
   const latency=200+rng()*1300;let receipt=clock+latency;
   p.health.queued_reports=rng()<.02?1:0;p.health.dropped_reports=0;p.health.uptime_ms=seq*1100;
   if(injected&&seq===13){
    if(kind==='tvoc_spike')p.observations[0].value=4000+Math.floor(rng()*4000);
    if(kind==='stale_fix')p.position.fix_time=new Date(clock-12000-rng()*10000).toISOString();
    if(kind==='transport_delay')receipt+=25000+rng()*25000;
    if(kind==='uncertainty'){p.position.horizontal_uncertainty_m=150+rng()*500;p.position.vertical_uncertainty_m=15+rng()*20;}
    if(kind==='queue_drop'){p.health.queued_reports=10+Math.floor(rng()*20);p.health.dropped_reports=3+Math.floor(rng()*6);}
    if(kind==='battery_jump')p.observations[1].value=Math.max(0,charge-35);
   }
   history.push(p);receipts[String(seq)]=new Date(receipt).toISOString();const f=buildFeatures({packet:p,history,receivedAt:receipts[String(seq)],receipts});
   const q=assessDataQuality({packet:p,history:history.slice(-12),receivedAt:new Date(receipt).toISOString()});
   ruleHistory.push(q.current_status==='review');
   rows.push({split,session_id:stream_id,device_id,seq,source_mode:'synthetic_fixture',label_source:'simulation_ground_truth',
    injected_kind:kind,label:injected&&seq>=13&&seq<=24?'injected_pattern':'normal',rule_warning:q.current_status==='review',rule_window_warning:ruleHistory.slice(-12).some(Boolean),...f});
  }
 }
}
writeFileSync(output+'/training-fixtures.jsonl',rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
writeFileSync(output+'/dataset-manifest.json',JSON.stringify({generator:'mask-window-fixtures-v1',scope:'synthetic_fixture',splits:definitions.map(([split,sessions,seed])=>({split,sessions,seed})),
 rows:rows.length,labels:'Window contains an injected change; these are not physical sensor-fault labels.'},null,2)+'\n');
console.log(`Generated ${rows.length} synthetic windows in independent session splits: ${output}`);
