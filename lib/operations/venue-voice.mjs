const north=value=>(value%360+360)%360;
const angleBetween=(from,to)=>north(to-from+180)-180;
// Plan coordinates run east (+X) and south (+Y). Compass bearings run clockwise.
export const planBearing=(a,b)=>north(Math.atan2(b[0]-a[0],a[1]-b[1])*180/Math.PI);

export function movingBearing(trail,previous){
 if(trail.length<2)return previous;
 const first=trail[0],last=trail.at(-1);
 return Math.hypot(last[0]-first[0],last[1]-first[1])>=3?planBearing(first,last):previous;
}

const spokenFloor=id=>id.startsWith('B')?'basement level '+id.slice(1):'floor '+id.replace(/F$/,'');
const note=(kind,text)=>({kind,text,key:kind});

function alignedHeading(sample,time){
 if(!sample||![sample.degrees,sample.accuracy,sample.observedAt,sample.planNorth??0].every(Number.isFinite)||
  sample.accuracy<0||sample.accuracy>20||sample.observedAt>time||time-sample.observedAt>6)return null;
 return north(sample.degrees-(sample.planNorth??0));
}

function turnInstruction(facing,target){
 const signed=angleBetween(facing,target),amount=Math.abs(signed);
 if(amount<=20)return {turn:'straight',turnDegrees:0,text:''};
 if(amount>=155)return {turn:'around',turnDegrees:180,text:'Turn around.'};
 const turn=signed>0?'right':'left',turnDegrees=5*Math.round(amount/5);
 return {turn,turnDegrees,text:'Turn '+turn+' about '+turnDegrees+' degrees.'};
}

export function calculateVenueVoice(model,solution,heading,time){
 const {location,evaluation,alarm,fire}=solution;
 if(location.state!=='identified')return note('location','Position uncertain. Direction guidance paused.');
 if(evaluation.outside)return note('arrived','Outdoor checkpoint reached.');
 if(alarm&&!fire)return note('pending',evaluation.reason);
 if(evaluation.guidance?.phase==='room-blocked')return note('room-hold','Stay in the room. The doorway route is blocked. SOS stays active.');
 if(evaluation.guidance?.phase==='room')return note('room','Go to the marked doorway and enter the hallway.');
 const route=evaluation.selected;
 if(!route)return note('hold','Stop. No clear route in the drill.');

 const facing=alignedHeading(heading,time);
 const scale=model.unitMeters??.165;
 if((location.radius??0)*scale>2)return note('location','Position too uncertain for turn guidance.');
 const length=part=>Math.hypot(part.b[0]-part.a[0],part.b[1]-part.a[1])*scale;
 const parts=route.travel.filter(part=>part.stairs?part.from!==part.to:length(part)>.05);
 const start=parts.findIndex(part=>part.stairs||length(part)>=.5);
 const part=parts[start];
 if(!part)return note('hold','Pause at the current position.');
 const targetBearing=planBearing(part.a,part.b);
 const turn=facing===null?null:turnInstruction(facing,targetBearing);
 const bearing=turn?{facing,targetBearing,turn:turn.turn,turnDegrees:turn.turnDegrees}:{};

 if(part.stairs){
  const flight=model.flights.find(item=>item.id===part.edgeId);
  if(!flight)return note('hold','Stair connection uncertain. Pause here.');
  const landing=route.landing?.floor??(part.to>part.from?flight.to:flight.from);
  const startLevel=model.floors.find(item=>item.id===(landing===flight.to?flight.from:flight.to));
  const endLevel=model.floors.find(item=>item.id===landing);
  const stair=model.stairs.find(item=>item.id===flight.stair).label;
  const direction=endLevel.z>startLevel.z?'up':'down';
  const enters=part.from===0||part.from===1;
  const text=route.landing?.retreat?'Turn back. Go '+direction+' to the '+spokenFloor(landing)+' landing.':
   (enters?'Take the ':'Continue on the ')+stair+' '+direction+' to '+spokenFloor(landing)+'.';
  return {kind:'stairs',key:'stairs:'+flight.id+':'+landing+(route.landing?.retreat?':return':''),
   text,landing,stairDirection:direction,gate:route.gate,...bearing};
 }

 if(!turn)return note('heading','Compass heading uncertain. Pause turn guidance.');
 let walkingMeters=0;
 let end=start;
 for(;end<parts.length;end++){
  const segment=parts[end];
  const exits=kind=>kind==='exit'||kind==='outdoor';
  if(segment.stairs||segment.kind!==part.kind&&(exits(segment.kind)||exits(part.kind))||
   Math.abs(angleBetween(targetBearing,planBearing(segment.a,segment.b)))>18)break;
  walkingMeters+=length(segment);
 }
 const meters=Math.max(1,Math.round(walkingMeters));
 const gate=model.gates.find(item=>item.id===route.gate)?.label;
 const nextStair=parts.slice(end).find(segment=>segment.stairs);
 const stairId=nextStair&&model.flights.find(flight=>flight.id===nextStair.edgeId)?.stair;
 const stair=stairId&&model.stairs.find(item=>item.id===stairId)?.label;
 let destination='';
 if(part.kind==='outdoor')destination=' to the outdoor checkpoint';
 else if(part.kind==='exit')destination=' to '+gate;
 else if(stair)destination=(parts[end]===nextStair?' to the ':' toward the ')+stair;
 else if(gate)destination=' toward '+gate;
 const motion='forward about '+meters+' '+(meters===1?'meter':'meters')+destination+'.';
 const text=(turn.text?turn.text+' Then walk ':'Walk ')+motion+(part.kind==='exit'?' Go through the gate.':'');
 const section=part.kind==='exit'||part.kind==='outdoor'?part.kind:'hallway';
 return {kind:turn.turn==='straight'?'straight':'turn',key:['hall',route.gate,Math.round(targetBearing/15)%24,turn.turn,section].join(':'),
  text,meters,gate:route.gate,section,...bearing};
}

export function coversVoiceCue(previous,cue){
 if(previous?.key===cue.key)return true;
 // The turn already said how far to walk on this leg.
 return previous?.kind==='turn'&&cue.kind==='straight'&&previous.gate===cue.gate&&previous.section===cue.section&&
  Math.abs(angleBetween(previous.targetBearing,cue.targetBearing))<=15;
}

export function voiceInterrupt(previous,route,blockers,spoken,cue){
 if(!previous)return null;
 if(spoken?.key!==cue.key&&['room-hold','hold','location','heading'].includes(cue.kind))return 'stop';
 const affected=blockers.filter(block=>previous.edges.includes(block.id)&&!route.edges.includes(block.id)&&['danger','closed'].includes(block.state));
 if(affected.some(block=>block.state==='danger'))return 'smoke';
 if(affected.length||(previous.gate!==null&&route.gate!==null&&previous.gate!==route.gate))return 'route';
 if(spoken?.kind==='stairs'&&cue.kind==='stairs'&&spoken.stairDirection!==cue.stairDirection&&cue.key.endsWith(':return'))return 'route';
 return null;
}
