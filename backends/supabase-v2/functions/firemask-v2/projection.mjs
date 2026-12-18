const unknown=reason=>({state:'unknown',floors:[],height:null,width:null,reason});
export function projectPipelineSnapshot(snapshot,now=Date.now()) {
  return {...snapshot,devices:snapshot.devices.map(row=>{
    const result=structuredClone(row.result);
    const age=Math.max(0,(now-Date.parse(result.sample_time))/1000);
    if (!Number.isFinite(age)||age>result.freshness_seconds) {
      result.current.estimate=unknown('No recent mask sample');result.current.baseline=unknown('No recent mask sample');
      result.current.building_id=null;result.current.candidates=[];result.current.likely_floor=null;
    }
    return {...row,result,age_seconds:Number.isFinite(age)?age:null,
      last_known_age_seconds:result.last_known?Math.max(0,(now-Date.parse(result.last_known.sample_time))/1000):null};
  })};
}
