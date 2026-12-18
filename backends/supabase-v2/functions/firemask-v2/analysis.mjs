import {estimateFloors} from './floorlab.mjs';
import {assessDataQuality} from './quality.mjs';
import {assessAnomaly} from './anomaly.mjs';
import {evidenceBrief} from './brief.mjs';
export {projectPipelineSnapshot} from './projection.mjs';

export const MODEL_VERSION='floorlab-synthetic-v1';
const unknown=reason=>({state:'unknown',floors:[],height:null,width:null,reason});
const seconds=time=>Date.parse(time)/1000;
export function candidatesFor(position,profiles) {
  if (!position?.fix_valid || !Number.isFinite(position.horizontal_uncertainty_m)) return [];
  return profiles.filter(({profile:b})=>{
    const dx=Math.max(0,Math.abs(position.longitude-b.lon)-b.halfLon)*111320*Math.cos(b.lat*Math.PI/180);
    const dy=Math.max(0,Math.abs(position.latitude-b.lat)-b.halfLat)*111320;
    return Math.hypot(dx,dy)<=position.horizontal_uncertainty_m;
  });
}
function location(packets,profiles) {
  const packet=packets.at(-1), p=packet?.position;
  const profilesAtFix=candidatesFor(p,profiles);
  const candidates=profilesAtFix.map(p=>p.building_id);
  const profile=profilesAtFix.length===1?profilesAtFix[0]:null;
  let reason=!p?.fix_valid?'GPS fix unavailable':!Number.isFinite(p.horizontal_uncertainty_m)?'Horizontal uncertainty missing':
    candidates.length!==1?'Building ambiguous':p.altitude_datum!=='entry_relative_m'?'Entrance-relative height required':
    !Number.isFinite(p.altitude_m)||!Number.isFinite(p.vertical_uncertainty_m)?'Height or vertical uncertainty missing':
    p.reference_id!==profile.reference_id?'Entrance reference missing or mismatched':null;
  let estimate=unknown(reason), baseline=unknown(reason);
  if (!reason) {
    const frames=packets.map(packet=>{
      const f=packet.position;
      const compatible=f?.fix_valid && f.reference_id===profile.reference_id && f.altitude_datum==='entry_relative_m'
        && Number.isFinite(f.altitude_m) && Number.isFinite(f.vertical_uncertainty_m);
      return {at:seconds(packet.sample_time),fix:compatible?{
        at:seconds(f.fix_time),height:f.altitude_m,vertical:f.vertical_uncertainty_m,
      }:null};
    });
    estimate=estimateFloors(frames,profile.profile,'ai');
    baseline=estimateFloors(frames,profile.profile,'median');
  }
  return {candidates,building_id:profile?.building_id??null,profile_revision:profile?.revision??null,
    reference_id:p?.reference_id??null,estimate,baseline};
}
function known(packet,loc) {
  if (!loc.estimate.floors.length || loc.candidates.length!==1) return null;
  return {building_id:loc.building_id,floors:loc.estimate.floors,height:loc.estimate.height,width:loc.estimate.width,
    sample_time:packet.sample_time,seq:packet.seq,stream_id:packet.stream_id,latitude:packet.position.latitude,longitude:packet.position.longitude,
    horizontal:packet.position.horizontal_uncertainty_m,profile_revision:loc.profile_revision,reference_id:loc.reference_id};
}
export function analyzeJob(context) {
  const {input,profiles,previous}=context;
  const packet=input.packet, history=context.history.filter(p=>p.seq<=packet.seq);
  const loc=location(history,profiles);
  const delay=(Date.parse(input.received_at)-Date.parse(packet.sample_time))/1000;
  if (!Number.isFinite(delay)||delay>(context.freshness_seconds??15)) {
    loc.estimate=unknown('Sample arrived stale');loc.baseline=unknown('Sample arrived stale');
    loc.candidates=[];loc.building_id=null;
  }
  let lastKnown=null;
  // Find only earlier evidence. A newer state cannot leak into a delayed SOS assessment.
  for(let i=history.length-1;i>=0;i--){
    lastKnown=known(history[i],location(history.slice(0,i+1),profiles));
    if(lastKnown)break;
  }
  if (!lastKnown && previous?.stream_id===packet.stream_id && previous.seq<=packet.seq &&
      Date.parse(previous.last_known?.sample_time)<=Date.parse(packet.sample_time)) lastKnown=previous.last_known;
  const latestKnown=known(packet,loc);
  if(latestKnown)lastKnown=latestKnown;
  const building=profiles.find(p=>p.building_id===loc.building_id)?.profile;
  const likely=loc.estimate.floors.length&&building ? building.floors.filter(f=>loc.estimate.floors.includes(f.label))
    .reduce((a,b)=>Math.abs(a.height-loc.estimate.height)<=Math.abs(b.height-loc.estimate.height)?a:b).label:null;
  const result={device_id:packet.device_id,stream_id:packet.stream_id,seq:packet.seq,source_mode:packet.source_mode,
    model_version:MODEL_VERSION,sample_time:packet.sample_time,received_at:input.received_at,
    freshness_seconds:context.freshness_seconds??15,current:{...loc,likely_floor:likely},last_known:lastKnown,
    observations:packet.observations,sos:packet.events.some(e=>e.kind==='manual_alarm'&&e.state==='pressed'),
    position:packet.position,quality:assessDataQuality({packet,history,previous,receivedAt:input.received_at,
      freshnessSeconds:context.freshness_seconds??15,location:loc}),
    explanation:'Synthetic Floor Lab height model + geometric tower matching; baseline retained.'};
  result.anomaly=assessAnomaly({packet,history,receivedAt:input.received_at,receipts:context.history_receipts});
  result.brief=evidenceBrief(result,input.input_id);
  return result;
}
