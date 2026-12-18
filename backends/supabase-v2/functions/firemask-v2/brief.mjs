export function evidenceBrief(result,inputId){
  const ref={...(inputId==null?{}:{input_id:String(inputId)}),device_id:result.device_id,stream_id:result.stream_id,seq:result.seq,sample_time:result.sample_time};
  const facts=[{text:result.sos?'A manual SOS was reported.':'A mask reading was received.',source:ref}];
  if(result.current.estimate.floors.length)facts.push({text:`At sample time, possible floors: ${result.current.estimate.floors.join(' / ')} in ${result.current.building_id}.`,source:{...ref,profile_revision:result.current.profile_revision,model_version:result.model_version}});
  else facts.push({text:`At sample time, the floor was unknown: ${result.current.estimate.reason}.`,source:ref});
  if(result.last_known)facts.push({text:`Last-known floor evidence: ${result.last_known.floors.join(' / ')} in ${result.last_known.building_id}.`,
    source:{device_id:result.device_id,stream_id:result.last_known.stream_id,seq:result.last_known.seq,sample_time:result.last_known.sample_time,profile_revision:result.last_known.profile_revision}});
  for(const f of (result.quality?.recent_findings??[]).filter(f=>f.severity==='warning').slice(0,3))facts.push({text:f.message,source:{device_id:result.device_id,stream_id:result.stream_id,seq:f.sample_seq,sample_time:f.sample_time,diagnostic_code:f.code}});
  if(result.anomaly?.status==='scored')facts.push({text:result.anomaly.unusual?'The synthetic anomaly challenger flags an unusual pattern.':'The synthetic anomaly challenger is below its review threshold.',source:{...ref,model_version:result.anomaly.model_version}});
  return {version:'evidence-brief-v1',method:'Structured evidence template; no LLM call',title:result.sos?'SOS evidence brief':'Reading evidence brief',facts,
    unresolved:['A mask position does not establish wearer or evacuation status.','An anomaly score does not identify a sensor fault or confirm a fire.'],
    suggested_checks:[...new Set((result.quality?.recent_findings??[]).filter(f=>f.severity==='warning').map(f=>f.recommendation))].slice(0,3)};
}
