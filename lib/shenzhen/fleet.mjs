import { buildings, scenarios } from './replay-data.mjs';
import { getScenario, replay } from './replay.mjs';

const fleetId = index => 'SIM-MASK-'+String(index+1).padStart(5,'0');
const fleetSize=10000;
export const groups = [
  'Futian North', 'Futian Central', 'Futian South', 'Huaqiangbei', 'Lianhua',
  'Shatou', 'Meilin', 'Yuanling', 'Xiangmihu', 'Huafu',
];
export const fleetStates=['Reporting','Overdue','Offline','Needs service','SOS'];
function deviceAt(index, activeScenario, step) {
  const age=(index*193+step*7)%1000;
  const state=activeScenario && index===0 && step>=getScenario(activeScenario).sos ? 'SOS' :
    age>=977 ? 'Offline' : age>=914 ? 'Overdue' : index%79===0 ? 'Needs service' : 'Reporting';
  return {id:fleetId(index),
    group:groups[Math.floor(index/1000)],
    state, ageSeconds:state==='Offline'?181+age%420:state==='Overdue'?76+age%95:5+age%40,
    battery:index%79===0?12+index%6:30+index%65};
}

export function fleetSnapshot({scenario='dropout',step=0,group='',state='',page=1,search=''}) {
  const rollup=Object.fromEntries(fleetStates.map(k=>[k,0]));
  const districts=groups.map(name=>({name,total:0,needsAttention:0,sos:0}));
  const rows=[];
  const normalized=search.trim().toLowerCase();
  const offset=(page-1)*20;
  let matching=0;
  const frame=replay(getScenario(scenario),step,'ai');
  for(let index=0;index<fleetSize;index++){
    const device=deviceAt(index,scenario,step);
    const district=districts[Math.floor(index/1000)];
    rollup[device.state]++;
    district.total++;
    if(device.state!=='Reporting') district.needsAttention++;
    if(device.state==='SOS') district.sos++;
    if((group && device.group!==group)||(state && device.state!==state)||(normalized && !device.id.toLowerCase().includes(normalized)))continue;
    if(matching>=offset&&rows.length<20) rows.push(device);
    matching++;
  }
  const panel = frame.panel ? {
    source:'Simulated building panel', eventId:'TRAINING-PANEL-'+scenario.toUpperCase(), kind:'Smoke zone alarm',
    buildingId:frame.panel.buildingId, at:frame.panel.at,
  } : null;
  return {source:'synthetic_fixture',total:fleetSize,rollup,districts,rows,matching,page,
    liveScenario:scenario,step,trigger:frame.incident,
    panel:panel ? {...panel,building:buildings.find(b=>b.id===panel.buildingId)?.name??'Tower unconfirmed'}:null,
    // Comparison at the operator level. These are detector zone reports, not occupancy locations.
    sources:{wearables:'Simulated',buildingPanel:'Simulated adapter',agency:'Partner access pending'},
    design:{normalIntervalSeconds:30,normalReportsPerSecond:Math.ceil(fleetSize/30),burstReportsPerSecond:1000},
  };
}

export { scenarios };
