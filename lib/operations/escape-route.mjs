// The queue ranks routes by traversed connections. No movement distance or
// hazard exposure is inferred from the architectural model.
export function escapeRoute(model,start,blocked=[]){
 const denied=new Set(blocked);
 if(!model.rooms.some(room=>room.id===start))return null;
 const options=new Map();
 for(const edge of model.edges){
  if(denied.has(edge.id))continue;
  edge.rooms.forEach((id,index)=>{
   if(!options.has(id))options.set(id,[]);
   options.get(id).push({to:edge.rooms[1-index],edge});
  });
 }
 const visited=new Set([start]),queue=[{room:start,edges:[],rooms:[start]}];
 for(let i=0;i<queue.length;i++){
  const step=queue[i];
  for(const {to,edge} of options.get(step.room)??[]){
   const edges=[...step.edges,edge];
   if(edge.kind==='exit')return {edges,rooms:step.rooms,exit:edge};
   if(visited.has(to))continue;
   visited.add(to);
   queue.push({room:to,edges,rooms:[...step.rooms,to]});
  }
 }
 return null;
}
export function routePrompts(model,route){
 if(!route)return [];
 const roomById=new Map(model.rooms.map(r=>[r.id,r]));
 const floorById=new Map(model.storeys.map(f=>[f.id,f]));
 return route.edges.map((edge,i)=>{
  if(edge.prompt)return edge.prompt;
  if(edge.kind==='exit')return 'Leave through the '+edge.label+'.';
  const room=roomById.get(route.rooms[i+1]);
  if(edge.kind==='stairs'){
   const next=floorById.get(room.storey);
   const current=floorById.get(roomById.get(route.rooms[i]).storey);
   return 'Take the stairs '+(next.z>current.z?'up':'down')+' to the '+next.label.toLowerCase()+'.';
  }
  const name=room.label.replace(/^\d+ · /,'');
  return (edge.kind==='opening'?'Cross the open passage into ':'Go through the marked door into ')+name+'.';
 });
}
