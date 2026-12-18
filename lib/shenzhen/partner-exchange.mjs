import { buildings } from './replay-data.mjs';
import { getScenario, replay } from './replay.mjs';
import { responseBrief } from './response.mjs';

export const drillCases = [
  {id:'matched', label:'Same tower', scenario:'dropout', description:'Panel and 119 exercise record agree on the tower. The mask has lost its fix.'},
  {id:'ambiguous', label:'Two possible towers', scenario:'ambiguous', description:'A wide GPS fix and an incomplete caller address leave two tower candidates.'},
  {id:'different', label:'Different towers', scenario:'clear', description:'Two nearby alarms arrive close together with different building IDs.'},
];

function at(seconds) {
  return new Date(Date.UTC(2026, 10, 14, 0, 0, seconds)).toISOString();
}

export function exampleBundle(caseId) {
  const drill=drillCases.find(c=>c.id===caseId);
  if(!drill) return null;
  const scenario=getScenario(drill.scenario);
  const frame=replay(scenario,scenario.sos,'ai');
  const summary=responseBrief(frame);
  const tower=buildings.find(b=>b.id===scenario.building);
  const panelTower=caseId==='different'?'tower-b':tower.id;
  const t=60+scenario.sos;
  // Fictional schema examples informed by public documents. These IDs and fields
  // are internal training fixtures and do not represent an agency API.
  const panel={
    source:'building_panel',id:'EX-PANEL-041',at:at(t-3),type:'fire_alarm',buildingId:panelTower,
    panel:'P-01',loop:'02',point:'018',zone:'Training detector zone',floorLabel:'7',
    state:'confirmed_in_drill',
  };
  const dispatch={
    source:'dispatch_exercise',id:'EX-119-027',at:at(t-1),type:'call_received',
    reportedLocation:caseId==='ambiguous'?'Futian training complex, tower unconfirmed':tower.name,
    buildingId:caseId==='ambiguous'?null:tower.id,
    status:'received',report:'Caller reports smoke in the exercise building.',
  };
  const mask={
    source:'firemask',id:'EX-MASK-001-SOS',at:at(t),type:'manual_sos',device:'SIM-MASK-00001',
    buildingCandidates:frame.location.candidates,likelyFloor:summary.likelyFloor,possibleFloors:summary.floors,
    fixState:frame.location.signal,lastKnown:frame.lastFix?.candidates.length===1
      ?{buildingId:frame.lastFix.candidates[0],floors:frame.lastFix.estimate.floors,at:at(60+frame.lastFix.fix.at)}
      :null,
  };
  return {drill,panel,dispatch,mask};
}

export function correlate(bundle, maxGapSeconds=120) {
  const { panel, dispatch, mask }=bundle;
  const times=[panel.at,dispatch.at,mask.at].map(Date.parse);
  if(times.some(t=>!Number.isFinite(t))) return {state:'review',reason:'Missing source event time'};
  if(Math.max(...times)-Math.min(...times)>maxGapSeconds*1000) {
    return {state:'separate',reason:'Source events are outside the exercise time window'};
  }
  if(panel.buildingId&&dispatch.buildingId&&panel.buildingId!==dispatch.buildingId) {
    return {state:'separate',reason:'Panel and dispatch identify different towers'};
  }
  const maskTower = mask.buildingCandidates.length===1 ? mask.buildingCandidates[0] : mask.lastKnown?.buildingId;
  if(!panel.buildingId||!dispatch.buildingId||mask.buildingCandidates.length>1||!maskTower) {
    return {state:'review',reason:'Confirm the tower with the property or caller'};
  }
  if(maskTower!==panel.buildingId) return {state:'separate',reason:'Mask and panel evidence point to different towers'};
  if(mask.buildingCandidates.length===0) {
    const fixAge=Date.parse(mask.at)-Date.parse(mask.lastKnown?.at);
    if(!Number.isFinite(fixAge)||fixAge<0||fixAge>30000) return {state:'review',reason:'The last mask fix is too old for this exercise match'};
    return {state:'proposed',reason:'Panel and call identify the same tower; the mask’s last fix supports a proposed link'};
  }
  return {state:'proposed',reason:'Building IDs agree within the exercise time window'};
}

export function handoff(bundle) {
  const correlation=correlate(bundle);
  if(correlation.state!=='proposed') return null;
  const {panel,dispatch,mask}=bundle;
  return {
    environment:'training_only', interface:'firemask.exercise.handoff.v1',
    correlation:{decision:'operator_approved',buildingId:panel.buildingId,sourceEventIds:[panel.id,dispatch.id,mask.id]},
    incidentReference:dispatch.id,
    facilityAlarm:{zone:panel.zone,floor:panel.floorLabel,state:panel.state,observedAt:panel.at},
    wearerEvidence:{
      device:mask.device,state:mask.fixState,likelyFloor:mask.likelyFloor,
      possibleFloors:mask.possibleFloors,lastKnown:mask.lastKnown,observedAt:mask.at,
    },
  };
}

export function exerciseReceipt(packet) {
  return packet?.environment==='training_only' ? {
    environment:'training_only', interface:'firemask.exercise.receipt.v1',
    incidentReference:packet.incidentReference, status:'received_in_exercise',
    trackingId:'EX-RECEIPT-'+packet.incidentReference,
  } : null;
}
