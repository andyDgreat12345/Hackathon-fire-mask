import { estimateFloors } from './floorlab.mjs';
import { buildings, scenarios } from './replay-data.mjs';

export function getScenario(id) { return scenarios.find(sc => sc.id===id); }

function sample(scenario, at) {
  const building=buildings.find(b=>b.id===scenario.building);
  const truth=building.floors.find(f=>f.label===scenario.floor);
  const blackout=scenario.id==='dropout' && at>=9 && at<23;
  const uncertain=scenario.id==='ambiguous' && at>=4 && at<18;
  const noise=[.1,-.4,.8,.2,-.6,.3,.5,-.2][at%8];
  const fix=blackout?null:{
    at, lon:uncertain ? (buildings[0].lon+buildings[1].lon)/2 : building.lon + noise*.000026,
    lat:uncertain ? (buildings[0].lat+buildings[1].lat)/2 : building.lat - noise*.000021,
    horizontal:uncertain?75:13,
    height:truth.height+noise+(scenario.id==='dropout'?1.05:.20),
    vertical:uncertain?2.8:scenario.id==='dropout'?.67:.49,
  };
  return {
    sequence:at+1, at, fix, source:'synthetic_fixture', tvoc:100+((at*13+scenario.sos*7)%42),
    battery:82-Math.floor(at/17), sos:at===scenario.sos,
  };
}

export function buildingCandidates(fix) {
  if (!fix) return [];
  return buildings.filter(b => {
    const dx=Math.max(0,Math.abs(fix.lon-b.lon)-b.halfLon)*111320*Math.cos(b.lat*Math.PI/180);
    const dy=Math.max(0,Math.abs(fix.lat-b.lat)-b.halfLat)*111320;
    return Math.hypot(dx,dy) <= fix.horizontal;
  }).map(b=>b.id);
}

export function replay(scenario, step, method) {
  let lastFix=null;
  let signal=null;
  const timeline=[];
  const frames=[];
  const compare={median:{emitted:0,covered:0,unknown:0,bands:0},ai:{emitted:0,covered:0,unknown:0,bands:0}};
  for (let at=0;at<=step;at++) {
    const frame=sample(scenario,at);
    frames.push(frame);
    const candidates=buildingCandidates(frame.fix);
    const profile=candidates.length===1?buildings.find(b=>b.id===candidates[0]):null;
    const estimates={median:estimateFloors(frames,profile,'median'),ai:estimateFloors(frames,profile,'ai')};
    for(const name of ['median','ai']) {
      const c=compare[name], e=estimates[name];
      if(e.state==='unknown') c.unknown++;
      else {
        c.emitted++; c.bands+=e.floors.length;
        if(profile.id===scenario.building && e.floors.includes(scenario.floor)) c.covered++;
      }
    }
    const gps=frame.fix ? (candidates.length===1?'fix':'ambiguous') : 'lost';
    if (gps!==signal) {
      timeline.push({at,label:gps==='ambiguous'?'Fix overlaps two towers':gps==='lost'?'GPS fix lost':at===0?'GPS fix acquired':'GPS fix reacquired'});
      signal=gps;
    }
    const location={signal:gps,candidates,estimate:estimates[method]};
    if (frame.fix) lastFix={fix:frame.fix, candidates, estimate:estimates[method]};
    const panelAt=scenario.sos-3;
    if (at===panelAt) timeline.push({at,label:'Building panel reported a simulated alarm'});
    if (frame.sos) timeline.push({at,label:'Manual SOS received'});
    if (at===step) {
      return {
        scenario:scenario.id, step, method, frame, location, lastFix, timeline,
        panel: step>=panelAt?{at:panelAt,zone:'Training detector zone',buildingId:scenario.id==='ambiguous'?null:scenario.building}:null,
        incident: step>=scenario.sos ? {id:scenario.id+'-sos-1',openedAt:scenario.sos,source:'Manual mask SOS'} : null,
        track: frames.slice(-14).map(sample=>sample.fix),
        compare, comparisonStops:step+1,
      };
    }
  }
}

