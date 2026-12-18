// Building count and wearer level are different quantities. These interfaces are
// planning/simulation only; they cannot promote a model into trusted rescue data.
export function planningStoreys(building){
 const s=building.shadow_floor_model;
 const base={version:'storey-planning-v1',operationally_approved:false,usable_for_rescue:false,validation_passed:false};
 if(building.plan_scope_review||building.height_conflict||building.height_count_conflict||building.floor_status==='conflict')return {...base,state:'source_conflict',reason:'Resolve the building source disagreement before using a count estimate'};
 if(s?.state!=='validation_failed'||!Number.isFinite(s.estimated_storeys))return {...base,state:s?.state??'missing_features',reason:'No supported model feature vector'};
 return {...base,state:'experimental',estimated_storeys:Math.max(1,Math.round(s.estimated_storeys)),range:s.research_interval,
  reason:'Research planning estimate. The frozen model failed its held-out release criterion; this range is not a verified floor schedule or per-building confidence guarantee.'};
}
export class PredictionInputError extends Error{constructor(message){super(message);this.status=400;}}
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
export function validateFloorProfile(value){
 if(!Array.isArray(value)||!value.length||value.length>300)throw new PredictionInputError('Floor profile needs 1–300 ordered floor intervals');
 const seen=new Set();let end=-Infinity;
 return value.map(r=>{
  if(!r||typeof r.label!=='string'||!r.label.trim()||r.label.length>20||seen.has(r.label.trim())||!finite(r.bottom_m,-100,1000)||!finite(r.top_m,-100,1000)||r.top_m<=r.bottom_m||r.bottom_m<end)throw new PredictionInputError('Floor profile labels must be unique, with ordered, non-overlapping entry-relative metre intervals');
  seen.add(r.label.trim());end=r.top_m;return {label:r.label.trim(),bottom_m:r.bottom_m,top_m:r.top_m};
 });
}
export function predictSimulatedFloor(building,input,now=Date.now()){
 if(!input||input.source_mode!=='simulation')throw new PredictionInputError('This endpoint accepts operator-generated simulation evidence only');
 if(typeof input.device_id!=='string'||!/^SIM-[A-Za-z0-9_.-]{1,50}$/.test(input.device_id))throw new PredictionInputError('Use an explicit SIM- device identity');
 if(!['available','lost','ambiguous'].includes(input.gps_state)||typeof input.sos!=='boolean'||typeof input.calibrated!=='boolean')throw new PredictionInputError('GPS, calibration and SOS states are required');
 if(input.height_m!=null&&!finite(input.height_m,-100,1000)||input.uncertainty_m!=null&&!finite(input.uncertainty_m,0,100)||input.reference_height_m!=null&&!finite(input.reference_height_m,-100,1000)||input.reference_uncertainty_m!=null&&!finite(input.reference_uncertainty_m,0,100))throw new PredictionInputError('Height and uncertainty fields must be finite metres');
 const stamp=Date.parse(input.sample_time),referenceStamp=Date.parse(input.reference_time);
 const base={version:'simulated-mask-floor-v1',source_mode:'simulation',building_id:building.id,device_id:input.device_id,sample_time:input.sample_time,
  building_assignment:'operator-selected simulation assumption, not a verified GPS building match',sos:input.sos,usable_for_rescue:false,operationally_approved:false,
  datum:'entry_relative_m',candidate_storeys:[],candidate_labels:[],height_interval_m:null};
 const unknown=(reason,more={})=>({...base,state:'unknown',reason,...more});
 if(!Number.isFinite(stamp)||!Number.isFinite(referenceStamp)||stamp>now+2000||referenceStamp>stamp||now-stamp>15000||stamp-referenceStamp>2000)return unknown('Stale, future or missing capture/reference time');
 if(input.gps_state!=='available')return unknown(input.gps_state==='lost'?'GPS lost: no current building association':'GPS overlaps possible buildings: current building association is ambiguous');
 if(input.height_m==null||input.uncertainty_m==null)return unknown('Current height measurement is unavailable');
 if(input.reference_height_m==null||input.reference_uncertainty_m==null)return unknown('A separate height reference is unavailable');
 if(!input.calibrated||input.datum!=='entry_relative_m')return unknown('Entry-relative height calibration is unavailable');
 if(Math.abs(input.height_m-input.reference_height_m)>input.uncertainty_m+input.reference_uncertainty_m)return unknown('The two simulated height channels disagree');
 // Preserve both declared bounds. Agreement is a consistency check, not proof
 // that either simulated source is unbiased or physically independent.
 const interval=[Math.min(input.height_m-input.uncertainty_m,input.reference_height_m-input.reference_uncertainty_m),Math.max(input.height_m+input.uncertainty_m,input.reference_height_m+input.reference_uncertainty_m)];
 if(building.plan_scope_review)return unknown('Public drawings and the mapped footprint require a scope review');
 if(building.floor_status==='conflict')return unknown('Reported building storey counts conflict');
 let candidates=[],method,labels=false;
 if(building.floor_profile?.length){
  const profile=validateFloorProfile(building.floor_profile),error=building.profile_uncertainty_m;
  if(!finite(error,0,5))return unknown('Uploaded floor profile has no bounded declared uncertainty');
  const spans=profile.map(f=>[f.bottom_m-error,f.top_m+error]);let cursor=interval[0];for(const [lo,hi] of spans){if(hi<cursor)continue;if(lo>cursor)break;cursor=Math.max(cursor,hi);if(cursor>=interval[1])break;}
  if(cursor<interval[1]||interval[0]<spans[0][0]||interval[1]>spans.at(-1)[1])return unknown('Height interval includes an unmodeled gap, basement or roof zone',{height_interval_m:interval});
  candidates=profile.map((f,i)=>({...f,index:i+1})).filter(f=>interval[1]>=f.bottom_m-error&&interval[0]<=f.top_m+error);
  method='Uploaded floor intervals; source claims remain unverified';labels=true;
 }else{
  if(building.height_conflict||building.height_count_conflict||building.floor_status==='conflict')return unknown('Building height/count evidence conflicts; a floor profile or resolved source is needed');
  if(!Number.isInteger(building.levels)||building.levels<1||!finite(building.height_m,1,1000))return unknown('A reported building count and compatible height are needed; rejected AI counts cannot seed mask localization');
  const n=building.levels,h=building.height_m;if(interval[0]<0||interval[1]>h*1.2)return unknown('Height uncertainty extends outside the modeled above-ground building envelope',{height_interval_m:interval});
  // Explicit sensitivity envelope, not a statistically calibrated height bound.
  candidates=Array.from({length:n},(_,i)=>({index:i+1,bottom_m:h*.8*i/n,top_m:h*1.2*(i+1)/n})).filter(f=>interval[1]>=f.bottom_m&&interval[0]<=f.top_m);
  method='Uniform storey hypothesis from reported count and height, with ±20% total-height sensitivity; actual floor names/elevations are unknown';
 }
 if(!candidates.length)return unknown('Height does not overlap a floor interval; basement/roof/gap location cannot be invented',{height_interval_m:interval,profile_method:method});
 if(candidates.length>6)return unknown('More than six levels remain possible; uncertainty is too wide to show a useful current level',{height_interval_m:interval,profile_method:method,candidate_count:candidates.length});
 return {...base,state:'estimated',height_interval_m:interval,candidate_storeys:candidates.map(f=>f.index),candidate_labels:labels?candidates.map(f=>f.label):[],profile_method:method,
  label_status:labels?'operator-uploaded labels, not independently verified':'illustrative 1-based storey indices, not numbered floor labels',
  reason:'Possible levels under simulated evidence and the stated building-profile assumptions. This does not establish an actual wearer position.'};
}
