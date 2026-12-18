import sheet from '../../public/models/escape/szcec-hall-3.json' with {type:'json'};

export function venuePoint([x,y]){
 const {origin,unitsPerPixel}=sheet.display;
 return [(x-origin[0])*unitsPerPixel,(y-origin[1])*unitsPerPixel,0];
}
export const convention={
 source:sheet.source, author:'Shenzhen Convention & Exhibition Center',
 start:sheet.start.room,startPoint:venuePoint(sheet.start.point),
 rooms:sheet.rooms.map(({polygon,...r})=>({...r,loops:[polygon.map(p=>venuePoint(p).slice(0,2))]})),
 storeys:[sheet.floor],
 doors:sheet.edges.filter(e=>e.kind==='door'), stairs:[], unlinked:[],
 edges:sheet.edges.map(({sourcePoint,line,...e})=>({...e,points:[venuePoint(sourcePoint)],path:line.map(venuePoint)}))
};
export function checkConventionRegistration(){
 const {scale,offset,checkPairs}=sheet.registration;
 return checkPairs.map(([x,y,u,v])=>Math.hypot(x*scale[0]+offset[0]-u,y*scale[1]+offset[1]-v));
}

// A blockage is an operator-supplied exercise perimeter in the plan's pixel
// frame. Touching its boundary counts as an intersection.
function touchesRect(a,b,rect){
 let entry=0,exit=1;
 for(let axis=0;axis<2;axis++){
  const value=a[axis],delta=b[axis]-value,low=rect[axis],high=rect[axis+2];
  if(delta===0){if(value<low||value>high)return false;continue;}
  const first=(low-value)/delta,last=(high-value)/delta;
  entry=Math.max(entry,Math.min(first,last));
  exit=Math.min(exit,Math.max(first,last));
  if(entry>exit)return false;
 }
 return true;
}
export function hazardBlockedEdges(rect){
 if(!rect)return [];
 return sheet.edges.filter(edge=>edge.line.some((p,i)=>i>0&&touchesRect(edge.line[i-1],p,rect))).map(edge=>edge.id);
}
