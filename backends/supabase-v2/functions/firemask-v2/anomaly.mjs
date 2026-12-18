import model from './anomaly-model.json' with {type:'json'};
import {buildFeatures,FEATURE_VERSION} from './features.mjs';
import {forestScore} from './forest.mjs';
export function assessAnomaly(context){
  const features=buildFeatures(context),p=context.packet;
  const base={...features,sample_time:p.sample_time,model_version:model.model_version,model_scope:model.scope,shadow:true,
    interpretation:model.interpretation,score:null,threshold:model.threshold,unusual:null,unusual_features:[]};
  if(features.feature_status!=='ready')return {...base,status:'insufficient_history',reason:'Collect eight compatible packets before scoring.'};
  if(p.source_mode!=='synthetic_fixture'||p.adapter?.name!=='cloud-simulator'||p.adapter?.version!=='1'||p.firmware_version!=='cloud-simulator-v1')
    return {...base,status:'not_applicable',reason:'This model was evaluated on synthetic cloud-simulator data only. Physical calibration is pending.'};
  try{
    if(model.feature_version!==FEATURE_VERSION)throw new Error('feature_version_mismatch');
    const score=forestScore(model,features.feature_vector);
    const unusual_features=features.feature_names.map((name,i)=>({name,value:features.feature_vector[i],reference_low:model.feature_reference_low[i],reference_high:model.feature_reference_high[i],
      deviation:Math.abs(features.feature_vector[i]-model.feature_reference_median[i])/(1e-6+model.feature_reference_high[i]-model.feature_reference_low[i])}))
      .filter(f=>f.value<f.reference_low||f.value>f.reference_high).sort((a,b)=>b.deviation-a.deviation).slice(0,4)
      .map(({deviation,...f})=>f);
    return {...base,status:'scored',score,unusual:score>=model.threshold,unusual_features,reason:'Reference-range differences describe features; they do not identify a cause.'};
  }catch{return {...base,status:'unavailable',reason:'The anomaly scorer is unavailable; raw intake, quality rules and SOS remain independent.'};}
}
