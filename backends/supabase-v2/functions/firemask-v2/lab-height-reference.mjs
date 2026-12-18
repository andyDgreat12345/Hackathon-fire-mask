// Lab-only reference policy. No simulator, scenario, model or answer-key imports.
// The allowlist represents a trusted internal SIMULATION adapter, not a signed physical sensor.
const POLICY={version:'lab-height-reference-v1',source_id:'exercise-height-reference-a',
  building_id:'tower-a',reference_id:'demo-tower-a-entry-v1',profile_revision:'demo-v1',
  source_mode:'synthetic_fixture',datum:'entry_relative_m',max_age_ms:2000,
  max_reference_uncertainty_m:.5,max_mask_uncertainty_m:1,comparison_margin_m:.25};
export function checkLabHeightReference(result,sources,profiles){
  const p=result.position,t=Date.parse(result.sample_time);
  const base={version:POLICY.version,state:'unavailable',reason:'Height reference unavailable',
    reference:null,offset_m:null,tolerance_m:null,model_offset_m:null,model_tolerance_m:null,
    scope:'Simulated independent channel; physical independence and accuracy are unverified.'};
  const fail=(state,reason,extra={})=>({...base,state,reason,...extra});
  if(!p?.fix_valid||!Number.isFinite(p.altitude_m))return fail('position_unavailable','GPS/height unavailable; reference cannot establish a current mask floor');
  const profile=profiles.find(b=>b.building_id===result.current.building_id);
  if(!profile||profile.building_id!==POLICY.building_id||profile.reference_id!==POLICY.reference_id||
    profile.revision!==POLICY.profile_revision||result.current.profile_revision!==profile.revision||
    p.reference_id!==profile.reference_id||p.altitude_datum!==POLICY.datum||result.source_mode!==POLICY.source_mode)
    return fail('reference_mismatch','Building, height datum or profile revision is not supported by the reference policy');
  if(!Number.isFinite(p.vertical_uncertainty_m)||p.vertical_uncertainty_m<0||p.vertical_uncertainty_m>POLICY.max_mask_uncertainty_m)
    return fail('uncertainty_rejected','Mask height uncertainty exceeds the reference policy');
  const candidates=sources.filter(s=>s?.kind==='height_reference');
  if(!candidates.length)return fail('missing','Independent height reference missing; current floor withheld');
  const compatible=candidates.filter(s=>s.source_id===POLICY.source_id&&s.device_id===result.device_id&&s.stream_id===result.stream_id&&s.seq===result.seq&&
    s.source_mode===POLICY.source_mode&&s.building_id===profile.building_id&&s.reference_id===profile.reference_id&&
    s.profile_revision===profile.revision&&s.altitude_datum===POLICY.datum&&s.method==='simulated_external_height_observation'&&
    Number.isFinite(s.height_m)&&Number.isFinite(s.uncertainty_m)&&s.uncertainty_m>=0&&s.uncertainty_m<=POLICY.max_reference_uncertainty_m);
  if(compatible.length!==candidates.length)return fail('reference_mismatch','Untrusted, mismatched or malformed height reference; current floor withheld');
  if(compatible.some(s=>!Number.isFinite(Date.parse(s.sample_time))||t-Date.parse(s.sample_time)<0||t-Date.parse(s.sample_time)>POLICY.max_age_ms))
    return fail('stale','Height reference is stale or future-dated; current floor withheld');
  const checks=compatible.map(reference=>({reference,offset_m:p.altitude_m-reference.height_m,
    tolerance_m:p.vertical_uncertainty_m+reference.uncertainty_m+POLICY.comparison_margin_m,
    model_offset_m:Number.isFinite(result.current.estimate.height)?result.current.estimate.height-reference.height_m:null,
    model_tolerance_m:Number.isFinite(result.current.estimate.width)?result.current.estimate.width+reference.uncertainty_m+POLICY.comparison_margin_m:null}));
  const disagreement=checks.find(c=>Math.abs(c.offset_m)>c.tolerance_m);
  if(disagreement)return fail('disagreement','Height calibration disagrees with the independent reference; current floor withheld',disagreement);
  const modelDisagreement=checks.find(c=>c.model_offset_m!==null&&Math.abs(c.model_offset_m)>c.model_tolerance_m);
  if(modelDisagreement)return fail('model_disagreement','Smoothed model height disagrees with the independent reference; current floor withheld',modelDisagreement);
  return {...base,...checks[0],state:'supported',reason:'Mask and model heights are supported by a fresh simulated reference; this does not prove physical calibration'};
}
