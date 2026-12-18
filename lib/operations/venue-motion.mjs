import {venueFlightPath} from './venue-routing.mjs';

const lerp=(a,b,t)=>t===0?a:t===1?b:a.map((value,i)=>value+(b[i]-value)*t);
const meters=(a,b,scale)=>Math.hypot((b[0]-a[0])*scale,(b[1]-a[1])*scale,b[2]-a[2]);

export function venueEdgePath(model,edge){
 const flight=edge.flight&&model.flights.find(item=>item.id===edge.flight);
 if(flight)return venueFlightPath(model,flight);
 const level=model.floors.find(item=>item.id===edge.floors[0]);
 return edge.points.map(point=>[...point,level?.z??0]);
}

function atProgress(path,progress){
 const position=progress*(path.length-1);
 const index=Math.min(path.length-2,Math.floor(position));
 return lerp(path[index],path[index+1],position-index);
}

export function venueTravelParts(model,edge,from=0,to=1){
 const path=venueEdgePath(model,edge);
 const low=Math.min(from,to),high=Math.max(from,to);
 const breaks=[low,...path.slice(1,-1).map((_,i)=>(i+1)/(path.length-1)).filter(value=>value>low&&value<high),high];
 if(from>to)breaks.reverse();
 return breaks.slice(1).map((end,i)=>({
  a:atProgress(path,breaks[i]),b:atProgress(path,end),
  edgeId:edge.id,kind:edge.kind,from:breaks[i],to:end,floor:edge.floors[0],stairs:!!edge.flight,
 }));
}

function fitMotionPath(path,reading,tolerance,heading){
 let best=null;
 for(const [index,end] of path.slice(1).entries()){
  const begin=path[index],axis=end.map((value,i)=>(value-begin[i])/tolerance[i]);
  const position=reading.map((value,i)=>(value-begin[i])/tolerance[i]);
  const length=axis.reduce((sum,value)=>sum+value*value,0);
  if(!length)continue;
  const t=Math.max(0,Math.min(1,axis.reduce((sum,value,i)=>sum+value*position[i],0)/length));
  const score=position.reduce((sum,value,i)=>sum+(value-axis[i]*t)**2,0);
  if(score>1||best&&score>=best.score)continue;
  const angle=heading*Math.PI/180;
  const dx=end[0]-begin[0],dy=end[1]-begin[1];
  const alignment=(Math.sin(angle)*dx-Math.cos(angle)*dy)/Math.hypot(dx,dy);
  const direction=Number.isFinite(heading)&&Math.abs(alignment)>.7?Math.sign(alignment):0;
  best={score,progress:(index+t)/(path.length-1),direction};
 }
 return best;
}

// Ordinary floor fixes remain separate from tight matches to a modeled stair
// or gate approach. Competing flights or gates require a better fix.
export function matchVenueMotionFix(model,graph,fix,heading){
 if(!fix||![fix.x,fix.y,fix.height,fix.heightError,fix.radius].every(Number.isFinite)||
  fix.heightError<0||fix.heightError>.75||fix.radius<0||fix.radius>10)return null;
 const tolerance=[Math.max(2,fix.radius),Math.max(2,fix.radius),Math.max(.2,fix.heightError)];
 const reading=[fix.x,fix.y,fix.height],matches=new Map();
 for(const edge of graph.links){
  if(!edge.flight&&edge.kind!=='exit'&&edge.kind!=='outdoor')continue;
  const path=venueEdgePath(model,edge);
  if(edge.flight){
   const low=Math.min(path[0][2],path.at(-1)[2]),high=Math.max(path[0][2],path.at(-1)[2]);
   if(fix.height-tolerance[2]<=low+.18||fix.height+tolerance[2]>=high-.18)continue;
  }
  const fit=fitMotionPath(path,reading,tolerance,heading);
  if(!fit||edge.kind==='exit'&&fit.progress<.01)continue;
  const key=edge.flight?edge.id:'gate:'+edge.gate;
  const prior=matches.get(key);
  if(prior&&prior.score<fit.score||prior&&prior.score===fit.score&&prior.kind==='outdoor')continue;
  matches.set(key,{score:fit.score,cursor:{edgeId:edge.id,progress:fit.progress,direction:fit.direction},
   kind:edge.flight?'stairs':edge.kind,floors:edge.floors});
 }
 if(matches.size===0)return null;
 if(matches.size===1)return matches.values().next().value;
 return {cursor:null,floors:[...new Set([...matches.values()].flatMap(match=>match.floors))]};
}

export function venueMotionPosition(model,graph,cursor){
 const edge=graph.byId.get(cursor.edgeId);
 if(!edge||!Number.isFinite(cursor.progress)||cursor.progress<0||cursor.progress>1)return null;
 const at=atProgress(venueEdgePath(model,edge),cursor.progress);
 const [a,b]=edge.floors.map(id=>model.floors.find(level=>level.id===id));
 const floor=Math.abs(at[2]-a.z)<=Math.abs(at[2]-b.z)?a.id:b.id;
 return {edge,at,floor,outside:edge.kind==='outdoor'&&cursor.progress===1};
}

export function advanceVenueMotion(model,parts,seconds){
 let cursor=null,at=null,floor=null,walked=0,left=seconds;
 const trail=[];
 const scale=model.unitMeters??.165;
 for(const part of parts){
  const length=meters(part.a,part.b,scale);
  if(length<1e-8)continue;
  const speed=part.stairs?.67:.88;
  const step=Math.min(left*speed,length),t=step/length;
  if(!trail.length)trail.push(part.a);
  at=lerp(part.a,part.b,t);
  floor=part.floor;
  trail.push(at);
  walked+=step;
  left-=step/speed;
  cursor=part.edgeId?{edgeId:part.edgeId,progress:part.from+(part.to-part.from)*t,
   direction:part.to>=part.from?1:-1}:null;
  if(t<1)return {cursor,at,floor,walked,trail};
 }
 return at?{cursor,at,floor,walked,trail}:null;
}
