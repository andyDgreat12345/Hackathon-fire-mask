// Fixed inputs and thresholds for the Convention Center exercise.
const profiles={
 background:{tvoc:45,eco2:475,status:'ready'},
 elevated:{tvoc:730,eco2:2100,status:'ready'},
 warming:{tvoc:880,eco2:2300,status:'warming'},
};
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export const exerciseTvocElevated=(tvoc,baseline=profiles.background.tvoc)=>tvoc-baseline>=400;
export function simulatedAirReading(id,floor,point,profile){
 return {id,floor,point,baselineTvoc:45,...profiles[profile]};
}

export function analyzeVenueAir(readings=[],time=Infinity,linkToIncident=()=>true){
 const visible=readings.filter(reading=>(reading.atSecond??0)<=time).sort((a,b)=>(a.atSecond??0)-(b.atSecond??0));
 const unique=[...new Map(visible.map(reading=>[reading.id,reading])).values()];
 const exceedsBackground=reading=>exerciseTvocElevated(reading.tvoc,reading.baselineTvoc);
 const elevated=unique.filter(reading=>reading.status==='ready'&&exceedsBackground(reading)&&linkToIncident(reading));
 const observations=unique.map(reading=>{
  const anomaly=elevated.includes(reading);
  // Equivalent CO₂ is derived from the VOC sensor and adds no independent vote.
  const peer=anomaly&&elevated.find(peer=>peer.id!==reading.id&&peer.floor===reading.floor&&
   Math.abs((peer.atSecond??0)-(reading.atSecond??0))<=45&&distance(peer.point,reading.point)<=140);
  const state=reading.status!=='ready'?'warming':peer?'possible-smoke':anomaly?'elevated':exceedsBackground(reading)?'unlinked':'background';
  return {...reading,state,
   corroboratedAt:peer?Math.max(reading.atSecond??0,peer.atSecond??0):undefined};
 });
 const regions=observations.filter(reading=>reading.state==='possible-smoke')
  .map(({id,floor,point,corroboratedAt})=>({id,floor,point,atSecond:corroboratedAt,radius:44,kind:'smoke'}));
 return {observations,regions};
}
