export const FEATURE_VERSION='mask-window-v1';
export const BASE_FEATURES=['tvoc_log','tvoc_relative_change','tvoc_window_range_log','tvoc_valid_fraction','battery_percent',
  'battery_step_max','delivery_age_max_seconds','fix_age_max_seconds','horizontal_uncertainty_max_log','vertical_uncertainty_max_log',
  'queue_depth_max_log','drop_increase_max_log','height_speed_max','sample_interval_max_seconds'];
export const FEATURE_NAMES=[...BASE_FEATURES,...BASE_FEATURES.map(n=>n+'_missing')];
const finite=Number.isFinite;
const at=value=>typeof value==='string'?Date.parse(value):NaN;
const median=a=>{a=[...a].sort((a,b)=>a-b);const m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2;};
const value=(p,c)=>{const o=p?.observations?.find(x=>x.channel===c);return o?.state==='valid'&&finite(o.value)?o.value:NaN;};
const positiveLog=x=>finite(x)?Math.log1p(Math.max(0,x)):NaN;
const clip=(x,min,max)=>finite(x)?Math.max(min,Math.min(max,x)):NaN;
export function buildFeatures({packet,history,receivedAt,receipts={}}){
  let rows=history.filter(p=>p.device_id===packet.device_id&&p.stream_id===packet.stream_id&&p.source_mode===packet.source_mode&&p.seq<=packet.seq
    &&p.firmware_version===packet.firmware_version&&p.adapter?.name===packet.adapter?.name&&p.adapter?.version===packet.adapter?.version).sort((a,b)=>a.seq-b.seq);
  const restart=rows.findLastIndex((p,i)=>i>0&&finite(p.health?.uptime_ms)&&finite(rows[i-1].health?.uptime_ms)&&p.health.uptime_ms<rows[i-1].health.uptime_ms);
  if(restart>=0)rows=rows.slice(restart);
  rows=rows.slice(-12);
  const older=rows.filter(p=>p.seq<packet.seq),previous=older.at(-1),tvoc=value(packet,'tvoc_ppb');
  const prior=older.map(p=>value(p,'tvoc_ppb')).filter(finite),all=rows.map(p=>value(p,'tvoc_ppb')).filter(finite);
  const baseline=prior.length?median(prior):NaN,dt=(at(packet.sample_time)-at(previous?.sample_time))/1000;
  const p=packet.position,old=previous?.position,position=p?.fix_valid?p:null;
  const sameHeight=position&&old?.fix_valid&&Number.isFinite(position.altitude_m)&&Number.isFinite(old.altitude_m)&&position.reference_id===old.reference_id&&position.altitude_datum==='entry_relative_m'&&old.altitude_datum==='entry_relative_m';
  const battery=value(packet,'battery_percent'),oldBattery=value(previous,'battery_percent');
  const maxFinite=a=>{a=a.filter(finite);return a.length?Math.max(...a):NaN;};
  const intervals=rows.slice(1).map((r,i)=>(at(r.sample_time)-at(rows[i].sample_time))/1000);
  const batterySteps=rows.slice(1).map((r,i)=>Math.abs(value(r,'battery_percent')-value(rows[i],'battery_percent')));
  const speeds=rows.slice(1).map((r,i)=>{
    const a=r.position,b=rows[i].position,dt=intervals[i];
    return a?.fix_valid&&b?.fix_valid&&a.reference_id===b.reference_id&&a.altitude_datum==='entry_relative_m'&&b.altitude_datum==='entry_relative_m'&&finite(a.altitude_m)&&finite(b.altitude_m)&&dt>0?Math.abs(a.altitude_m-b.altitude_m)/dt:NaN;
  });
  const raw=[positiveLog(tvoc),clip((tvoc-baseline)/(1+Math.abs(baseline)),-100,100),
    all.length?positiveLog(Math.max(...all)-Math.min(...all)):NaN,rows.length?all.length/rows.length:NaN,
    clip(battery,0,100),clip(maxFinite(batterySteps),0,100),clip(maxFinite(rows.map(r=>(at(r.seq===packet.seq?receivedAt:receipts[String(r.seq)])-at(r.sample_time))/1000)),-10,120),
    clip(maxFinite(rows.map(r=>r.position?.fix_valid?Math.abs(at(r.sample_time)-at(r.position.fix_time))/1000:NaN)),0,120),
    positiveLog(maxFinite(rows.map(r=>r.position?.fix_valid?r.position.horizontal_uncertainty_m:NaN))),positiveLog(maxFinite(rows.map(r=>r.position?.fix_valid?r.position.vertical_uncertainty_m:NaN))),
    positiveLog(maxFinite(rows.map(r=>r.health?.queued_reports))),positiveLog(maxFinite(rows.slice(1).map((r,i)=>finite(r.health?.dropped_reports)&&finite(rows[i].health?.dropped_reports)?r.health.dropped_reports-rows[i].health.dropped_reports:NaN))),
    clip(maxFinite(speeds),0,100),clip(maxFinite(intervals),0,60)];
  const missing=raw.map(v=>finite(v)?0:1),vector=[...raw.map(v=>finite(v)?v:0),...missing].map(Math.fround);
  return {feature_version:FEATURE_VERSION,feature_names:FEATURE_NAMES,feature_vector:vector,history_samples:rows.length,
    feature_status:rows.length>=8?'ready':'insufficient_history',
    transform:'Missing numeric features are zero-filled with explicit missing flags; raw readings are unchanged.'};
}
