// The floor plate, assignments and event streams are exercise fixtures.
export const profile = {
  buildingId: "tower-b",
  name: "Demo Tower B",
  built: 2006,
  source: "Scripted floor plan · revision 1",
  ground: "Main entrance grade",
  levels: /** @type {[string, number][]} */ ([
    ["B1", -3.5], ["1", 0], ["2", 4.8], ["3", 8], ["4", 11.2],
    ["5", 14.4], ["6", 17.6], ["7", 20.8], ["8", 24], ["9", 27.2], ["10", 30.4], ["11", 33.6], ["12", 36.8]
  ]),
  zones: ["North stair", "South stair", "Main exit", "Assembly point"],
};
export const checkpointTimes = [0, 20, 45, 70, 100, 130];
const households = [
  {id:"7A", mask:"SIM-7A", events:[
    [20,"position",24,1.1,"North stair"], [20,"motion",0.42,0.64], [45,"fix-lost"],
    [45,"sos"], [70,"motion",0.02,0.03],
    [70,"position",23.4,2,"North stair"], [100,"offline"], [130,"responder","Assistance needed · contact confirmed"],
  ]},
  {id:"3A", mask:"SIM-3A", events:[
    [20,"motion",0.03,0.05], [20,"position",8,1,"Unit"],
    [70,"exit","Assembly point roll call"],
  ]},
  {id:"5B", mask:"SIM-5B", events:[
    [20,"motion",0.55,0.82], [20,"position",14.6,1.3,"South stair"],
    [45,"motion",0.55,0.82], [45,"position",8.4,1.2,"South stair"],
    [70,"motion",0.55,0.82], [70,"position",0.6,1,"Main exit"],
    [100,"exit","Warden verified at main exit"],
  ]},
  {id:"8B", mask:"SIM-8B", events:[
    [20,"motion",0.24,0.85], [20,"position",27,2.4,"Unit"],
    [45,"motion",0.24,0.85], [45,"position",26,3.6,"Unverified zone"],
    [70,"offline"],
  ]},
  {id:"9C", mask:"SIM-9C", events:[]},
  {id:"B1", mask:"SIM-B1", events:[
    [20,"position",-3.5,1,"Basement"], [20,"motion",0.02,0.04],
    [45,"motion",0.37,0.60], [45,"position",-1.8,2.3,"South stair"],
    [70,"exit","Warden verified at assembly point"],
  ]},
];

export const exerciseSources = [
  {id:"PANEL-201", time:0, source:"Simulated property panel", type:"Alarm", tower:"tower-b", zone:"Floor 7 · detector north", point:"Panel 1 / loop 2 / point 014"},
  {id:"CALL-119-01", time:20, source:"Mock Shenzhen 119 exercise", type:"Case received", tower:"tower-b", zone:"Caller reports Tower B", point:null},
  {id:"PANEL-202", time:45, source:"Simulated property panel", type:"Fault", tower:"tower-b", zone:"Floor 9 · Detector fault", point:"Panel 1 / loop 2 / point 039"},
  {id:"CALL-119-02", time:45, source:"Mock Shenzhen 119 exercise", type:"Another case received", tower:"tower-a", zone:"Caller reports Tower A", point:null},
  {id:"CALL-119-01", time:100, source:"Mock Shenzhen 119 exercise", type:"Exercise case updated", tower:"tower-b", zone:"Evacuation status requested", point:null},
];

export function floorRange(height, uncertainty, levels = profile.levels) {
  if (!Number.isFinite(height) || !Number.isFinite(uncertainty) || uncertainty < 0 || levels.length < 2) return [];
  const lower = height - uncertainty, upper = height + uncertainty;
  return levels.filter(([, elevation], index) => {
    const left = levels[index - 1]?.[1] ?? 2 * elevation - levels[1][1];
    const right = levels[index + 1]?.[1] ?? 2 * elevation - levels[index - 1][1];
    return upper >= (left + elevation) / 2 && lower <= (elevation + right) / 2;
  }).map(([floor]) => floor);
}

export function classifyMotion(rms, cadence) {
  if (rms >= 0.3 && cadence >= 0.55) return "Carry-like motion";
  if (rms <= 0.08) return "Stationary mask";
  return "Motion unclear";
}

function householdAt(household, time) {
  let position = null, motion = null, sos = null, exit = null, contact = null, offline = false, usableFix = false;
  for (const [at, type, value, uncertainty, zone] of household.events) {
    if (at > time) break;
    if (type === "position") {
      position = {at, height:value, uncertainty, zone, floors:floorRange(value, uncertainty)};
      usableFix = true;
    }
    if (type === "fix-lost") usableFix = false;
    if (type === "motion") motion = {at, label:classifyMotion(value, uncertainty)};
    if (type === "sos") sos = at;
    if (type === "exit") exit = {at, source:value};
    if (type === "responder") contact = {at, source:value};
    if (type === "offline") offline = true;
  }
  const current = position && usableFix && !offline && time - position.at <= 30 ? position : null;
  const status = exit ? "Confirmed out" : contact ? "Confirmed assistance needed" : sos !== null ? "Help requested" : "Unaccounted for";
  const activity = offline ? "Signal lost" : motion && time - motion.at <= 30 ? motion.label : "No recent mask activity";
  return {id:household.id, mask:household.mask, position, current, status, activity, exit, contact, sos};
}

function matchPanelAndDispatch(sources) {
  const panel = sources.find(event => event.source === "Simulated property panel" && event.type === "Alarm" && event.tower === profile.buildingId);
  if (!panel) return { panel, dispatch:undefined };
  const candidates = sources.filter(event => event.type === "Case received" && event.tower === panel.tower &&
     Math.abs(event.time-panel.time) <= 90);
  if (candidates.length !== 1) return {panel, dispatch:undefined};
  const caseId = candidates[0].id;
  const dispatch = sources.filter(event => event.id === caseId && event.tower === panel.tower).at(-1);
  return {panel, dispatch};
}

export function evacuationAt(time) {
  const roster = households.map(household => householdAt(household, time));
  const sources = exerciseSources.filter(event => event.time <= time);
  const {panel, dispatch} = matchPanelAndDispatch(sources);
  const focused = roster.filter(row => row.status === "Help requested" || row.status === "Confirmed assistance needed");
  return {
    roster, panel, dispatch, focused,
    sources: sources.map(event => ({...event, scope: event.tower === profile.buildingId ? "Tower B case" : "Separate tower"})),
  };
}

export function assistedEvidence(caseId) {
  const checkpoint = {
    "exit-without-mask":[70,"3A"], "sos-no-fix":[45,"7A"], "moving-no-exit":[45,"5B"],
    "other-tower":[45,null], "contact-confirmed":[130,"7A"], "motion-without-proof":[85,"8B"],
  }[caseId];
  if (!checkpoint) return "No assessment for this case.";
  const [time, household] = checkpoint;
  const view = evacuationAt(time);
  if (!household) {
    const other=view.sources.find(event=>event.type==="Another case received");
    return `Panel alarm ${view.panel?.id??"unknown"}: ${view.panel?.tower??"unknown"}. Dispatch record ${other?.id??"unknown"}: ${other?.scope??"needs review"}.`;
  }
  const row=view.roster.find(item=>item.id===household);
  if (!row) return "Household not on roster.";
  const location=row.current ? `Mask floors ${row.current.floors.join(" / ")||"unknown"}, ${row.current.zone}.`
    : row.position ? `Current floor unknown. Last mask estimate: ${row.position.floors.join(" / ")||"unknown"}, ${time-row.position.at} s old.`
    : "No mask location.";
  const confirmation=row.exit?.source??row.contact?.source;
  return `Household ${row.id}: ${row.status}. ${confirmation?confirmation+". ":""}${row.activity}. ${location}`;
}

export function summarizeFloorRanges(cases) {
  const emitted = cases.filter(row => row.floors.length);
  const covered = emitted.filter(row => row.floors.includes(row.truth)).length;
  return {
    covered, total:cases.length, emitted:emitted.length, unknown:cases.length-emitted.length,
    missed:emitted.length-covered,
    meanWidth:emitted.length ? emitted.reduce((sum,row)=>sum+row.floors.length,0)/emitted.length : null,
  };
}
