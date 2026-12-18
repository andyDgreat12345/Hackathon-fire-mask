import context from './data/szcec-plan-context.json' with {type:'json'};
import {matchVenueRoom,sheet,venueId} from './venue-plan.mjs';

// Demo thresholds, in source-image pixels and simulated event time.
export const hallLimits={alignmentPx:8,maxAgeMs:5000,maxSkewMs:2000};
export const demoMask='SIM-HALL-01';

export function checkPlanAlignment(offset=[0,0]){
 const {projectedPx,referencePx}=context.registration;
 const error=Math.hypot(projectedPx[0]+offset[0]-referencePx[0],projectedPx[1]+offset[1]-referencePx[1]);
 return {ok:context.id===venueId&&context.sourceSha256===sheet.sha256&&Number.isFinite(error)&&error<=hallLimits.alignmentPx,error};
}
export function onHallSheet(fix){
 return !!fix&&fix.venue===venueId&&fix.sheet===sheet.id&&fix.floor===sheet.floor&&
  Number.isFinite(fix.x)&&Number.isFinite(fix.y)&&Number.isFinite(fix.radius)&&fix.radius>=0&&
  fix.x>=0&&fix.y>=0&&fix.x<=sheet.width&&fix.y<=sheet.height;
}
function problem(fix,channel,mask){
 const label=channel==='mask'?'Mask':'Independent';
 if(!fix||fix.x==null||fix.y==null)return label+' position is missing.';
 if(fix.mask!==mask||!mask)return label+' reading belongs to a different mask.';
 if(fix.channel!==channel||typeof fix.origin!=='string'||!fix.origin.trim())return label+' source is unverified.';
 if(!Number.isFinite(fix.ageMs)||fix.ageMs<0||fix.ageMs>hallLimits.maxAgeMs)return label+' reading is stale or its timing is invalid.';
 if(fix.floor!==sheet.floor)return label+' reading has no matching 1F assignment.';
 if(!onHallSheet(fix))return label+' reading does not match this plan or has invalid coordinates.';
 return '';
}
/** @returns {{state:"unknown"|"possible"|"identified",ids:number[],reason:string,code:string}} */
export function checkHall(primary,witness,alignment,mask){
 const unknown=(reason,code)=>({state:'unknown',ids:[],reason,code});
 if(!alignment?.ok)return unknown('The unused exterior landmark failed the plan alignment check.','registration');
 const issue=problem(primary,'mask',mask)||problem(witness,'witness',mask);
 if(issue)return unknown(issue,'unavailable');
 if(primary.origin===witness.origin)return unknown('Both positions came from the same source.','duplicate');
 if(Math.abs(primary.ageMs-witness.ageMs)>hallLimits.maxSkewMs)return unknown('The readings were taken too far apart in simulated time.','timing');
 const distance=Math.hypot(primary.x-witness.x,primary.y-witness.y);
 if(distance>primary.radius+witness.radius)return unknown('The two uncertainty circles do not overlap.','conflict');
 const a=matchVenueRoom(primary),b=matchVenueRoom(witness);
 const ids=a.ids.filter(id=>b.ids.includes(id));
 if(!ids.length)return unknown('The readings share no traced hall on this drawing.','untraced');
 if(a.state==='identified'&&b.state==='identified')return {state:'identified',ids,reason:'Both circles fit inside the same traced hall and overlap.',code:'agree'};
 return {state:'possible',ids,reason:'The readings overlap near a boundary. Untraced space remains possible.',code:'boundary'};
}
