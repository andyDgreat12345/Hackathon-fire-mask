import * as THREE from 'three';
const world=([x,y,z])=>new THREE.Vector3(x,z+.04,-y);

export function escapeOverlay(model,floor,route,blocked,start,volume){
 const props=new THREE.Group();
 if(model.startPoint){
  props.userData.labels=[
   {text:'Hall 3',point:world([model.startPoint[0]+3,model.startPoint[1]-14,0]),kind:'room'},
   ...model.edges.filter(edge=>edge.kind==='exit').map(edge=>({
    text:edge.label,point:world(edge.points[0]),
    kind:blocked.includes(edge.id)?'blocked':edge.id===route?.exit.id?'selected':'gate'
   }))
  ];
 }
 if(volume){
  const a=world(volume[0]),b=world(volume[1]);
  const box=new THREE.Mesh(new THREE.BoxGeometry(Math.abs(a.x-b.x),3.8,Math.abs(a.z-b.z)),
   new THREE.MeshBasicMaterial({color:'#ff6b43',transparent:true,opacity:.37,depthWrite:false}));
  box.position.copy(a.clone().add(b).multiplyScalar(.5));box.position.y=1.9;box.renderOrder=2;props.add(box);
  props.userData.labels.push({text:'Fire danger area',point:box.position.clone().setY(4),kind:'blocked'});
 }
 const visited=new Set(route?.rooms??[]);
 const intersected=model.rooms.filter(r=>r.storey===floor.id);
 for(const room of intersected){
  if(!visited.has(room.id)&&room.id!==start)continue;
  const loops=room.loops.map(loop=>loop.slice(0,-1).map(([x,y])=>new THREE.Vector2(x,y)));
  const points=loops.flat(),coordinates=[];
  for(const triangle of THREE.ShapeUtils.triangulateShape(loops[0],loops.slice(1))){
   for(const i of triangle)coordinates.push(points[i].x,floor.z+.04,-points[i].y);
  }
  const buffer=new THREE.BufferGeometry();
  buffer.setAttribute('position',new THREE.Float32BufferAttribute(coordinates,3));
  props.add(new THREE.Mesh(buffer,new THREE.MeshBasicMaterial({color:room.id===start?'#66aaff':'#55e8bf',
   side:THREE.DoubleSide,transparent:true,opacity:.43,depthWrite:false})));
 }
 if(model.startPoint&&start!==null){
  const pin=new THREE.Mesh(new THREE.SphereGeometry(.72,18,12),new THREE.MeshBasicMaterial({color:'#58a6ff',depthTest:false}));
  pin.position.copy(world(model.startPoint));pin.position.y+=.48;pin.renderOrder=4;props.add(pin);
 }
 if(model.startPoint&&route){
  const material=new THREE.MeshBasicMaterial({color:'#12f7b9',depthTest:false});
  for(const edge of route.edges){
   for(let i=1;i<(edge.path?.length??0);i++){
    const a=world(edge.path[i-1]),b=world(edge.path[i]);
    a.y+=.19;b.y+=.19;
    const direction=b.clone().sub(a);
    const leg=new THREE.Mesh(new THREE.CylinderGeometry(.28,.28,direction.length(),9),material);
    leg.position.copy(a.clone().add(b).multiplyScalar(.5));
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),direction.normalize());
    leg.renderOrder=3;props.add(leg);
   }
  }
 }
 const routeIds=new Set(route?.edges.map(edge=>edge.id)??[]);
 for(const edge of model.edges){
  if(edge.kind==='opening'&&!routeIds.has(edge.id)&&!blocked.includes(edge.id))continue;
  for(const p of edge.points){
   if(Math.abs(p[2]-floor.z)>.05)continue;
   const color=blocked.includes(edge.id)?'#ff7759':routeIds.has(edge.id)?'#63f8cd':edge.kind==='exit'?'#ffe094':edge.kind==='stairs'?'#e3a6fa':'#9bb3d2';
   const showing=routeIds.has(edge.id)||edge.kind==='exit'||blocked.includes(edge.id);
   const pos=world(p);pos.y+=.30;
   const marker=new THREE.Mesh(new THREE.SphereGeometry(model.startPoint?(showing ? .78 : .5):(showing ? .23 : .13),14,10),new THREE.MeshBasicMaterial({color,depthTest:false}));
   marker.position.copy(pos);marker.renderOrder=3;props.add(marker);
  }
 }
 return props;
}
