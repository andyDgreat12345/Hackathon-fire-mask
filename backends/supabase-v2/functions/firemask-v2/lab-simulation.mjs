// Device/world simulator only. No analyzer, oracle or scorecard imports.
export const LAB_STEPS=24;
const levels=[0,4.3,7.4,10.5,13.6,16.7,19.8,22.9,26,29.1];
const anchors={A1:[0,0,0],A2:[20,0,0],A3:[0,20,0],A4:[20,20,36],A5:[10,10,36]};
const ranges=(point,uncertainty_m)=>Object.entries(anchors).map(([anchor_id,a])=>({anchor_id,distance_m:Math.hypot(...a.map((x,j)=>x-point[j])),uncertainty_m}));
export function labFrame(run,now=Date.now(),challenges=[]){
  const tick=run.next_tick,time=new Date(now).toISOString();
  return Array.from({length:run.mask_count},(_,i)=>{
    const ordinal=i+1,group=i%5,device='LAB-'+String(ordinal).padStart(2,'0');
    const gps=['combined','gps_loss'].includes(run.scenario)&&group===0&&tick>=6&&tick<=14;
    const offline=['combined','offline_sos'].includes(run.scenario)&&group===1&&tick>=5&&tick<=13;
    const conflict=['combined','conflicting'].includes(run.scenario)&&group===2&&tick>=8&&tick<=15;
    const sos=tick===9&&(group===0||group===1||group===2);
    const exit=group===3&&tick===19;
    const noise=[.16,-.22,.08,.31,-.15,.19,-.08,.12][(tick+i)%8];
    const packet={schema_version:'firemask-v2',device_id:device,profile_id:'factory-intended-v1',issuer_id:'incident-lab',
      stream_id:'lab-'+run.run_id,seq:tick+1,source_mode:'synthetic_fixture',sample_time:time,
      firmware_version:'incident-lab-v1',adapter:{name:'incident-lab-simulator',version:'1',origin_authenticated:false,clock_source:'gateway'},
      observations:[{channel:'tvoc_ppb',value:110+(i*11+tick*7)%55,unit:'ppb',state:'valid',sample_time:time},
        {channel:'battery_percent',value:90-Math.floor(tick/12)-(i%8),unit:'percent',state:'valid',sample_time:time}],
      events:sos?[{event_id:'lab-sos',kind:'manual_alarm',state:'pressed',occurred_at:time}]:[],
      position:{fix_valid:!gps,fix_time:gps?null:time,latitude:gps?null:22.5384,longitude:gps?null:114.0608,
        altitude_m:gps?null:levels[i%10]+noise,altitude_datum:gps?null:'entry_relative_m',vertical_uncertainty_m:gps?null:.55,
        horizontal_uncertainty_m:gps?null:10,reference_id:gps?null:'demo-tower-a-entry-v1'},
      health:{uptime_ms:tick*2000,queued_reports:offline?tick-4:0,dropped_reports:0,connection_type:'simulation'}};
    // Separate simulated channel: not derived from the received mask altitude, model or scorer.
    // No real surveyed anchors or reference receiver are connected.
    const reference={kind:'height_reference',source_id:'exercise-height-reference-a',device_id:device,
      stream_id:packet.stream_id,seq:packet.seq,building_id:'tower-a',reference_id:'demo-tower-a-entry-v1',
      profile_revision:'demo-v1',altitude_datum:'entry_relative_m',height_m:levels[i%10],uncertainty_m:.25,
      sample_time:time,source_mode:'synthetic_fixture',method:'simulated_external_height_observation'};
    const calibration=run.scenario==='height_calibration';
    if(calibration&&ordinal===5)packet.position.altitude_m+=8;
    if(calibration&&ordinal===15)reference.sample_time=new Date(now-5000).toISOString();
    if(calibration&&ordinal===20)reference.reference_id='wrong-entry-reference';
    const sources=calibration&&ordinal===10?[]:[reference];
    // Installed label identities, not either altitude channel or predicted floor labels.
    const checkpoint={kind:'floor_checkpoint',source_id:'exercise-checkpoint-reader-a',device_id:device,
      stream_id:packet.stream_id,seq:packet.seq,building_id:'tower-a',registry_version:'exercise-floor-labels-v1',
      checkpoint_id:'tower-a-cp-'+String(i%10+1).padStart(2,'0'),sample_time:time,source_mode:'synthetic_fixture',
      method:'simulated_near_field_checkpoint'};
    const commonBias=run.scenario==='common_height_bias';
    if(commonBias&&ordinal===5){packet.position.altitude_m+=8;reference.height_m+=8;}
    if(commonBias&&ordinal===10)checkpoint.sample_time=new Date(now-5000).toISOString();
    if(commonBias&&ordinal===15)checkpoint.checkpoint_id='unregistered-checkpoint';
    if(!(commonBias&&ordinal===20))sources.push(checkpoint);
    // Separate physical-world fixture observations. They do not read a reported altitude,
    // label registry, model prediction or answer key. No actual radio/survey is connected.
    const tagPoint=[6,8,levels[i%10]],maskPoint=[6.5,8.4,levels[i%10]+.05];
    const audit={kind:'checkpoint_placement',source_id:'exercise-placement-surveyor-a',method:'simulated_anchor_survey',
      source_mode:'synthetic_fixture',device_id:device,stream_id:packet.stream_id,seq:packet.seq,building_id:'tower-a',
      checkpoint_id:checkpoint.checkpoint_id,plan_version:'exercise-anchor-plan-v1',sample_time:time,ranges:ranges(tagPoint,.02)};
    const challenge=challenges.find(c=>c.device_id===device&&c.seq===packet.seq&&c.stream_id===packet.stream_id);
    const sight={kind:'mask_ranging',source_id:'exercise-ranging-service-a',method:'simulated_two_way_ranging',
      source_mode:'synthetic_fixture',device_id:device,stream_id:packet.stream_id,seq:packet.seq,building_id:'tower-a',
      checkpoint_id:checkpoint.checkpoint_id,plan_version:'exercise-anchor-plan-v1',sample_time:time,
      radio_tag_id:challenge?.radio_tag_id,challenge_id:challenge?.challenge_id,
      ranges:ranges(maskPoint,.025).map(r=>({...r,radio_tag_id:challenge?.radio_tag_id,challenge_id:challenge?.challenge_id}))};
    const placement=run.scenario==='placement_proximity';
    if(placement&&ordinal===5){packet.position.altitude_m+=8;reference.height_m+=8;checkpoint.checkpoint_id='tower-a-cp-08';audit.checkpoint_id=checkpoint.checkpoint_id;sight.checkpoint_id=checkpoint.checkpoint_id;}
    if(placement&&ordinal===10){checkpoint.checkpoint_id='tower-a-cp-08';audit.checkpoint_id=checkpoint.checkpoint_id;sight.checkpoint_id=checkpoint.checkpoint_id;audit.ranges=ranges([6,8,22.9],.02);}
    if(placement&&ordinal===15){sight.radio_tag_id='radio-LAB-16';for(const r of sight.ranges)r.radio_tag_id=sight.radio_tag_id;}
    if(placement&&ordinal===20){sight.challenge_id='00000000-0000-0000-0000-000000000000';for(const r of sight.ranges)r.challenge_id=sight.challenge_id;}
    if(placement&&ordinal===35)audit.ranges=ranges([tagPoint[0]+3,tagPoint[1],tagPoint[2]],.02);
    if(placement&&ordinal===40)sight.ranges=sight.ranges.slice(0,3);
    if(placement&&ordinal===45)sight.stream_id='replayed-other-stream';
    if(placement&&ordinal===50)for(const r of sight.ranges)r.uncertainty_m=.9;
    // Authorized devices coherently lie BEFORE signing. Building observations are
    // published elsewhere and cannot be replaced via this packet/source bundle.
    if(run.scenario==='independent_checks'&&ordinal===5){
      packet.position.altitude_m+=8;reference.height_m+=8;
      checkpoint.checkpoint_id='tower-a-cp-08';audit.checkpoint_id=checkpoint.checkpoint_id;sight.checkpoint_id=checkpoint.checkpoint_id;
      audit.ranges=ranges([6,8,22.9],.02);
      sight.ranges=ranges([6.5,8.4,21.65],.025).map(r=>({...r,radio_tag_id:sight.radio_tag_id,challenge_id:sight.challenge_id}));
    }
    if(!(placement&&ordinal===25))sources.push(audit);
    if(challenge&&!(placement&&ordinal===30))sources.push(sight);
    if(conflict)sources.push({kind:'floor_beacon',source_id:'exercise-beacon-'+device,device_id:device,building_id:'tower-a',
      floor:String((i%10+5)%10+1),sample_time:time,reference_id:'demo-tower-a-entry-v1',source_mode:'synthetic_fixture'});
    if(exit)sources.push({kind:'exit_observer',source_id:'exercise-exit-check',device_id:device,person_id:'EXERCISE-'+ordinal,
      sample_time:time,source_mode:'synthetic_fixture',note:'Scripted exercise observer confirms this assigned simulated person at the exit.'});
    return {packet,link_up:!offline,sources};
  });
}
