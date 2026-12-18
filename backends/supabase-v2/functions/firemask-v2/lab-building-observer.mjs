// Reads ONLY server-supplied building context, never packet.sources. No simulator,
// answer key, altitude, checkpoint registry or signature-verifier dependencies.
export function checkLabBuildingObserver(result,context,previous){
 const out=(state,reason,more={})=>({version:'building-observer-v1',state,reason,...more});
 const p=context?.registration,seen=context?.observations,at=Date.parse(result.sample_time);
 if(!p||!Array.isArray(seen)||!seen.length)return out('missing','No independent building observation; current location is uncorroborated');
 if(!result.current.building_id)return out('position_unavailable','No primary building position; the observer cannot manufacture a current floor');
 const scoped=o=>o&&o.run_id===result.stream_id?.slice(4)&&o.device_id===result.device_id&&o.seq===result.seq&&
  o.stream_id===result.stream_id&&o.building_id===result.current.building_id&&o.source_mode==='synthetic_fixture'&&
  o.observer_id===p.observer_id&&o.visual_tag_id===p.visual_tag_id&&o.registry_version==='exercise-building-observer-v1';
 if(!seen.every(scoped))return out('identity_mismatch','Building observer, optical tag or sample scope does not match');
 if(!seen.every(o=>Number.isFinite(Date.parse(o.observed_at))&&Date.parse(o.observed_at)<=at&&Date.parse(o.observed_at)>=at-2000))
  return out('stale','Independent building observation is stale or from the future');
 if(seen.length!==1)return out('ambiguous','Multiple independent zone observations; location needs review');
 const o=seen[0],details={observer_id:o.observer_id,visual_tag_id:o.visual_tag_id,zone_id:o.zone_id,observed_at:o.observed_at,observed_floors:o.floors};
 if(!Array.isArray(o.floors)||o.floors.length<1||o.floors.length>2||new Set(o.floors).size!==o.floors.length||!o.floors.every(f=>typeof f==='string'))
  return out('ambiguous','Independent zone is too broad or lacks commissioned floor labels',details);
 const floors=result.current.estimate.floors;
 if(!floors.length)return out('position_unavailable','No primary position; the observer cannot manufacture a current floor',details);
 if(!floors.some(f=>o.floors.includes(f)))return out('disagreement','Signed location disagrees with the separately stored building observation',details);
 const last=previous?.version==='lab-evidence-fusion-v6'?previous.last_known:null;
 if(last?.observer_zone&&last.observer_zone!==o.zone_id){
  const handoffs=(context.transitions??[]).filter(t=>t.run_id===o.run_id&&t.device_id===o.device_id&&t.visual_tag_id===p.visual_tag_id&&
   t.observer_id===p.observer_id&&t.building_id===o.building_id&&t.source_mode==='synthetic_fixture'&&
   t.from_zone===last.observer_zone&&t.to_zone===o.zone_id&&Date.parse(t.observed_at)>Date.parse(last.sample_time)&&
   Date.parse(t.observed_at)<=at&&Date.parse(t.observed_at)>=at-2000);
  if(handoffs.length!==1)return out('transition_unconfirmed','Zone changed without an independent handoff observation; movement is unconfirmed',details);
 }
 return out('supported','Fresh independent zone observation agrees; this is corroboration, not proof of physical truth',details);
}
