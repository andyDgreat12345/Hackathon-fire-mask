import {calculateVenueGuidance} from './venue-guidance.mjs';
import {matchVenueMotionFix} from './venue-motion.mjs';
import {buildVenueReview} from './venue-review.mjs';
import {planBearing} from './venue-voice.mjs';

export const walkthroughAlarmRoom='6F-tulip';

function atPoint(row,part,t){
 const [x,y,height]=part.a.map((value,index)=>value+(part.b[index]-value)*t);
 return {...row,x,y,height,heading:planBearing(part.a,part.b)};
}
const fixFor=row=>({x:row.x,y:row.y,height:row.height,heightError:.35,radius:5});

// The replay emits only sensor positions. Each pass through the live feed
// recomputes the wearer location, alerts, and guidance from those readings.
export function buildVenueWalkthrough(model,initialRows){
 const graph=buildVenueReview(model);
 const journey=initialRows.map(row=>{
  const {evaluation}=calculateVenueGuidance(model,graph,fixFor(row),null,{planRoomRoute:true});
  const route=evaluation.selected??evaluation.guidance?.planned;
  if(!route)throw Error('No starting route for '+row.id);
  const travel=route.travel;
  const firstStair=travel.findIndex(part=>part.stairs);
  const firstExit=travel.findIndex(part=>part.kind==='exit');
  const outside=travel.find(part=>part.kind==='outdoor');
  const corridor=parts=>parts.filter(part=>part.kind==='corridor').map(part=>atPoint(row,part,.5))
   .find(point=>calculateVenueGuidance(model,graph,fixFor(point),null).evaluation.selected);
  const initialHall=corridor(travel.slice(0,firstStair<0?firstExit:firstStair))??
   (evaluation.selected?row:null);
  if(!initialHall||firstExit<0||!outside)throw Error('Incomplete walkway for '+row.id);
  let onStair=initialHall,landing=initialHall;
  if(firstStair>=0){
   const flight=travel[firstStair].edgeId;
   const afterFlight=travel.findIndex((part,index)=>index>firstStair&&part.edgeId!==flight);
   const nextStair=travel.findIndex((part,index)=>index>=afterFlight&&part.stairs);
   const stairSamples=travel.slice(firstStair,afterFlight).map(part=>atPoint(row,part,.5));
   onStair=stairSamples.find(point=>matchVenueMotionFix(model,graph,fixFor(point),point.heading)?.kind==='stairs');
   landing=corridor(travel.slice(afterFlight,nextStair<0?firstExit:nextStair))??
    atPoint(row,travel[afterFlight-1],.875);
   if(!onStair||!landing)throw Error('Incomplete stair walkthrough for '+row.id);
  }
  return [row,initialHall,onStair,landing,atPoint(row,travel[firstExit],.5),atPoint(row,outside,.55),atPoint(row,outside,1)];
 });
 return ['Starting positions','Hallway guidance','Stair guidance','Landing reached','Exit approach','Outdoor approach','Outside checkpoint']
  .map((label,index)=>({label,rows:journey.map(checkpoints=>checkpoints[index])}));
}
