// Pure parsers for the public files used by weather.sz.gov.cn/v2/.
// These are DATA envelopes: never evaluate the returned JavaScript.
export const FEED_URLS=Object.freeze({
 station:'https://weather.121.com.cn/data_cache/szWeather/szOssmo.js',
 warnings:'https://weather.121.com.cn/data_cache/szWeather/alarm/szAlarm.js',
 forecast:'https://weather.121.com.cn/data_cache/szWeather/fenquyubao/MESISarea_ft.js',
 eonet:'https://eonet.gsfc.nasa.gov/api/v3/events?category=wildfires&status=open&days=30&bbox=111.5,24.5,116.5,21.5&limit=25',
});
export function chinaTime(value){
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)?$/.test(value))throw Error('invalid_source_timestamp');
 const canonical=value.length===16?value+':00':value,at=Date.parse(canonical.replace(' ','T')+'+08:00');
 if(!Number.isFinite(at)||new Date(at+8*3600000).toISOString().slice(0,19)!==canonical.replace(' ','T'))throw Error('invalid_source_timestamp');
 return new Date(at).toISOString();
}
export function parseDataEnvelope(text,variable){
 if(typeof text!=='string'||text.length>262144||!['SZ121_szOssmo','SZ121_AlarmInfo','WF_ft'].includes(variable))throw Error('invalid_data_envelope');
 const re=new RegExp('^\\s*(?:/\\*[\\s\\S]*?\\*/\\s*)*try\\s*\\{\\s*var\\s+'+variable+'\\s*=\\s*(\\{[\\s\\S]*\\})\\s*;\\s*\\}\\s*catch\\s*\\(\\s*e\\s*\\)\\s*\\{\\s*\\}\\s*;?\\s*$');
 const m=text.match(re);if(!m)throw Error('invalid_data_envelope');
 const payload=JSON.parse(m[1]);if(!payload||Array.isArray(payload)||typeof payload!=='object')throw Error('invalid_data_envelope');
 const stamp=text.match(/\/\*@cdate:([^*]+)\*\//)?.[1];
 return {payload,cache_generated_at:stamp?chinaTime(stamp):null};
}
const num=(n,min,max,label)=>{if(!Number.isFinite(n)||n<min||n>max)throw Error('invalid_'+label);return n;};
const str=(s,max,label)=>{if(typeof s!=='string'||!s.trim()||s.length>max)throw Error('invalid_'+label);return s;};
export function parseStation(text){
 const {payload:p,cache_generated_at}=parseDataEnvelope(text,'SZ121_szOssmo');
 return {cache_generated_at,observed_at:chinaTime(p.date),station_name:'深圳福田国家基本气象站',
  kind:'official_station_observation',temperature_c:num(p.t,-80,70,'temperature'),relative_humidity_percent:num(p.u,0,100,'humidity'),
  rain_24h_mm:num(p.h24r,0,2000,'rain'),wind_direction_degrees:num(p.wd,0,360,'wind_direction'),
  // The official getWindLevel(wf) thresholds match m/s Beaufort thresholds. Preserve
  // raw wf and this explicit interpretation; the feed itself supplies no unit field.
  wind_speed_m_s:num(p.wf,0,100,'wind_speed'),wind_raw_field:'wf',wind_unit_basis:'interpreted from official homepage wind-level thresholds',
  interpretation:'One official station; not a mask reading, apartment measurement or local indoor condition.'};
}
function alarmRow(p){
 return {kind:'official_warning',type:str(p.alarmType,100,'warning_type'),level:typeof p.alarmColor==='string'?p.alarmColor.trim():null,
  issued_at:chinaTime(p.date),area:str(p.alarmArea,500,'warning_area'),text:str(p.str,6000,'warning_text'),icon:typeof p.icon==='string'?p.icon:null};
}
export function parseWarnings(text){
 const {payload:p,cache_generated_at}=parseDataEnvelope(text,'SZ121_AlarmInfo');
 if(!cache_generated_at)throw Error('missing_warning_source_timestamp');
 if(!Array.isArray(p.subAlarm)||!Array.isArray(p.sshzqAlarm)||p.subAlarm.length>50||p.sshzqAlarm.length>50)throw Error('invalid_warning_arrays');
 return {cache_generated_at,kind:'official_public_warnings',active_shenzhen:p.subAlarm.map(alarmRow),active_shenshan:p.sshzqAlarm.map(alarmRow),
  last_shenzhen_notice:typeof p.alarmInfo==='string'?{text:p.alarmInfo,issued_at:p.alarmDate?chinaTime(p.alarmDate):null}:null,
  interpretation:'Empty active arrays mean no current warnings in this source. A historical cancellation notice is not an active alert. Hong Kong xgAlarm is deliberately excluded from Shenzhen counts.'};
}
export function parseFutianForecast(text){
 const {payload:p,cache_generated_at}=parseDataEnvelope(text,'WF_ft');
 if(!Array.isArray(p.hoursweather)||p.hoursweather.length<1||p.hoursweather.length>200||!p.dayreport)throw Error('invalid_forecast');
 const hours=p.hoursweather.map(h=>{
  if(h.areaName!=='福田区'||h.area!=='福田区')throw Error('wrong_forecast_area');
  return {valid_at:chinaTime(h.forecasttime),issued_at:chinaTime(h.pubTime),temperature_c:num(h.maxt,-80,70,'forecast_temperature'),
   humidity_percent:num(h.h,0,100,'forecast_humidity'),description:str(h.reportEn??h.stateen,100,'forecast_description'),description_zh:str(h.state,100,'forecast_description_zh'),
   wind_direction_text:typeof h.wd==='string'?h.wd:null,wind_speed_raw:h.wspeed??null,wind_force_level:h.ws??null};
 });
 if(p.dayreport.areaName!=='福田区')throw Error('wrong_forecast_area');
 return {cache_generated_at,kind:'official_district_forecast',district:'福田区',issued_at:chinaTime(p.dayreport.pubTime),
  summary_zh:str(p.dayreport.report,1000,'forecast_summary'),hours,
  interpretation:'A published district forecast, not station observation or fire prediction. Wind speed is retained raw until its feed unit contract is verified.'};
}
export function parseEonet(text){
 if(typeof text!=='string'||text.length>262144)throw Error('invalid_eonet');const p=JSON.parse(text);
 if(!Array.isArray(p.events)||p.events.length>25)throw Error('invalid_eonet');
 return {kind:'curated_regional_wildfire_context',bbox:[111.5,21.5,116.5,24.5],lookback_days:30,status_filter:'open',events:p.events,
  interpretation:'NASA EONET curated regional natural-event context. Empty results do not establish that there are no fires; this is not an indoor fire detection or Shenzhen 119 incident feed.'};
}
export function freshness(observed_at,now=Date.now(),maxAgeMs=30*60000){
 const t=Date.parse(observed_at);if(!Number.isFinite(t))return 'unknown';if(t>now+5*60000)return 'future';return now-t>maxAgeMs?'stale':'fresh';
}
