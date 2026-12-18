import {publicAsset} from './public-asset.mjs';
import {planContainment} from './plan-containment.mjs';
export const venueId='osm-146862823';
export const sheet={
 id:'szcec-published-1f',floor:'1F',width:4516,height:3195,
 image:publicAsset('/models/szcec-1f/plan.webp'),
 source:'https://www.szcec.com/thinkitcmsresource/image/20241119/1043460802889121792.jpg',
 index:'https://www.szcec.com/szcec/cn-download/download/index.html',
 directory:'https://www.szcec.com/szcec/cn-brief/meeting/index.html',
 sha256:'ac474edd8f1ab19545731c39cfaf21442d75c735fd0bf25a29f81a691d62a2ca'
};
// Conservative rectangles inside the named public exhibition areas on the original sheet.
// Doorways, support rooms, circulation and the untraced edges are outside this exercise.
function area(id,label,left,top,right,bottom){
 return {id,label,loop:[[left,top],[right,top],[right,bottom],[left,bottom]]};
}
export const halls=[
 area(3,'Hall 3',496,933,839,1533),
 area(4,'Hall 4',846,933,1177,1533),
 area(5,'Hall 5 · Multifunction Hall',1409,1000,1664,1336)
];
export const hallName=id=>halls.find(h=>h.id===id)?.label;
export function planReading(x,y,radius=24){return {venue:venueId,sheet:sheet.id,floor:sheet.floor,x,y,radius};}
export const scenarios=[
 {id:'five',label:'Inside Hall 5',fix:planReading(1519,1142)},
 {id:'three',label:'Inside Hall 3',fix:planReading(616,1164)},
 {id:'four',label:'Inside Hall 4',fix:planReading(1021,1150)},
 {id:'boundary',label:'Hall 3 / 4 boundary',fix:planReading(844,1163,40)},
 {id:'unmapped',label:'Outside traced halls',fix:planReading(2041,1187)},
 {id:'no-floor',label:'Floor unknown',fix:{...planReading(1519,1142),floor:null}},
 {id:'no-fix',label:'Signal lost',fix:{...planReading(null,null),floor:null}}
];
/** @returns {{state: "unknown" | "identified" | "possible", ids: number[], reason: string}} */
export function matchVenueRoom(fix){
 const unknown=reason=>({state:'unknown',ids:[],reason});
 if(!fix||![fix.x,fix.y,fix.radius].every(Number.isFinite)||fix.radius<0)return unknown('No valid indoor position.');
 if(fix.venue!==venueId||fix.sheet!==sheet.id||fix.floor!==sheet.floor)return unknown('The reading needs an independent 1F assignment on this venue sheet.');
 if(fix.x<0||fix.x>sheet.width||fix.y<0||fix.y>sheet.height)return unknown('Position falls outside the published sheet.');
 const hits=[];
 for(const hall of halls){
  const {inside,distance}=planContainment([hall.loop],fix.x,fix.y);
  if(inside||distance<=fix.radius)hits.push({id:hall.id,contained:inside&&distance>fix.radius});
 }
 if(hits.length===1&&hits[0].contained)return {state:'identified',ids:[hits[0].id],reason:'The full uncertainty circle fits inside the traced hall interior.'};
 if(hits.length)return {state:'possible',ids:hits.map(h=>h.id),reason:'The circle reaches a boundary. Other, untraced space is possible.'};
 return unknown('The circle misses all three traced public halls.');
}
