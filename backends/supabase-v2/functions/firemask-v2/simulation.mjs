// Synthetic sensor source. No ground-truth floor is sent to the analysis worker.
export function simulationPacket(run,now=Date.now()) {
  const seq=run.next_seq, at=seq-1, dropout=run.scenario==='dropout', ambiguous=run.scenario==='ambiguous';
  const tower=dropout?'b':'a', lost=dropout&&at>=9&&at<23, overlap=ambiguous&&at>=4&&at<18;
  const noise=[.1,-.4,.8,.2,-.6,.3,.5,-.2][at%8];
  const sos=at===(dropout?13:ambiguous?10:12), time=new Date(now).toISOString();
  const lat=overlap?22.538525:tower==='b'?22.53865:22.5384;
  const lon=overlap?114.061225:tower==='b'?114.06165:114.0608;
  const packet={schema_version:'firemask-v2',device_id:run.device_id,profile_id:'factory-intended-v1',
    issuer_id:'shenzhen-simulator',stream_id:run.stream_id,seq,source_mode:'synthetic_fixture',
    sample_time:time,firmware_version:'cloud-simulator-v1',
    adapter:{name:'cloud-simulator',version:'1',origin_authenticated:false,clock_source:'gateway'},
    observations:[{channel:'tvoc_ppb',value:100+(at*13%42),unit:'ppb',state:'valid',sample_time:time},
      {channel:'battery_percent',value:82-Math.floor(at/17),unit:'percent',state:'valid',sample_time:time}],
    events:sos?[{event_id:'cloud-sos',kind:'manual_alarm',state:'pressed',occurred_at:time}]:[],
    position:{fix_valid:!lost,fix_time:lost?null:time,latitude:lost?null:lat,longitude:lost?null:lon,
      altitude_m:lost?null:(dropout?24:ambiguous?19.8:13.6)+noise+(dropout?1.05:.2),
      altitude_datum:lost?null:'entry_relative_m',vertical_uncertainty_m:lost?null:overlap?2.8:dropout?.67:.49,
      horizontal_uncertainty_m:lost?null:overlap?75:13,reference_id:lost?null:'demo-tower-'+tower+'-entry-v1'},
    health:{uptime_ms:at*1000,queued_reports:0,dropped_reports:0,connection_type:'simulation'}};
  if(run.scenario==='quality'){
    // Fault examples are only in the synthetic source. The worker never reads this scenario label.
    packet.observations[0].value=at<12?120:at===12?5000:100+(at*13%42);
    if(at>=13&&at<=15){packet.observations[0].state='warming_up';packet.observations[0].value=null;}
    if(at===16)packet.position.fix_time=new Date(now-8000).toISOString();
    if(at===17){packet.position.altitude_m=113.6;packet.position.altitude_datum='mean_sea_level_m';}
    if(at===18)packet.position.horizontal_uncertainty_m=null;
    if(at===19){
      packet.sample_time=new Date(now-20000).toISOString();packet.position.fix_time=packet.sample_time;
      packet.observations.forEach(o=>{o.sample_time=packet.sample_time;});
      packet.health.queued_reports=3;
    }
    if(at>=21)packet.health.dropped_reports=2;
  }
  return packet;
}
