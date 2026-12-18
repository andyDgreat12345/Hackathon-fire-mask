import { buildings } from './replay-data.mjs';

export const responseSteps = [
  {id:'acknowledge',status:'Acknowledged',label:'Acknowledge SOS'},
  {id:'handoff',status:'Exercise handoff logged',label:'Log handoff to drill lead'},
  {id:'accounted',status:'Wearer accounted for',label:'Record wearer accounted for'},
  {id:'followup',status:'Prevention follow-up recorded',label:'Record panel and mask follow-up'},
  {id:'close',status:'Exercise closed',label:'Close exercise'},
];

export function responseBrief(result) {
  const {location,frame,lastFix,step,panel}=result;
  const current = location.candidates.length === 1;
  const candidate = current ? buildings.find(b=>b.id===location.candidates[0]) : null;
  const asFloor = floors => floors.length ? floors.join(' / ') : 'Unknown';
  const age = lastFix === null ? null : step-lastFix.fix.at;
  const lastBuilding=lastFix?.candidates.length===1 ? buildings.find(b=>b.id===lastFix.candidates[0])?.name : null;
  const floors=location.estimate.floors;
  const likelyFloor = floors.length && candidate && location.estimate.height !== null ?
    candidate.floors.filter(f=>floors.includes(f.label)).reduce((a,b)=>
      Math.abs(a.height-location.estimate.height) <= Math.abs(b.height-location.estimate.height) ? a : b).label : null;
  return {
    likelyFloor, floors,
    panel,
    model: result.method==='ai' ? 'Floor Lab synthetic model' : 'Floor Lab causal median',
    building: candidate?.name ?? null,
    currentReason: location.estimate.reason,
    last: lastBuilding && {building:lastBuilding, floors:lastFix.estimate.floors, age},
    guidance: location.signal==='lost' ?
      'Confirm the tower and floor with the wearer or building control. The map shows the last report with a fix.' :
      !current ? 'Check which tower the wearer entered with building control before assigning a floor.' :
      likelyFloor ? 'Share the likely floor and the full candidate range with the drill lead. Ask for independent floor confirmation.' :
      'Check the building floor or zone with the wearer and building control.',
    handoff: [
      'SIMULATION • Manual SOS • Replay second '+step,
      'Current evidence: '+(candidate?.name ?? (location.candidates.length>1 ? 'Multiple tower candidates' : 'Tower unknown')),
      ...(panel ? ['Simulated building-panel alarm: '+(buildings.find(b=>b.id===panel.buildingId)?.name??'tower unconfirmed')+' • '+panel.zone] : []),
      'Likely floor: '+(likelyFloor??'Unknown')+' • Candidate floors: '+asFloor(floors),
      ...(!frame.fix && lastBuilding ? ['Last fix: '+lastBuilding+' • Floors '+asFloor(lastFix.estimate.floors)+' • '+age+' seconds old'] : []),
      'Request independent confirmation from the wearer or building control.',
    ].join('\n'),
  };
}
