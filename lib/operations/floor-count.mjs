import model from './data/floor-count-model.json' with {type:'json'};
export const floorModelValidation={version:model.version,operationally_approved:false,...model.validation.all_heldout,
 reason:'Failed the predeclared held-out coverage criterion; highrise coverage was75%. Labels are community storey counts, not surveyed floor labels.'};
export function buildingFeatures(b){
 if(!Number.isFinite(b.ai_height_m)||b.geometry?.type!=='Polygon')return null;
 const p=model.feature_spec.projection;let area=0,perimeter=0;
 for(let k=0;k<b.geometry.coordinates.length;k++){
  const ring=b.geometry.coordinates[k].map(v=>[(v[0]-p.origin_lon)*p.metres_per_degree_lon,(v[1]-p.origin_lat)*p.metres_per_degree_lat]);let signed=0;
  for(let i=0;i<ring.length-1;i++){signed+=ring[i][0]*ring[i+1][1]-ring[i+1][0]*ring[i][1];perimeter+=Math.hypot(ring[i+1][0]-ring[i][0],ring[i+1][1]-ring[i][1]);}
  area+=(k===0?1:-1)*Math.abs(signed)/2;
 }
 if(area<=0||perimeter<=0)return null;return [b.ai_height_m,area,perimeter,4*Math.PI*area/perimeter**2];
}
export function predictShadowFloorCount(features){
 if(!Array.isArray(features)||features.length!==4||features.some(v=>!Number.isFinite(v)))return {state:'missing_features',operationally_approved:false};
 if(features.some((v,i)=>v<model.feature_fit_min[i]||v>model.feature_fit_max[i]))return {state:'outside_training_range',operationally_approved:false};
 const input=features.map(Math.fround);let total=0;
 for(const tree of model.trees){let at=0;while(tree[at][0]!==-1){const n=tree[at];at=input[n[2]]<=n[3]?n[0]:n[1];}total+=tree[at][4];}
 const estimate=total/model.trees.length,q=model.calibration.radius_floors;
 return {state:'validation_failed',version:model.version,operationally_approved:false,estimated_storeys:estimate,
  research_interval:{min:Math.max(1,Math.ceil(estimate-q)),max:Math.max(1,Math.floor(estimate+q))},
  reason:'Research output withheld from operational floor fields because held-out validation failed'};
}
