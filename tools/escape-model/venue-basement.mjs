import {roomPolygon as box} from './venue-upper.mjs';

const source='https://www.szcec.com/thinkitcmsresource/image/20241119/1043460228646961152.jpg';
const plazaSource='https://www.szft.gov.cn/attachment/1/1204/1204517/8673013.pdf#page=2';
// Match the visible hall silhouettes in the 1400 × 982 parking sheet preview.
// These are display controls, not an as-built survey registration.
const map=([x,y])=>[482+(x-172)*3151/1040,901+(y-262)*1583/524].map(Math.round);
const bounds=([x1,y1,x2,y2])=>[...map([x1,y1]),...map([x2,y2])];
const parking=[
 ['a','Parking A',[758,263,938,401],[851,343],[[851,439],[784,439]]],
 ['b','Parking B',[616,402,769,474],[695,440],[[608,439]]],
 ['c','Parking C',[445,263,626,401],[534,343],[[534,439],[608,439]]],
 ['d','Parking D',[445,174,626,236],[534,204],[[534,439],[608,439]]],
 ['e','Parking E',[758,174,938,236],[851,204],[[851,439],[784,439]]],
];
const B1='B1',B2='B2',ground='1F';
const shape=[438,164,948,506], plaza=[626,168,758,399];
const plazaRooms=[
 ['plaza','Municipal plaza',[645,190,738,326],[691,267],[[691,352]]],
 ['west','West passage',[602,330,678,389],[638,352],[[691,352]]],
 ['east','East passage',[709,330,786,389],[749,352],[[691,352]]],
 ['south','South passage',[656,395,726,454],[691,421],[[691,352]]],
];

export function basementLayout(gates) {
 const floors=[
  {id:B2,label:'Municipal plaza & metro passage',z:-7.5,band:[-8.35,-6.8],exercise:true,footprint:bounds([595,167,791,454]),
   note:'Futian records identify this use. The adjacent parking drawing labels the plaza at −7.5 m. Passage shapes, stairs and exits are exercise geometry.'},
  {id:B1,label:'Underground parking',z:-5.2,band:[-6.1,-4.3],exercise:true,footprint:bounds(shape),
   image:'/models/escape/whole/parking.webp',imageBounds:bounds([0,0,1400,982]),
   note:'Zones A–E and stair symbols are registered to the venue parking sheet. Pedestrian lines and landing continuity are modeled for this exercise.'},
 ];
 const zones=[],surfaces=[],reviewLinks=[],stairs=[],flights=[];
 function zone(floor,id,label,area,center,kind){
  const out={id,label,floor,polygon:box(bounds(area)),center:map(center),kind};
  zones.push(out);
  return out;
 }
 const evidence=floor=>({source:floor===B2?plazaSource:source,
  document:floor===B2?'Futian venue description · B2':'Venue underground parking plan · −5.2 m',
  revision:'Public reference · drawing edition unmarked',confidence:'exercise'});
 function walk(id,floor,points,from,to,both=true){
  reviewLinks.push({id,kind:'corridor',label:to,floors:[floor,floor],points,from,to,both,...evidence(floor),
   basis:floor===B2?'Illustrative indoor passage. A connected B2 egress drawing was unavailable.':
    'An exercise pedestrian connection. Parking circulation arrows represent vehicles.'});
 }
 function stair(id,label,mark,from,to){
  const anchor=map(mark);
  stairs.push({id,label,landings:{[from]:anchor,[to]:anchor}});
  flights.push({id,stair:id,from,to,mode:'stairs'});
  reviewLinks.push({id,kind:'stairs',label,floors:[from,to],points:[anchor,anchor],flight:id,
   from:from+' landing',to:to+' landing',...evidence(from),
   basis:'Parking sheet stair symbol near this position. The joining floor and usable continuity are modeled.'});
  return anchor;
 }
 const westDown=stair('park-west-plaza','West plaza stair',[619,359],B2,B1);
 const eastDown=stair('park-east-plaza','East plaza stair',[766,359],B2,B1);
 const westGround=stair('park-west-street','West parking stair',[606,487],B1,ground);
 const eastGround=stair('park-east-street','East parking stair',[778,487],B1,ground);
 const west=map([608,439]),middle=map([695,440]),east=map([784,439]);
 for(const [id,label,area,center,steps] of parking){
  const z=zone(B1,'b1-'+id,label,area,center,'parking');
  walk('b1-aisle-'+id,B1,[z.center,...steps.map(map)],label,'Main parking aisle');
 }
 zone(B1,'b1-west-aisle','West aisle',[452,402,615,475],[608,439],'corridor');
 zone(B1,'b1-east-aisle','East aisle',[770,402,930,475],[784,439],'corridor');
 walk('b1-aisle-east',B1,[middle,east],'Central parking aisle','East parking aisle');
 walk('b1-west-ground-approach',B1,[west,westGround],'West parking aisle','West parking stair');
 walk('b1-east-ground-approach',B1,[east,eastGround],'East parking aisle','East parking stair');
 walk('b1-plaza-west-approach',B1,[westDown,map([608,407]),west],'West plaza stair','West parking aisle');
 walk('b1-plaza-east-approach',B1,[eastDown,map([784,407]),east],'East plaza stair','East parking aisle');
 walk('b1-west-discharge',ground,[westGround,[westGround[0],1686.5],[704,1686.5]],'West parking stair','West ground discharge',false);
 walk('b1-east-discharge',ground,[eastGround,[eastGround[0],1686.5],[3430,1686.5]],'East parking stair','East ground discharge',false);
 for(const [id,label,area,center,steps] of plazaRooms){
  const z=zone(B2,'b2-'+id,label,area,center,'passage');
  walk('b2-'+id+'-approach',B2,[z.center,...steps.map(map)],label,id==='plaza'?'Shared B2 passage':'Plaza junction');
 }
 zone(B2,'b2-junction','Transfer junction',[679,328,708,394],[691,352],'corridor');
 walk('b2-west-passage',B2,[map([638,352]),westDown],'West passage','West plaza stair');
 walk('b2-east-passage',B2,[map([749,352]),eastDown],'East passage','East plaza stair');
 surfaces.push({floor:B1,kind:'corridor',polygon:box(bounds([452,402,930,475]))});
 surfaces.push({floor:B2,kind:'corridor',polygon:box(bounds([605,326,783,394]))});
 surfaces.push({floor:B2,kind:'plaza',polygon:box(bounds(plaza))});

 const outside=gates.filter(g=>g.routeEvidence).map(g=>{
  const [x,y]=g.point;
  const direction=g.label.split(' ')[0];
  const point=direction==='North'?[x,y-168]:direction==='South'?[x,y+135]:
   direction==='West'?[x-170,y]:[x+170,y];
  return {gate:g.id,point:point.map(value=>Math.round(value*10)/10),name:direction+' exterior marker'};
 });
 for(const [id,label,key,area] of [
  ['north','North exterior',[2170,310],[-270,175,4430,465]],
  ['south','South exterior',[2170,3027],[-270,2870,4430,3175]],
  ['west','West exterior',[-36,1680],[-270,466,137,2869]],
  ['east','East exterior',[4240,1680],[4008,466,4430,2869]],
 ])zones.push({id:'outside-'+id,label,floor:ground,center:key,polygon:box(area),kind:'outside'});
 return {floors,zones,surfaces,reviewLinks,stairs,flights,outside};
}
