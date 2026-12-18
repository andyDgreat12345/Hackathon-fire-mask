import planFootprints from './data/futian-plan-footprints.json' with {type:'json'};
import base from './data/building-catalog.json' with {type:'json'};
import {planExamples} from './map-floors.mjs';
import {planningStoreys} from './floor-prediction.mjs';
import {buildingFeatures,predictShadowFloorCount,floorModelValidation} from './floor-count.mjs';
export {floorModelValidation};
export const catalogVersion=base.version+':futian-plan-models-v1';
const shadowCache=new Map();
export const bounds=base.bounds;
// Sensitivity envelope, NOT a confidence interval or commissioned floor model.
export function floorEnvelope(height){
 if(!Number.isFinite(height)||height<=0)return null;
 return {min:Math.max(1,Math.floor((height*.8-10)/4.5)),max:Math.max(1,Math.ceil(height*1.2/2.7)),
  method:'Height sensitivity: ±20%; roof/mechanical allowance 0–10 m; storey height 2.7–4.5 m',calibrated:false};
}
export function projectBuilding(b){
 const evidence=b.evidence??[];
 const report=evidence.filter(e=>e.kind==='floor_attestation').at(-1);
 const example=planExamples.find(item=>item.id===b.id);
 const counts=[report?.levels,b.reported_levels,...(b.evidence??[]).filter(e=>e.kind==='building_record').map(e=>e.levels)].filter(Number.isInteger);
 const conflict=new Set(counts).size>1;
 const uploaded=(b.evidence??[]).filter(e=>e.kind==='building_record').at(-1);
 const levels=conflict?null:counts[0]??null;
 const height=uploaded?.height_m??b.height_m;
 const heightGap=Number.isFinite(b.ai_height_m)&&Number.isFinite(b.reported_height_m)?Math.abs(b.ai_height_m-b.reported_height_m):null;
 const height_conflict=heightGap!==null&&heightGap>Math.max(10,b.reported_height_m*.25);
 const height_count_conflict=levels&&height?(height/levels<2||height/levels>8):false;
 const shadowKey=b.id+':'+b.ai_height_m;
 if(!shadowCache.has(shadowKey))shadowCache.set(shadowKey,predictShadowFloorCount(buildingFeatures(b)));
 const shadow_floor_model=shadowCache.get(shadowKey);
 const projected={...b,...(example?.venue?{venue_storeys:{...example.venue,scope:'whole venue'}}:{}),plan_scope_review:!!example?.review,user_floor_report:report??null,shadow_floor_model,planning_floors:floorEnvelope(height),height_conflict,height_count_conflict:!!height_count_conflict,height_gap_m:heightGap,name:uploaded?.name||b.name,height_m:height,levels,
  floor_profile:uploaded?.floor_profile??b.floor_profile??[],profile_uncertainty_m:uploaded?.profile_uncertainty_m??null,
  floor_labels:conflict?[]:uploaded?.floor_labels?.length?uploaded.floor_labels:b.floor_labels??[],
  floors:levels?{min:levels,max:levels,method:'Reported count; floor names and elevations require separate evidence',calibrated:false}:null,
  floor_status:conflict?'conflict':levels?'reported':(height_conflict||height_count_conflict)?'review':'unknown',
  evidence_status:(conflict||(!levels&&(height_conflict||height_count_conflict)))?'review_required':uploaded?'operator_uploaded':levels?'community_reported':Number.isFinite(height)?(b.evidence?.some(e=>e.kind==='ai_height')?'ai_height_estimate':'community_height'):'footprint_only'};
 return {...projected,planning_prediction:planningStoreys(projected)};
}
export function catalogWithUploads(rows=[]){
 const map=new Map([...base.records,...planFootprints].map(b=>[b.id,structuredClone(b)]));
 for(const row of rows){const e=typeof row.payload==='string'?JSON.parse(row.payload):row;
  const old=map.get(e.building_id);if(!old&&!e.geometry)continue;
  const b=old??{id:e.building_id,name:e.name||e.building_id,center:e.center,geometry:e.geometry,height_m:null,reported_levels:null,floor_labels:[],source:'operator_upload',evidence:[]};
  b.evidence.push({...e,kind:e.source_mode==='user_attestation'?'floor_attestation':'building_record',import_id:row.import_id,uploaded_at:row.created_at});map.set(b.id,b);
 }
 return [...map.values()].map(projectBuilding);
}
export function catalogSummary(rows){return {total:rows.length,with_height:rows.filter(b=>Number.isFinite(b.height_m)).length,
 reported:rows.filter(b=>b.floor_status==='reported').length,estimated:rows.filter(b=>b.floor_status==='estimated').length,
 unknown:rows.filter(b=>b.floor_status==='unknown'||b.floor_status==='review').length,conflicts:rows.filter(b=>b.floor_status==='conflict').length,
 exact_floor_labels:rows.filter(b=>b.floor_labels.length).length,planning_available:rows.filter(b=>b.planning_prediction.state==='experimental').length,model_withheld:rows.filter(b=>!b.levels).length,height_conflicts:rows.filter(b=>b.height_conflict||b.height_count_conflict).length,source_version:catalogVersion};}
export const catalogProvenance=base.provenance;
export function csvCell(value){const s=value==null?'':typeof value==='object'?JSON.stringify(value):String(value);return '"'+(/^[=+\-@\t\r]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';}
export function buildingsCSV(rows){rows=rows.map(r=>({...r,longitude:r.center?.[0],latitude:r.center?.[1],planning_estimate:r.planning_prediction?.estimated_storeys,planning_min:r.planning_prediction?.range?.min,planning_max:r.planning_prediction?.range?.max,prediction_status:r.planning_prediction?.state,prediction_usable_for_rescue:false,licenses:r.evidence?.some(e=>e.kind==='ai_height')?'ODbL-1.0;CC-BY-NC-4.0':'ODbL-1.0;operator evidence terms'}));const cols=['id','name','longitude','latitude','licenses','height_m','levels','planning_estimate','planning_min','planning_max','prediction_status','prediction_usable_for_rescue','floor_status','evidence_status','floor_labels','floors','venue_storeys','evidence'];return [cols.join(','),...rows.map(r=>cols.map(c=>csvCell(r[c])).join(','))].join('\r\n');}
