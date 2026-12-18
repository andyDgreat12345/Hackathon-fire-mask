import plan from './lab-anchor-plan.json' with {type:'json'};
import {locateRanges,distance3} from './ranging.mjs';
export function checkLabProximity(result,sources,checkpoint,challenge){
 const base={version:'lab-placement-proximity-v1',state:'placement_missing',reason:'Independent checkpoint placement ranges missing',
  placement:null,proximity:null,challenge_id:null,scope:plan.scope};
 const fail=(state,reason,extra={})=>({...base,state,reason,...extra});
 const allAudits=sources.filter(s=>s?.kind==='checkpoint_placement');
 const audits=allAudits.filter(s=>s.checkpoint_id===checkpoint.checkpoint_id);
 if(audits.length!==1)return fail(allAudits.length?'placement_mismatch':'placement_missing','Exactly one independently bound checkpoint-placement audit is required');
 const audit=audits[0],time=Date.parse(result.sample_time);
 const bound=s=>s.source_mode===plan.source_mode&&s.building_id===plan.building_id&&s.plan_version===plan.version&&
  s.device_id===result.device_id&&s.stream_id===result.stream_id&&s.seq===result.seq&&s.checkpoint_id===checkpoint.checkpoint_id;
 const fresh=s=>Number.isFinite(Date.parse(s.sample_time))&&Date.parse(s.sample_time)<=time&&time-Date.parse(s.sample_time)<=plan.max_age_ms;
 if(!bound(audit)||audit.source_id!==plan.placement_source||audit.method!=='simulated_anchor_survey'||!Object.hasOwn(plan.checkpoints,audit.checkpoint_id))
  return fail('placement_mismatch','Placement audit identity, survey revision or checkpoint binding is invalid');
 if(!fresh(audit))return fail('proof_stale','Checkpoint-placement audit is stale or future-dated');
 const placement=locateRanges(audit.ranges,plan);
 if(placement.state!=='located')return fail('range_invalid',placement.reason,{placement});
 const placementUpper=distance3(placement.point,plan.checkpoints[checkpoint.checkpoint_id])+placement.radius_m;
 const placed={...placement,expected_point:plan.checkpoints[checkpoint.checkpoint_id],offset_upper_m:placementUpper,allowed_m:plan.placement_tolerance_m};
 if(placementUpper>plan.placement_tolerance_m)return fail('placement_mismatch','Checkpoint ranges do not verify its planned placement',{placement:placed});
 const sightings=sources.filter(s=>s?.kind==='mask_ranging');
 if(sightings.length!==1)return fail('proximity_missing','Exactly one independently observed mask-ranging record is required',{placement:placed});
 const sight=sightings[0];
 if(!bound(sight)||sight.source_id!==plan.ranging_source||sight.method!=='simulated_two_way_ranging')return fail('mask_mismatch','Mask-ranging source or packet/checkpoint binding is invalid',{placement:placed});
 if(!challenge||challenge.device_id!==result.device_id||challenge.stream_id!==result.stream_id||challenge.seq!==result.seq||
  sight.challenge_id!==challenge.challenge_id||!Number.isFinite(Date.parse(challenge.issued_at))||Date.parse(challenge.issued_at)>time||time-Date.parse(challenge.issued_at)>plan.max_age_ms)
  return fail('challenge_mismatch','A fresh server-issued challenge for this mask and packet is required',{placement:placed});
 if(sight.radio_tag_id!==challenge.radio_tag_id||!Array.isArray(sight.ranges)||sight.ranges.some(r=>r?.radio_tag_id!==challenge.radio_tag_id||r?.challenge_id!==challenge.challenge_id))
  return fail('mask_mismatch','Ranging observations belong to another mask identity or challenge',{placement:placed,challenge_id:challenge.challenge_id});
 if(!fresh(sight))return fail('proof_stale','Mask-ranging observation is stale or future-dated',{placement:placed});
 const proximity=locateRanges(sight.ranges,plan);
 if(proximity.state!=='located')return fail('range_invalid',proximity.reason,{placement:placed,proximity});
 const upper=distance3(proximity.point,placement.point)+proximity.radius_m+placement.radius_m;
 const located={...proximity,distance_upper_m:upper,near_limit_m:plan.near_limit_m,radio_tag_id:sight.radio_tag_id};
 if(upper>plan.near_limit_m)return fail('not_near','This mask is not verified within the checkpoint proximity bound',{placement:placed,proximity:located,challenge_id:challenge.challenge_id});
 return {...base,state:'supported',reason:'Surveyed checkpoint placement and challenge-bound mask ranges agree within the simulated proximity bounds',
  placement:placed,proximity:located,challenge_id:challenge.challenge_id};
}
