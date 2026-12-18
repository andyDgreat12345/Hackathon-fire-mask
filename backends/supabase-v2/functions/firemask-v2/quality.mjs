// Transparent data diagnostics. These review thresholds are not calibrated fire/safety thresholds.
export const QUALITY_VERSION='data-quality-v1';
const finite=Number.isFinite;
const time=t=>typeof t==='string'?Date.parse(t):NaN;
const median=values=>{const a=[...values].sort((a,b)=>a-b),i=Math.floor(a.length/2);return a.length%2?a[i]:(a[i-1]+a[i])/2;};
const channels={tvoc_ppb:300,eco2_ppm:500,ambient_temperature_c:15,sensor_die_temperature_c:15,
  optical_red_counts:1000,optical_ir_counts:1000,optical_green_counts:1000,battery_percent:25,battery_voltage_v:1};
const measurement=(packet,channel)=>packet.observations?.find(o=>o.channel===channel&&o.state==='valid'&&finite(o.value));
const distance=(a,b)=>{
  const dx=(a.longitude-b.longitude)*111320*Math.cos((a.latitude+b.latitude)/2*Math.PI/180);
  return Math.hypot(dx,(a.latitude-b.latitude)*111320);
};

export function assessDataQuality({packet,history,previous=null,receivedAt,freshnessSeconds=15,location}){
  // Never compare another device, stream, adapter, firmware, or a later sequence.
  const causal=history.filter(p=>p.device_id===packet.device_id&&p.stream_id===packet.stream_id&&p.source_mode===packet.source_mode&&p.seq<=packet.seq)
    .sort((a,b)=>a.seq-b.seq);
  let compatible=causal.filter(p=>p.firmware_version===packet.firmware_version&&p.adapter?.name===packet.adapter?.name&&p.adapter?.version===packet.adapter?.version);
  const restart=compatible.findLastIndex((p,i)=>i>0&&finite(p.health?.uptime_ms)&&finite(compatible[i-1].health?.uptime_ms)&&p.health.uptime_ms<compatible[i-1].health.uptime_ms);
  if(restart>=0)compatible=compatible.slice(restart);
  const older=compatible.filter(p=>p.seq<packet.seq&&time(p.sample_time)<=time(packet.sample_time));
  const before=causal.filter(p=>p.seq<packet.seq).at(-1);
  const findings=[];
  const add=(code,severity,message,recommendation,evidence={},channel=null,at=packet)=>findings.push({
    code,severity,message,recommendation,evidence,channel,sample_seq:at.seq,sample_time:at.sample_time,
  });
  const age=(time(receivedAt)-time(packet.sample_time))/1000;
  if(!finite(age))add('sample_time_missing','warning','The sample has no usable capture time.','Verify the device clock and retain capture time separately from receipt time.');
  else if(age>freshnessSeconds)add('late_delivery','warning','The reading arrived too late for a current location estimate.','Inspect the device queue, connection and clock before using this as current data.',{age_seconds:age,limit_seconds:freshnessSeconds});
  else if(age < -2)add('clock_ahead','warning','The capture timestamp is ahead of the receiver clock.','Check clock synchronization; do not substitute receipt time for capture time.',{ahead_seconds:-age});
  for(let i=1;i<causal.length;i++){
    if(time(causal[i].sample_time)<=time(causal[i-1].sample_time)){
      add('clock_not_advancing','warning','Capture time did not advance with the packet sequence.','Check clock resets, cached timestamps and buffered delivery.',
        {previous_seq:causal[i-1].seq,previous_time:causal[i-1].sample_time},null,causal[i]);
    }
  }
  if(before&&packet.seq>before.seq+1)add('sequence_gap','warning','The accepted stream has a sequence gap.','Check sender drop counters, queued reports and receiver rejections.',{previous_seq:before.seq,current_seq:packet.seq});
  if(before&&finite(packet.health?.uptime_ms)&&finite(before.health?.uptime_ms)&&packet.health.uptime_ms<before.health.uptime_ms)
    add('device_restart','info','Device uptime restarted.','Compare against a new baseline after restart.',{uptime_ms:packet.health?.uptime_ms});
  if(before&&finite(packet.health?.dropped_reports)&&finite(before.health?.dropped_reports)&&packet.health.dropped_reports>before.health.dropped_reports)
    add('sender_drops','warning','The sender reports additional dropped readings.','Inspect the local buffer and transport; missing samples must remain visible.',{previous:before.health.dropped_reports,current:packet.health.dropped_reports});
  if(packet.health?.queued_reports>0)add('sender_backlog','info','The sender reports queued readings.','Expect delayed samples; verify queue drainage.',{queued_reports:packet.health.queued_reports});

  for(const o of packet.observations??[]){
    if(o.state!=='valid'){
      add('channel_not_valid',o.state==='invalid'?'warning':'info',`${o.channel} is ${o.state.replaceAll('_',' ')}.`,
        'Do not use this channel as a valid measurement; inspect the sensor state and raw frame.',{state:o.state},o.channel);continue;
    }
    const baseline=older.map(p=>measurement(p,o.channel)).filter(Boolean);
    if(baseline.length<7||!Object.hasOwn(channels,o.channel))continue;
    const values=baseline.map(x=>x.value),m=median(values),mad=median(values.map(v=>Math.abs(v-m)));
    const threshold=Math.max(channels[o.channel],Math.abs(m)*.5,6*1.4826*mad);
    if(Math.abs(o.value-m)>threshold)add('abrupt_change','warning',`${o.channel} changed sharply from its recent baseline.`,
      'Inspect the raw reading and other channels. A real environmental change can also cause this; it is not proof of a sensor fault or fire.',
      {value:o.value,baseline_median:m,mad,review_threshold:threshold,baseline_samples:baseline.length},o.channel);
    const same=[...baseline.slice(-7),o];
    if(!o.channel.startsWith('battery_')&&same.length===8&&same.every(x=>x.value===o.value)&&time(packet.sample_time)-time(same[0].sample_time)>=6000)
      add('unchanged_channel','info',`${o.channel} is unchanged across eight valid samples.`,
        'Check sensor updates under changing conditions. Stable surroundings or integer rounding can also explain unchanged readings.',
        {value:o.value,samples:8},o.channel);
  }
  const p=packet.position;
  if(!p?.fix_valid)add('position_unavailable','info','No valid current position is reported.','Retain last-known evidence and request a new fix; SOS remains active.');
  else{
    if(!finite(p.horizontal_uncertainty_m))add('horizontal_uncertainty_missing','warning','Position is missing horizontal uncertainty.','Map the receiver accuracy field with documented units; do not convert DOP directly to metres.');
    if(p.altitude_datum!=='entry_relative_m')add('height_reference_mismatch','warning','The supplied height is not entrance-relative.','Capture a compatible entrance reference before converting height into floor labels.',{reported_datum:p.altitude_datum});
    if(!finite(p.vertical_uncertainty_m))add('vertical_uncertainty_missing','warning','Height is missing vertical uncertainty.','Obtain the documented uncertainty or return an unknown floor.');
    const fixOffset=(time(packet.sample_time)-time(p.fix_time))/1000;
    if(!finite(fixOffset)||Math.abs(fixOffset)>2)add('fix_time_mismatch','warning','The position fix time does not match this sample.','Check stale fixes or timestamp mapping; the floor model must withhold this fix.',{sample_minus_fix_seconds:finite(fixOffset)?fixOffset:null});
    const prev=older.findLast(x=>x.position?.fix_valid&&finite(x.position.horizontal_uncertainty_m));
    if(prev){
      const dt=(time(packet.sample_time)-time(prev.sample_time))/1000;
      if(dt>0&&finite(p.horizontal_uncertainty_m)){
        const d=distance(p,prev.position),limit=p.horizontal_uncertainty_m+prev.position.horizontal_uncertainty_m+15*dt;
        if(d>limit)add('position_jump','warning','The position moved beyond the configured review envelope.','Review multipath, receiver accuracy and transport context. Fast travel is also possible; this flag does not prove the position is wrong.',{distance_m:d,seconds:dt,review_envelope_m:limit});
      }
    }
    if(location?.estimate?.reason?.includes('reference'))add('entrance_reference_mismatch','warning','The entrance reference is missing or belongs to another profile.','Verify the building profile and reference ID; do not invent a floor.');
  }
  const ai=location?.estimate?.floors??[],base=location?.baseline?.floors??[];
  if(ai.length&&base.length&&!ai.some(f=>base.includes(f)))add('model_disagreement','warning','The AI model and median baseline return disjoint floor ranges.','Review the reference and recent fixes; compare both methods against independent floor labels.',{ai_floors:ai,baseline_floors:base});
  const prior=previous?.stream_id===packet.stream_id&&previous.seq<packet.seq?previous.quality?.recent_findings??[]:[];
  const unique=new Map();
  for(const f of [...prior,...findings])if(f.sample_seq<=packet.seq&&packet.seq-f.sample_seq<24)unique.set(f.code+':'+(f.channel??''),f);
  const recent=[...unique.values()].sort((a,b)=>b.sample_seq-a.sample_seq).slice(0,24);
  const status=rows=>rows.some(f=>f.severity==='warning')?'review':rows.length?'notice':'no_flags';
  return {version:QUALITY_VERSION,method:'documented rules + causal median/MAD checks',current_status:status(findings),
    recent_status:status(recent),baseline_samples:older.length,baseline_status:older.length>=7?'available':'collecting',findings,recent_findings:recent,
    scope:'Advisory diagnostics; thresholds are synthetic study settings, not calibrated fire or sensor-failure classifiers.'};
}
