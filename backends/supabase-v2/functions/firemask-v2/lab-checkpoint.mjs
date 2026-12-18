// No height, floor-geometry, simulator, model, scenario or answer-key imports.
// This is a separate SIMULATED installed-label observation, not physical proximity proof.
import registry from './lab-checkpoints.json' with {type:'json'};
import {checkLabProximity} from './lab-proximity.mjs';
export function checkLabCheckpoint(result,sources,challenge=null){
 const base={version:'lab-checkpoint-v2',registry_version:registry.version,state:'missing',
  reason:'Independent floor checkpoint missing; current floor withheld',references:[],observed_floors:[],
  placement:null,proximity:null,scope:'Simulated label, placement audit and challenge-bound ranging; no physical authentication/proximity validation.'};
 const fail=(state,reason,extra={})=>({...base,state,reason,...extra});
 const refs=sources.filter(s=>s?.kind==='floor_checkpoint');
 if(!refs.length)return base;
 const bound=refs.every(s=>s.source_id===registry.source_id&&s.source_mode===registry.source_mode&&result.source_mode===registry.source_mode&&
  s.device_id===result.device_id&&s.stream_id===result.stream_id&&s.seq===result.seq&&s.building_id===registry.building_id&&
  s.registry_version===registry.version&&s.method==='simulated_near_field_checkpoint'&&Object.hasOwn(registry.checkpoints,s.checkpoint_id));
 if(!bound)return fail('reference_mismatch','Unregistered or mismatched floor checkpoint; current floor withheld',{references:refs});
 const now=Date.parse(result.sample_time);
 if(refs.some(s=>!Number.isFinite(Date.parse(s.sample_time))||Date.parse(s.sample_time)>now||now-Date.parse(s.sample_time)>registry.max_age_ms))
  return fail('stale','Floor checkpoint is stale or future-dated; current floor withheld',{references:refs});
 const observed_floors=[...new Set(refs.map(s=>registry.checkpoints[s.checkpoint_id]))];
 const extra={references:refs,observed_floors};
 if(observed_floors.length!==1)return fail('ambiguous','Floor checkpoints disagree with one another; current floor withheld',extra);
 const proof=checkLabProximity(result,sources,refs[0],challenge);
 const proofs={placement:proof.placement,proximity:proof.proximity,proof_state:proof.state,challenge_id:proof.challenge_id};
 if(proof.state!=='supported')return fail(proof.state,proof.reason,{...extra,...proofs});
 if(result.current.building_id!==registry.building_id||!result.current.estimate.floors.length)
  return fail('position_unavailable','No usable current building/floor estimate to cross-check; checkpoint does not replace missing position',{...extra,...proofs});
 if(!result.current.estimate.floors.includes(observed_floors[0]))
  return fail('disagreement','Height channels disagree with the independently placed nearby floor checkpoint; current floor withheld',{...extra,...proofs});
 return {...base,...extra,...proofs,state:'supported',reason:'Candidate range agrees with a placed checkpoint and this mask\'s challenge-bound ranging'};
}
