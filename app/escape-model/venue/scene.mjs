import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {venueFlightPath,venueRouteTrace,visibleVenueFloors} from '../../../lib/operations/venue-routing.mjs';
import {reviewMarker} from '../../../lib/operations/venue-review.mjs';
import {createSmokeVolume,hallwaySmokePuffs,roomSmokePuffs,stairSmokePuffs} from './smoke-volume.mjs';

const scale=.05;
export const heightScale=2.2;
export const v=([x,y],z=0)=>new THREE.Vector3((x-2050)*scale,z,(y-1550)*scale);
const elevation=floor=>floor.z*heightScale;
const rect=([a,b,c,d])=>[[a,b],[c,b],[c,d],[a,d]];
const ring=points=>[...points,points[0]];
const footprint1=[482,846,3633,2536];
const exterior=[310,735,3790,2690];
const centerSpine=[485,1588,3630,1786];

function plate(polygon,z,color,opacity=1){
 const shape=new THREE.Shape();
 polygon.forEach((p,i)=>{const a=v(p);if(i)shape.lineTo(a.x,-a.z);else shape.moveTo(a.x,-a.z);});
 const geometry=new THREE.ShapeGeometry(shape).rotateX(-Math.PI/2);
 const material=new THREE.MeshStandardMaterial({color,side:THREE.DoubleSide,transparent:opacity<1,opacity,depthWrite:opacity===1});
 const mesh=new THREE.Mesh(geometry,material);
 mesh.position.y=z;
 return mesh;
}

export function tube(points,color,radius,overlaid=false){
 const root=new THREE.Group();
 const material=new THREE.MeshBasicMaterial({color,transparent:overlaid,depthTest:!overlaid,depthWrite:!overlaid});
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],direction=b.clone().sub(a);
  if(!direction.lengthSq())continue;
  const mesh=new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,direction.length(),8),material);
  mesh.position.copy(a).lerp(b,.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),direction.normalize());
  mesh.renderOrder=overlaid?8:0;
  root.add(mesh);
 }
 if(!root.children.length)material.dispose();
 return root;
}

export function caption(text,width,color='#dcf5ec'){
 const canvas=document.createElement('canvas');
 const ctx=canvas.getContext('2d');
 ctx.font='700 44px system-ui';
 const natural=Math.ceil(ctx.measureText(text).width)+44;
 canvas.width=Math.min(520,natural);
 canvas.height=72;
 ctx.fillStyle='#12272f';
 ctx.beginPath();ctx.roundRect(1,1,canvas.width-2,70,14);ctx.fill();
 ctx.fillStyle=color;ctx.font='700 44px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
 ctx.fillText(text,canvas.width/2,37,canvas.width-24);
 const texture=new THREE.CanvasTexture(canvas);
 texture.colorSpace=THREE.SRGBColorSpace;
 const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,depthTest:false,depthWrite:false,transparent:true}));
 sprite.scale.set(width,Math.min(5.8,width*72/canvas.width),1);
 sprite.renderOrder=10;
 return sprite;
}

export function release(root){
 const geometries=new Set(),materials=new Set(),textures=new Set();
 root.traverse(item=>{
  if(item.isInstancedMesh)item.dispose();
  if(item.geometry)geometries.add(item.geometry);
  if(item.material)materials.add(item.material);
  if(item.material?.map)textures.add(item.material.map);
 });
 for(const geometry of geometries)geometry.dispose();
 for(const material of materials)material.dispose();
 for(const texture of textures)texture.dispose();
 root.clear();
}

function roomWalls(zone,z,height,material,holes){
 const root=new THREE.Group();
 const corners=ring(zone.polygon);
 for(let i=1;i<corners.length;i++){
  const a=v(corners[i-1]),b=v(corners[i]),wall=b.clone().sub(a);
  const length=wall.length();
  if(length<.02)continue;
  const door=holes.map(point=>v(point)).find(point=>{
   const t=point.clone().sub(a).dot(wall)/wall.lengthSq();
   return t>.06&&t<.94&&a.clone().addScaledVector(wall,t).distanceTo(point)<.35;
  });
  const segments=door?(()=>{
   const t=door.clone().sub(a).dot(wall)/wall.lengthSq();
   const half=Math.min(1.1/length,t,1-t);
   return [[0,t-half],[t+half,1]];
  })():[[0,1]];
  for(const [from,to] of segments){
   if(to-from<.01)continue;
   const mesh=new THREE.Mesh(new THREE.BoxGeometry(length*(to-from),height,.26),material);
   mesh.position.copy(a).addScaledVector(wall,(to+from)/2);
   mesh.position.y=z+height/2;
   mesh.rotation.y=-Math.atan2(wall.z,wall.x);
   root.add(mesh);
  }
 }
 return root;
}

export function prepareFloor(model,floor,assets){
 const group=new THREE.Group(), labels=new THREE.Group();
 const z=elevation(floor);
 let underlay,slab;
 const isGround=floor.id==='1F';
 const isBasement=floor.id==='B1'||floor.id==='B2';
 const wall=new THREE.MeshStandardMaterial({color:floor.exercise?'#a4b8cf':'#b7dace',transparent:true,opacity:.33,depthWrite:false});
 const shape=floor.footprint??(isGround||isBasement?footprint1:null);
 if(shape){
  slab=plate(rect(shape),z-.12,floor.exercise?'#2a4756':'#2b5556',isGround?.83:isBasement?.68:.40);
  group.add(slab);
  group.add(tube(ring(rect(shape)).map(p=>v(p,z)),floor.exercise?'#638fa1':'#53848a',.19));
 }
 if(isGround&&!model.id)group.add(plate(rect(centerSpine),z+.03,'#2e595b',.34));
 for(const surface of model.surfaces.filter(s=>s.floor===floor.id)){
  group.add(plate(surface.polygon,z+.025,'#4c7880',.56));
 }
 if(floor.image){
  const [l,t,r,b]=floor.imageBounds;
  const a=v([l,t]),d=v([r,b]);
  const texture=new THREE.TextureLoader().load(assets?.[floor.image]??floor.image);
  texture.colorSpace=THREE.SRGBColorSpace;
  const image=new THREE.Mesh(new THREE.PlaneGeometry(d.x-a.x,d.z-a.z),
   new THREE.MeshBasicMaterial({map:texture,transparent:true,opacity:isGround?.15:.19,depthWrite:false}));
  image.rotation.x=-Math.PI/2;
  image.position.set((a.x+d.x)/2,z-.04,(a.z+d.z)/2);
  group.add(image);
  underlay=image;
 }
 for(const zone of model.zones.filter(room=>room.floor===floor.id&&room.kind!=='corridor')){
  if(zone.kind==='outside')continue;
  const height=isGround?5.8:zone.kind==='parking'?.7:3.8;
  group.add(plate(zone.polygon,z+.08,zone.displayOnly?'#617181':floor.exercise?'#466d83':'#467d71',zone.displayOnly?.30:.69));
  const doorCandidates=zone.approach??model.routes.filter(route=>route.zone===zone.id).flatMap(route=>route.legs[0].points);
  group.add(roomWalls(zone,z,height,wall,doorCandidates));
  if(zone.kind==='parking'){
   const [a,,b]=zone.polygon,paint=[];
   for(let y=a[1]+29;y<b[1]-19;y+=57)for(let x=a[0]+23;x<b[0]-40;x+=40){
    paint.push(v([x,y],z+.19),v([x,y+19],z+.19),v([x,y],z+.19),v([x+27,y],z+.19));
   }
   const geometry=new THREE.BufferGeometry().setFromPoints(paint);
   group.add(new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:'#8eacac',transparent:true,opacity:.66})));
  }
  const label=caption(zone.label,zone.label.length>15?18:zone.label.length>9?14:10);
  label.position.copy(v(zone.center,z+height*.72));
  labels.add(label);
 }
 if(!group.children.some(child=>child.children.some(item=>item.material===wall)))wall.dispose();
 group.add(labels);
 return {group,labels,wall,underlay,slab};
}

export function makeFlight(model,flight){
 const points=venueFlightPath(model,flight).map(([x,y,z])=>v([x,y],z*heightScale));
 const group=new THREE.Group();
 const treadMaterial=new THREE.MeshStandardMaterial({color:'#bd9d57',transparent:true,opacity:.63,depthWrite:false});
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],delta=b.clone().sub(a);
  const run=Math.hypot(delta.x,delta.z);
  const steps=Math.max(1,Math.ceil(Math.abs(delta.y)/.6));
  const geometry=new THREE.BoxGeometry(run/steps+.23,.25,1.85);
  const rotation=-Math.atan2(delta.z,delta.x);
  for(let step=0;step<steps;step++){
   const tread=new THREE.Mesh(geometry,treadMaterial);
   tread.position.copy(a).lerp(b,(step+.5)/steps);
   tread.rotation.y=rotation;
   group.add(tread);
  }
 }
 const rails=tube(points,'#a7894f',.10);
 group.add(rails);
 return {group,treadMaterial};
}

function makeWalker(){
 const model=new THREE.Group();
 const material=new THREE.MeshBasicMaterial({color:'#b9e6ff',transparent:true,depthWrite:false,depthTest:false});
 const coat=new THREE.MeshBasicMaterial({color:'#6dbfff',transparent:true,depthWrite:false,depthTest:false});
 const part=(shape,mat,x,y,z=0)=>{
  const mesh=new THREE.Mesh(shape,mat);
  mesh.position.set(x,y,z);
  mesh.renderOrder=9;
  model.add(mesh);
  return mesh;
 };
 part(new THREE.SphereGeometry(.38,12,10),material,0,2.32);
 part(new THREE.CapsuleGeometry(.42,.64,6,12),coat,0,1.47);
 const legs=[-.24,.24].map(x=>part(new THREE.CapsuleGeometry(.15,.76,5,10),material,x,.55));
 const halo=part(new THREE.RingGeometry(.65,.77,24),material,0,.02);
 halo.rotation.x=-Math.PI/2;
 const label=caption('Wearer',9,'#b9e6ff');
 label.position.y=4.3;
 const sos=caption('SOS',9,'#ffb89c');
 sos.position.copy(label.position);
 sos.visible=false;
 model.add(label,sos);
 model.scale.setScalar(1.32);
 model.visible=false;
 return {model,legs,label,sos};
}

export function mountVenueScene(host,model,assets,pick){
 const renderer=new THREE.WebGLRenderer({antialias:true});
 renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));
 const canvas=renderer.domElement;
 canvas.setAttribute('aria-label','Interactive 3D Convention Center');
 host.append(canvas);
 const scene=new THREE.Scene();
 scene.background=new THREE.Color('#10252e');
 scene.add(new THREE.HemisphereLight('#e5f6fd','#657a70',2.4));
 const camera=new THREE.OrthographicCamera(-105,105,67,-67,.1,1800);
 const controls=new OrbitControls(camera,canvas);
 controls.enableDamping=true;
 controls.minZoom=.65;
 controls.maxZoom=4.5;
 controls.maxPolarAngle=Math.PI*.498;
 const floors=new Map(model.floors.map(f=>[f.id,f]));
 const floorObjects=new Map(model.floors.map(f=>[f.id,prepareFloor(model,f,assets)]));
 const stairs=new Map(model.flights.map(f=>[f.id,makeFlight(model,f)]));
 const ground=plate(rect(model.geometryBounds),-.7,'#17343d');
 const shell=tube(ring(rect(exterior)).map(point=>v(point,7.6)),'#48616a',.09);
 const overlay=new THREE.Group(),pickable=new THREE.Group();
 const smokeVolume=createSmokeVolume();
 const walker=makeWalker();
 const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
 let previousTrail,tween;
 const ray=new THREE.Raycaster(), pointer=new THREE.Vector2();
 let pointerStart;
 function startPointer(event){pointerStart=[event.clientX,event.clientY];}
 function endPointer(event){
  if(!pointerStart||event.button!==0||Math.hypot(event.clientX-pointerStart[0],event.clientY-pointerStart[1])>5)return;
  const bounds=canvas.getBoundingClientRect();
  pointer.set(2*(event.clientX-bounds.left)/bounds.width-1,1-2*(event.clientY-bounds.top)/bounds.height);
  ray.setFromCamera(pointer,camera);
  const hit=ray.intersectObjects(pickable.children,false)[0];
  if(hit)pick(hit.object.userData.connection);
 }
 canvas.addEventListener('pointerdown',startPointer);
 canvas.addEventListener('pointerup',endPointer);
 scene.add(ground,shell,overlay,pickable,smokeVolume.mesh,walker.model,...[...floorObjects.values(),...stairs.values()].map(x=>x.group));
 let lastAngle,lastFraming,frame;
 const angles={orbit:[34,110,221],side:[0,4,267],top:[0,260,.02]};
 function aim(angle,top,bottom,wide){
  const aimY=(top+bottom)*.50;
  controls.target.set(0,aimY,wide?8:2);
  camera.position.set(...angles[angle]).add(controls.target);
  camera.zoom=angle==='side'?1.01:1;
  camera.updateProjectionMatrix();
  controls.update();
 }
 const observer=new ResizeObserver(()=>{
  const w=host.clientWidth,h=host.clientHeight;
  if(!w||!h)return;
  const aspect=w/h,halfWidth=Math.max(model.outside?121:107,64*aspect),halfHeight=halfWidth/aspect;
  Object.assign(camera,{left:-halfWidth,right:halfWidth,top:halfHeight,bottom:-halfHeight});
  camera.updateProjectionMatrix();
  renderer.setSize(w,h,false);
 });
 observer.observe(host);
 aim('orbit',0,0,true);
 function draw(now){
  if(tween){
   const fraction=Math.min(1,(now-tween.started)/600);
   const distance=fraction*tween.total;
   const segment=tween.parts.find(item=>item.end>=distance)??tween.parts.at(-1);
   walker.model.position.copy(segment.a).lerp(segment.b,(distance-segment.start)/(segment.end-segment.start));
   walker.model.rotation.y=Math.atan2(segment.b.x-segment.a.x,segment.b.z-segment.a.z);
   const stride=fraction<1?.68*Math.sin(distance*2.75):0;
   walker.legs.forEach((leg,i)=>leg.rotation.x=i?stride:-stride);
   if(fraction===1)tween=null;
  }
  controls.update();smokeVolume.animate(now);renderer.render(scene,camera);frame=requestAnimationFrame(draw);
 }
 frame=requestAnimationFrame(draw);

 return {
  update({active,route,fire,fix,fixFloor,closed,stack,allRoutes,options,angle,markers,historical,wholeBuilding,door,air,smoke,showSmoke,useMasks,walkAt,roomSOS,walkFloors,trail,routeColor='#58ffb7',maskPaths=/** @type {import('./types').MaskPath[]} */ ([]),referenceRoutes=/** @type {import('./types').CheckedRoute[]} */ ([]),fleet=/** @type {import('./types').MapDevice[]} */ ([])}){
   release(overlay);release(pickable);
   const localFloors=visibleVenueFloors(model,active,fixFloor,stack,fire?.floor);
   if(walkAt&&stack){
    const relevant=[...walkFloors,active,fire?.floor,...(route?.legs.map(leg=>leg.floor)??[])].flatMap(id=>floors.has(id)?[floors.get(id).z]:[]);
    localFloors.push(...model.floors.filter(level=>level.z>=Math.min(0,...relevant)&&level.z<=Math.max(0,...relevant)).map(level=>level.id));
   }
   const visible=new Set(wholeBuilding?model.floors.map(floor=>floor.id):model.floors.filter(floor=>localFloors.includes(floor.id)).map(floor=>floor.id));
   walker.model.visible=!!walkAt&&visible.has(fixFloor);
   walker.label.visible=!roomSOS;
   walker.sos.visible=roomSOS;
   if(walker.model.visible&&(trail!==previousTrail||!tween)){
    const mapPoint=([x,y,z])=>v([x,y],z*heightScale+.35);
    if(trail!==previousTrail&&trail?.length>1&&!reducedMotion.matches){
     let total=0;
     const points=trail.map(mapPoint);
     const parts=points.slice(1).flatMap((b,i)=>{
      const a=points[i],length=a.distanceTo(b);
      if(length<.0001)return [];
      const start=total;
      total+=length;
      return [{a,b,start,end:total}];
     });
     tween=parts.length?{parts,total,started:performance.now()}:null;
    }else if(trail!==previousTrail)tween=null;
    if(!tween){
     walker.model.position.copy(mapPoint(walkAt));
     walker.legs.forEach(leg=>leg.rotation.x=0);
    }
   }
   if(!walker.model.visible)tween=null;
   previousTrail=trail;
   canvas.dataset.walker=walkAt?walkAt.map(value=>value.toFixed(2)).join(','):'';
   canvas.dataset.walkerFloor=walker.model.visible?fixFloor:'';
   canvas.dataset.roomSos=walker.model.visible&&roomSOS?'active':'';
   const focus=floors.get(active);
   const elevations=[...visible].map(id=>elevation(floors.get(id)));
   const top=Math.max(...elevations),bottom=Math.min(...elevations);
   const framing=Array.from(visible).join(',');
   if(lastAngle!==angle||lastFraming!==framing)aim(angle,top,bottom,visible.has('1F'));
   lastAngle=angle;lastFraming=framing;
   ground.visible=true;
   ground.position.y=bottom-.72;
   shell.visible=visible.has('1F')&&!model.id;
   const fromRoute=new Set(route?.legs.map(leg=>leg.down).filter(Boolean));
   for(const [id,object] of floorObjects){
    object.group.visible=visible.has(id);
    object.labels.visible=id===active||id===fixFloor;
    object.wall.opacity=id===active?.58:.21;
    if(object.underlay)object.underlay.visible=visible.size===1;
    if(id==='1F'&&object.slab)object.slab.material.opacity=bottom<0?.20:.83;
    if(!visible.has(id)||!stack||visible.size===1)continue;
    const floor=floors.get(id);
    const label=caption(id,9,floor.exercise?'#bdd7ed':'#b8e0d7');
    label.position.copy(v([320,1810],elevation(floor)+2.8));
    overlay.add(label);
   }
   let visibleFlights=0;
   for(const flight of model.flights){
    const object=stairs.get(flight.id);
    object.group.visible=visible.has(flight.from)&&visible.has(flight.to);
    if(object.group.visible)visibleFlights++;
    object.treadMaterial.color.set(fromRoute.has(flight.id)?'#9be8be':'#bd9d57');
    object.treadMaterial.opacity=fromRoute.has(flight.id)?.94:.43;
   }
   for(const stair of model.stairs){
    const id=stair.landings[active]?active:fixFloor;
    if(!id||!visible.has(id)||!stair.landings[id])continue;
    const label=caption(stair.label,stair.referenceOnly?14:15,stair.referenceOnly?'#b0bfc5':'#ffe1a0');
    label.position.copy(v(stair.landings[id],elevation(floors.get(id))+5.8));
    overlay.add(label);
   }
   const candidates=visible.size===1&&active==='1F'?model.routes.filter(r=>r.legs.length===1):options;
   const statuses=new Map(options.map(option=>[option.id,option.state]));
   if(allRoutes)for(const candidate of candidates)for(const leg of candidate.legs){
    if(!visible.has(leg.floor)||candidate.id===route?.id)continue;
    const state=statuses.get(candidate.id);
    const blocked=state==='danger'||state==='closed';
    const z=elevation(floors.get(leg.floor));
    overlay.add(tube(leg.points.map(point=>v(point,z+.68)),blocked?'#92756d':'#7f9faa',.12));
   }
   referenceRoutes.forEach((candidate,index)=>{
    const path=venueRouteTrace(model,candidate).map(([x,y,z])=>v([x,y],z*heightScale+.68));
    const main=index===0&&!route;
    if(path.length>1)overlay.add(tube(path,main?'#77c9ed':'#c1a5ed',main ? .32 : .15,true));
   });
   canvas.dataset.referencePaths=String(referenceRoutes.length);
   canvas.dataset.fireFloor=fire?.floor??'';
   if(visible.has('1F'))for(const gate of model.gates){
    if(!model.id&&visible.size>1&&gate.id!==route?.gate&&gate.id!==7&&gate.id!==10)continue;
    const color=closed.includes(gate.id)?'#fda78b':route?.gate===gate.id?'#83ffcd':gate.routeEvidence?'#f4d69b':'#aebec8';
    const label=caption(model.id?gate.label:(route?.gate===gate.id?'Exit · ':'')+'Gate '+gate.id,route?.gate===gate.id?15:9,color);
    label.position.copy(v(gate.point,2.5));
    overlay.add(label);
   }
   const cells=smoke.cells.filter(cell=>visible.has(cell.floor));
   const smokeStairs=smoke.flights.filter(flight=>visible.has(flight.from)&&flight.fraction>0);
   const observed=air.regions.filter(region=>visible.has(region.floor));
   const puffs=[];
   if(showSmoke){
    for(const room of smoke.rooms.filter(room=>visible.has(room.floor))){
     roomSmokePuffs(puffs,room,elevation(floors.get(room.floor)),v);
    }
    for(const plume of smokeStairs){
     const flight=model.flights.find(item=>item.id===plume.id);
     const path=venueFlightPath(model,flight).map(([x,y,z])=>v([x,y],z*heightScale));
     if(flight.from!==plume.from)path.reverse();
     const progress=plume.fraction*(path.length-1),segment=Math.floor(progress);
     const front=path.slice(0,segment+1);
     if(segment+1<path.length)front.push(path[segment].clone().lerp(path[segment+1],progress-segment));
     stairSmokePuffs(puffs,front,plume.source,plume.id);
    }
    if(fire&&visible.has(fire.floor)){
     const height=elevation(floors.get(fire.floor));
     for(const [index,seed] of [.18,.73,.40,.91].entries()){
      puffs.push({position:v(fire.point,height+1.5+index*.92),width:4.4+index*.85,height:3.6+index*.3,
       opacity:.54,seed,source:'forecast'});
     }
    }
    if(useMasks)for(const region of observed){
     const height=elevation(floors.get(region.floor));
     for(const seed of [.16,.51,.85]){
      const point=[region.point[0]+(seed-.5)*region.radius,region.point[1]+(.5-seed)*region.radius*.45];
      puffs.push({position:v(point,height+1.45+seed*2.0),width:7.2+seed*2.1,height:3.4+seed*.9,opacity:.55,seed,source:'mask'});
     }
    }
    hallwaySmokePuffs(puffs,cells,(cell,height)=>v(cell.point,elevation(floors.get(cell.floor))+height));
   }
   canvas.dataset.smokePuffs=String(smokeVolume.update(puffs));
   canvas.dataset.smokeCells=String(cells.length);
   canvas.dataset.smokeStairs=String(smokeStairs.length);
   for(const region of observed){
    const z=elevation(floors.get(region.floor)),radius=region.radius*scale;
    const edge=new THREE.Mesh(new THREE.RingGeometry(radius-.16,radius,36),new THREE.MeshBasicMaterial({
     color:'#efb25b',transparent:true,opacity:.66,depthWrite:false,
    }));
    edge.rotation.x=-Math.PI/2;
    edge.position.copy(v(region.point,z+.45));
    overlay.add(edge);
   }
   for(const [id,region] of new Map(observed.map(region=>[region.floor,region]))){
    const label=caption(id+' · Mask evidence',14,'#ffe0a5');
    label.position.copy(v(region.point,elevation(floors.get(id))+4.8));
    overlay.add(label);
   }
   for(const reading of air.observations.filter(item=>visible.has(item.floor))){
    const color=reading.state==='background'?'#8fc4cb':reading.state==='warming'?'#a2a7ac':'#efb25b';
    const dot=new THREE.Mesh(new THREE.SphereGeometry(.7,12,10),new THREE.MeshBasicMaterial({color,depthTest:false,depthWrite:false}));
    dot.position.copy(v(reading.point,elevation(floors.get(reading.floor))+1.55));
    dot.renderOrder=7;
    overlay.add(dot);
   }
   canvas.dataset.smokeRegions=String(observed.length);
   if(fire&&visible.has(fire.floor)){
    const z=elevation(floors.get(fire.floor));
    const radius=fire.radius*scale;
    const volume=new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,2.3,48),new THREE.MeshBasicMaterial({
     color:'#ff5d34',transparent:true,opacity:.60,depthTest:false,depthWrite:false,
    }));
    volume.position.copy(v(fire.point,z+1.15));
    volume.renderOrder=6;
    const label=caption(fire.label??fire.floor+' · Fire area',fire.label?22:16,'#ffc2a8');
    label.position.copy(v(fire.point,z+4.8));
    overlay.add(volume,label);
   }
   if(route?.outside&&visible.has('1F')){
    const label=caption(route.outside.name,18,'#98ffda');
    label.position.copy(v(route.outside.point,5.5));
    overlay.add(label);
   }
   for(const mask of maskPaths){
    const path=venueRouteTrace(model,mask.route).map(([x,y,z])=>v([x,y],z*heightScale+.70));
    if(path.length>1)overlay.add(tube(path,mask.color,.22,true));
   }
   canvas.dataset.maskRouteCount=String(maskPaths.length+Number(!!route));
   let visibleSegments=0;
   if(route){
    if(route.legs.every(leg=>visible.has(leg.floor))){
     const path=venueRouteTrace(model,route).map(([x,y,z])=>v([x,y],z*heightScale+.92));
     overlay.add(tube(path,routeColor,.48,true));
     visibleSegments=path.length-1;
    } else {
     for(const leg of route.legs.filter(l=>visible.has(l.floor))){
      overlay.add(tube(leg.points.map(point=>v(point,elevation(floors.get(leg.floor))+.92)),routeColor,.48,true));
      visibleSegments+=leg.points.length-1;
     }
    }
   }
   if(door&&visible.has(door.floor)){
    const z=elevation(floors.get(door.floor));
    const mark=new THREE.Mesh(new THREE.SphereGeometry(1.37,16,14),
     new THREE.MeshBasicMaterial({color:'#8af5cb',depthTest:false,depthWrite:false}));
    mark.position.copy(v(door.point,z+1.2));
    mark.renderOrder=9;
    const label=caption(door.simulated?'Simulated doorway':'Doorway to hallway',12,'#8af5cb');
    label.position.copy(v(door.point,z+6));
    overlay.add(mark,label);
   }
   renderer.domElement.dataset.doorway=door&&visible.has(door.floor)?door.floor:'';
   if(fix&&fixFloor&&visible.has(fixFloor)&&!walkAt){
    const z=elevation(floors.get(fixFloor)),point=[fix.x,fix.y];
    const dot=new THREE.Mesh(new THREE.SphereGeometry(1.31,16,14),
     new THREE.MeshBasicMaterial({color:historical?'#83a3bf':'#b7dcff',depthTest:false,depthWrite:false,wireframe:historical}));
    dot.position.copy(v(point,z+1.2));
    dot.renderOrder=9;
    const label=caption(historical?'Last known':fixFloor+' · SOS',12,'#c1e2ff');
    label.position.copy(v(point,z+6));
    overlay.add(dot,label);
   }
   for(const device of fleet){
    if(!visible.has(device.floor))continue;
    const focus=device.selected, alarm=device.sos;
    const color=alarm?'#ff8e77':device.color??(focus?'#c2f9e6':'#99cdff');
    const z=device.elevation===undefined?elevation(floors.get(device.floor)):device.elevation*heightScale;
    const dot=new THREE.Mesh(new THREE.SphereGeometry(focus?1.7:1.18,12,10),
     new THREE.MeshBasicMaterial({color,depthTest:false,depthWrite:false}));
    dot.position.copy(v(device.point,z+2.4));
    dot.renderOrder=9;
    const neighbors=fleet.filter(other=>other.floor===device.floor&&
     Math.hypot(other.point[0]-device.point[0],other.point[1]-device.point[1])<120);
    const spread=(neighbors.indexOf(device)-(neighbors.length-1)/2)*12;
    const name=caption(device.id+(alarm?' · SOS':''),alarm?14:9,color);
    name.position.copy(v(device.point,z+7.4));
    name.position.x+=spread;
    if(spread){
     const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints([dot.position,name.position]),
      new THREE.LineBasicMaterial({color,depthTest:false,depthWrite:false,transparent:true,opacity:.75}));
     line.renderOrder=8;
     overlay.add(line);
    }
    overlay.add(dot,name);
   }
   canvas.dataset.maskPins=String(fleet.filter(device=>visible.has(device.floor)).length);
   for(const marker of markers){
    const {edge,selected,blocked}=marker;
    const seen=edge.floors.filter((id,i)=>visible.has(id)&&edge.floors.indexOf(id)===i);
    if(!seen.length)continue;
    const tint=blocked?'#ff7355':selected?'#f0c6ff':'#a78bfa';
    for(const id of seen){
     const point=reviewMarker(model,edge,id);
     const z=elevation(floors.get(id));
     if(blocked&&!edge.flight)overlay.add(tube(edge.points.map(p=>v(p,z+1.25)),tint,.54,true));
     if(blocked&&edge.flight&&seen.length===2&&id===seen[0]){
      const flight=model.flights.find(f=>f.id===edge.flight);
      overlay.add(tube(venueFlightPath(model,flight).map(([x,y,h])=>v([x,y],h*heightScale+1.18)),tint,.38,true));
     }
     const dot=new THREE.Mesh(new THREE.OctahedronGeometry(selected?1.57:blocked?1.45:.92),
      new THREE.MeshBasicMaterial({color:tint,transparent:true,depthTest:false,depthWrite:false}));
     dot.position.copy(v(point,z+2.4));
     dot.renderOrder=11;
     dot.userData.connection=edge.id;
     pickable.add(dot);
    }
   }
   canvas.dataset.reviewMarkers=String(pickable.children.length);
   canvas.dataset.floors=Array.from(visible).join(',');
   canvas.dataset.stairFlights=String(visibleFlights);
   canvas.dataset.routeSegments=String(visibleSegments);
   canvas.dataset.view=angle;
   canvas.dataset.focus=focus.id;
  },
  dispose(){
   cancelAnimationFrame(frame);
   observer.disconnect();
   controls.dispose();
   canvas.removeEventListener('pointerdown',startPointer);
   canvas.removeEventListener('pointerup',endPointer);
   release(scene);
   renderer.dispose();
   canvas.remove();
  }
 };
}
