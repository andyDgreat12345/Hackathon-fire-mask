// Room envelopes use pixels on the published meeting drawing. Upper stair joins,
// door approaches, and the two floors with missing plans are exercise geometry.
export const meetingRooms={
 '5F':[
  ['Plum Blossom',[135,331,249,502]],['Chrysanthemum',[257,397,342,438]],['Camellia',[350,331,431,502]],
  ['Peony',[476,397,561,437]],['Central Hall',[567,331,827,433],'5F-central',[[695,434],[695,437]]],
  ['Sunflower West',[575,442,692,502],'5F-sunflower-west',[[633,441],[633,437]]],
  ['Sunflower East',[700,442,818,502],'5F-sunflower-east',[[758,441],[758,437]]],
  ['Rose 3',[837,398,881,447]],['Rose 2',[886,398,923,447]],['Rose 1',[929,398,958,447]],
  ['Orchid',[965,332,1044,501]],['Bougainvillea',[1142,330,1262,503]]
 ],
 '6F':[
  ['Tulip',[456,179,525,215]],['Narcissus',[856,180,966,213]],
  ['Jasmine',[584,219,692,277],'6F-jasmine',[[638,216],[638,211]]],
  ['Sweet Osmanthus',[699,219,820,277],'6F-osmanthus',[[760,216],[760,211]]],
 ]
};
// Authored doorways join an exercise corridor. They carry no door or stair
// evidence from the published plan. Coordinates use the same plan registration.
const exerciseRooms={
 '5F':[
  [0,'plum-blossom'],[1,'chrysanthemum'],[2,'camellia'],[3,'peony'],
  [7,'rose-3'],[8,'rose-2'],[9,'rose-1'],[10,'orchid'],[11,'bougainvillea'],
 ],
 '6F':[[0,'tulip'],[1,'narcissus']],
};
const meetingMid=([l,,r])=>Math.round((l+r)/2);
const southY=513;
const southJunctions=[566,831,...exerciseRooms['5F'].map(([i])=>meetingMid(meetingRooms['5F'][i][1]))].sort((a,b)=>a-b);
const corridor6=[550,568,824,841];

function junctions(values,from,to){
 const lo=values.indexOf(from),hi=values.indexOf(to);
 return lo<=hi?values.slice(lo+1,hi+1):values.slice(hi,lo).reverse();
}
const sheetBounds={'5F':[48,314,1348,522],'6F':[427,129,977,289]};
export function registerMeeting(floor,[x,y]){
 const s=sheetBounds[floor.id],d=floor.imageBounds;
 const point=([a,b])=>[d[0]+(a-s[0])*(d[2]-d[0])/(s[2]-s[0]),d[1]+(b-s[1])*(d[3]-d[1])/(s[3]-s[1])].map(Math.round);
 return point([x,y]);
}

export function roomPolygon([l,t,r,b]){return [[l,t],[r,t],[r,b],[l,b]];}
export function buildUpperFloors(floors) {
 const zones=[],surfaces=[],floorById=new Map(floors.map(f=>[f.id,f]));
 const mapped=(id,point)=>registerMeeting(floorById.get(id),point);
 for(const [id,rooms] of Object.entries(meetingRooms)){
  for(const [i,[label,bounds,key,approach]] of rooms.entries()){
   const [l,t,r,b]=bounds,polygon=roomPolygon(bounds).map(point=>mapped(id,point));
   const added=exerciseRooms[id].find(([index])=>index===i)?.[1];
   const doorway=added&&[meetingMid(bounds),b];
   zones.push({id:key??id+'-'+added,label,floor:id,polygon,center:mapped(id,[(l+r)/2,(t+b)/2]),
    ...(added?{simulatedDoor:true,approach:[mapped(id,doorway)]}:{approach:approach.map(point=>mapped(id,point))})});
  }
 }
 for(const [floor,main] of [['3F','Meeting room'],['4F','Observation gallery']]){
  const room=(key,label,bounds)=>{
   const [l,t,r,b]=bounds,center=[(l+r)/2,(t+b)/2];
   const near=center[1]<1630?b:t;
   zones.push({id:floor+'-'+key,label,floor,center,polygon:roomPolygon(bounds),approach:[[center[0],near],[center[0],1630]]});
  };
  room('west','West room',[1020,1427,1500,1586]);
  room('central',main,[1760,1427,2358,1586]);
  room('east','East room',[2610,1427,3080,1586]);
  room('south-west','West support',[1080,1680,1540,1808]);
  room('south-central','South room',[1750,1680,2358,1808]);
  room('south-east','East support',[2610,1680,3038,1808]);
  surfaces.push({floor,polygon:roomPolygon([965,1586,3130,1680]),kind:'corridor'});
 }
 const sides=[
  {id:'central-west',label:'West upper stairs',exit:'west-core',floor2:[1680,1645],floor34:[1680,1540],
   points:{'5F':[515.3,374.6],'6F':[516.5,147.9]},approaches:{'5F':[[566,373],[566,437]],'6F':[[568,148],[568,211]]}},
  {id:'central-east',label:'East upper stairs',exit:'east-core',floor2:[2465,1645],floor34:[2465,1540],
   points:{'5F':[883.2,375.2],'6F':[885,147.9]},approaches:{'5F':[[831,374],[831,437]],'6F':[[824,148],[824,211]]}},
 ];
 const stairs=sides.map(side=>{
  const landings={'2F':side.floor2,'3F':side.floor34,'4F':side.floor34};
  for(const [id,point] of Object.entries(side.points))landings[id]=mapped(id,point);
  return {id:side.id,label:side.label,exit:side.exit,landings};
 });
 stairs.push(
  {id:'reference-sw',label:'Southwest stair symbol',referenceOnly:true,landings:{'5F':mapped('5F',[508,460]),'6F':mapped('6F',[514,240])}},
  {id:'reference-se',label:'Southeast stair symbol',referenceOnly:true,landings:{'5F':mapped('5F',[916,463]),'6F':mapped('6F',[918,240])}},
 );
 const corridor=(floor,bounds)=>surfaces.push({floor,polygon:roomPolygon(bounds).map(point=>mapped(floor,point)),kind:'corridor'});
 corridor('5F',[187,507,1208,519]);
 for(const x of southJunctions.filter(x=>x!==566&&x!==831)){
  const [,bounds]=meetingRooms['5F'].find(([,rect],i)=>exerciseRooms['5F'].some(([index])=>index===i)&&meetingMid(rect)===x);
  corridor('5F',[x-4,bounds[3],x+4,southY]);
 }
 for(const x of [566,831])corridor('5F',[x-3,437,x+3,southY]);
 corridor('6F',[550,207,841,215]);
 corridor('6F',[490,215,550,221]);
 corridor('6F',[841,213,911,220]);
 const roomWalk=(zone,side)=>{
  if(!zone.simulatedDoor)return zone.approach;
  const room=meetingRooms[zone.floor].find(([label])=>label===zone.label);
  const x=meetingMid(room[1]),west=side==='central-west';
  const points=zone.floor==='5F'
   ?[[x,southY],...junctions(southJunctions,x,west?566:831).map(col=>[col,southY])]
   :[[x,217],[zone.id==='6F-tulip'?550:841,217],[zone.id==='6F-tulip'?550:841,211],
    ...junctions(corridor6,zone.id==='6F-tulip'?550:841,west?568:824).map(col=>[col,211])];
  return [...zone.approach,...points.map(point=>mapped(zone.floor,point))];
 };
 const walkApproach=(floor,side)=>{
  const stair=stairs.find(s=>s.id===side);
  const landing=stair.landings[floor];
  const approach=sides.find(s=>s.id===side).approaches[floor];
  if(approach)return [...approach].reverse().map(point=>mapped(floor,point)).concat([landing]);
  return [[landing[0],1630],landing];
 };
 return {zones,surfaces,stairs,walkApproach,roomWalk};
}
