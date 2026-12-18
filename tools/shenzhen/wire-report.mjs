// Convert the same replay samples to the deployed Firemask v2 wire format.
export const DEVICE_ID = 'SIM-SHENZHEN-01';
export const ISSUER_ID = 'shenzhen-simulator';
export const KEY_ID = 'shenzhen-demo-ingest';

export function makeWireReport(frame, {time, streamId, seq=frame.sequence}) {
  const fix=frame.fix;
  return {
    schema_version:'firemask-v2', device_id:DEVICE_ID, profile_id:'factory-intended-v1',
    issuer_id:ISSUER_ID, stream_id:streamId, seq, source_mode:'synthetic_fixture',
    sample_time:time, firmware_version:'shenzhen-replay-v1',
    adapter:{name:'shenzhen-replay',version:'1',origin_authenticated:false,clock_source:'gateway'},
    observations:[
      {channel:'tvoc_ppb',value:frame.tvoc,unit:'ppb',state:'valid',sample_time:time},
      {channel:'battery_percent',value:frame.battery,unit:'percent',state:'valid',sample_time:time},
    ],
    events:frame.sos ? [{event_id:'sos-'+seq,kind:'manual_alarm',state:'pressed',occurred_at:time}] : [],
    position:{fix_valid:Boolean(fix),fix_time:fix?time:null,latitude:fix?.lat??null,
      longitude:fix?.lon??null,altitude_m:fix?.height??null,altitude_datum:fix?'entry_relative_m':null,
      vertical_uncertainty_m:fix?.vertical??null},
    health:{uptime_ms:frame.at*1000,queued_reports:0,dropped_reports:0,connection_type:'simulation'},
  };
}
