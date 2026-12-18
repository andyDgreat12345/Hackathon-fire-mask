import {districtFrame,projectMetres as project} from '../../lib/operations/district-frame.mjs';
import {publishedModelById} from '../../lib/operations/published-plans.mjs';
import {mapDivisions} from '../../lib/operations/map-floors.mjs';
import {createMapContext} from './context-scene.mjs';
import {createCutaway} from './building-cutaway.mjs';
import {exhibitionExterior} from './venue-exterior.mjs';
import {venueId} from '../../lib/operations/venue-plan.mjs';
import {createRoofLabels} from './roof-labels.mjs';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
export function startAreaMap(host,records,onSelect,onError,onTextureState,onLevel){
 let frameBounds=districtFrame(records),context=null;
 const scene=new THREE.Scene();scene.background=new THREE.Color('#112b38');
 const camera=new THREE.PerspectiveCamera(43,1,1,90000),renderer=new THREE.WebGLRenderer({antialias:true,logarithmicDepthBuffer:true});
 renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));renderer.domElement.tabIndex=0;renderer.domElement.setAttribute('aria-label','Interactive Futian building map');host.append(renderer.domElement);
 const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.maxPolarAngle=Math.PI*.48;controls.minDistance=8;controls.maxDistance=55000;
 scene.add(new THREE.HemisphereLight('#d9f5ff','#527b83',2.6));const light=new THREE.DirectionalLight('#fff4d9',2.5);light.position.set(-1000,1800,800);scene.add(light);
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(frameBounds.width,frameBounds.depth),new THREE.MeshStandardMaterial({color:'#173845',roughness:1}));ground.rotation.x=-Math.PI/2;ground.position.set(frameBounds.x,-1,frameBounds.z);scene.add(ground);
 const grid=new THREE.GridHelper(Math.max(frameBounds.width,frameBounds.depth),70,'#47636e','#254651');grid.position.set(frameBounds.x,-.08,frameBounds.z);scene.add(grid);
 function rebuildGround(){
  const {x,z,width,depth}=frameBounds;
  ground.geometry.dispose();
  ground.geometry=new THREE.PlaneGeometry(width,depth);
  ground.position.set(x,-1,z);
 }
 function setContext(data){
  if(context||!data)return;
  frameBounds=districtFrame(records,data.bounds);
  rebuildGround();grid.visible=false;
  context=createMapContext(scene,host,data);
 }
 const meshes=[],byId=new Map(),groups=new Map();let selected=null;
 const ids=new Map(records.map((b,i)=>[b.id,i])),selectedUniform={value:-1};
 const recordsById=new Map(records.map(b=>[b.id,b]));
 // Keep district batches intact. Discard just the selected shell and its original
 // storey lines, including depth writes, so the interior really is visible.
 function districtMaterial(material){
  material.onBeforeCompile=shader=>{
   shader.uniforms.cutawayIndex=selectedUniform;
   shader.vertexShader='attribute float featureIndex; varying float vFeature;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n vFeature=featureIndex;');
   shader.fragmentShader='uniform float cutawayIndex; varying float vFeature;\n'+shader.fragmentShader.replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\n if (abs(vFeature-cutawayIndex)<0.25) discard;');
  };
  return material;
 }
 const color=b=>publishedModelById.get(b.id)?.layers.length?'#4fb8ab':(b.height_conflict||b.height_count_conflict||b.floor_status==='conflict')?'#d09064':b.floor_status==='reported'?'#59bca2':b.height_m?'#83a8c6':'#536b78';
 for(const b of records){try{
  const rings=b.geometry.coordinates;const make=(r)=>{const shape=new THREE.Shape();r.forEach((p,i)=>{const [x,z]=project(p);if(i===0)shape.moveTo(x,-z);else shape.lineTo(x,-z);});return shape;};
  const shape=make(rings[0]);for(const r of rings.slice(1))shape.holes.push(make(r));
  // Unknown heights remain flat footprints. No invented roof heights.
  const model=publishedModelById.get(b.id);
  const xs=rings[0].map(p=>project(p)[0]),zs=rings[0].map(p=>project(p)[1]);
  const sketchHeight=model?.layers.length?Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...zs)-Math.min(...zs))*(.12+.105*(model.layers.length-1)):.5;
  const h=Number.isFinite(b.height_m)?Math.max(1,b.height_m):sketchHeight;
  const g=new THREE.ExtrudeGeometry(shape,{depth:h,bevelEnabled:false,steps:1});g.rotateX(-Math.PI/2);
  let m;
  if(b.id===venueId){
   g.dispose();m=exhibitionExterior(rings[0].map(project));scene.add(m);
  }else{
   g.setAttribute('featureIndex',new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(ids.get(b.id)),1));
   m=new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:color(b),roughness:.75}));
   if(!groups.has(color(b)))groups.set(color(b),[]);groups.get(color(b)).push(g);
  }
  m.userData={id:b.id};meshes.push(m);byId.set(b.id,m);
 }catch{/* Invalid shapes remain discoverable in the searchable roster. */}}
 for(const [c,geometries] of groups){const merged=mergeGeometries(geometries,false);if(merged)scene.add(new THREE.Mesh(merged,districtMaterial(new THREE.MeshStandardMaterial({color:c,roughness:.75,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:2}))));}
 // Batch by provenance so the entire district needs only a few line draw calls.
 const segmentGroups = new Map();
 for (const building of records) {
  const division = mapDivisions(building);
  if (building.id===venueId || !division || !byId.has(building.id)) continue;
  if (!segmentGroups.has(division.kind)) segmentGroups.set(division.kind, {vertices:[],indices:[]});
  const {vertices,indices} = segmentGroups.get(division.kind);
  for (const ring of building.geometry.coordinates) {
   const path = ring.map(project);
   for (const height of division.heights) {
    for (let i=1; i<path.length; i++) {
     indices.push(ids.get(building.id),ids.get(building.id));
     vertices.push(path[i-1][0],height,path[i-1][1],path[i][0],height,path[i][1]);
    }
   }
  }
 }
 const lineColors = {profile:0x126556, reported:0x135665, ai:0x395783, 'height-guide':0x885427};
 for (const [kind, {vertices,indices}] of segmentGroups) {
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('featureIndex',new THREE.Float32BufferAttribute(indices,1));
  scene.add(new THREE.LineSegments(geometry,districtMaterial(new THREE.LineBasicMaterial({color:lineColors[kind]}))));
 }
 const bands=new THREE.Group();scene.add(bands);let prediction=null;
 function clearBands(){for(const o of [...bands.children]){o.geometry?.dispose();o.material?.dispose();bands.remove(o);}}
 function updatePrediction(p){
  prediction=p;clearBands();if(!p||p.building_id!==selected)return;
  const current=p.state==='estimated',a=current?p:p.last_example,m=byId.get(p.building_id);
  if(!m||!a?.height_interval_m||a.building_id!==selected)return;
  const [lo,hi]=a.height_interval_m;if(!Number.isFinite(lo)||!Number.isFinite(hi)||hi<lo)return;
  const box=new THREE.Box3().setFromObject(m),center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3()),color=current?'#54ffe1':'#ffc35a';
  // The footprint-centred box is a height diagram, not a measured XY position.
  const g=new THREE.BoxGeometry(Math.max(4,size.x+2),Math.max(.3,hi-lo),Math.max(4,size.z+2));
  const band=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color,transparent:true,opacity:.25,depthTest:false,depthWrite:false}));
  band.position.set(center.x,(lo+hi)/2,center.z);band.renderOrder=3;bands.add(band);
  const edges=new THREE.LineSegments(new THREE.EdgesGeometry(g),new THREE.LineBasicMaterial({color,depthTest:false,transparent:true,opacity:.95}));edges.position.copy(band.position);edges.renderOrder=4;bands.add(edges);
 }
 const dots=new THREE.Group();scene.add(dots);
 const dotGeometry=new THREE.SphereGeometry(5.2,12,10);
 const dotsById=new Map();
 function setVenueTelemetry(alertColor,pins){
  const venue=byId.get(venueId);
  if(!venue)return;
  const red=alertColor==='red',amber=alertColor==='amber';
  venue.material.color.set(red?'#ff382e':amber?'#f7aa38':'#ffffff');
  venue.material.emissive.set(red?'#b41110':amber?'#aa460e':'#000000');
  venue.material.emissiveIntensity=alertColor ? .9 : 0;
  const y=new THREE.Box3().setFromObject(venue).max.y+8;
  for(const dot of dots.children)dot.visible=false;
  for(const pin of pins){
   let dot=dotsById.get(pin.id);
   if(!dot){
    dot=new THREE.Mesh(dotGeometry,new THREE.MeshBasicMaterial({depthTest:false,depthWrite:false}));
    dot.renderOrder=6;dots.add(dot);dotsById.set(pin.id,dot);
   }
   const [x,z]=project([pin.longitude,pin.latitude]);
   dot.position.set(x,y,z);
   dot.material.color.set(pin.sos?'#ff9f8c':'#a4d7ff');
   dot.visible=true;
  }
  renderer.domElement.dataset.venueAlert=String(red);
  renderer.domElement.dataset.venueSuspected=String(amber);
  renderer.domElement.dataset.maskPins=String(pins.length);
 }
 const cutaway=createCutaway(scene,renderer,onTextureState);
 let flight=null,display=null;
 function home(){
  flight=null;
  const {x,z,width,depth}=frameBounds;
  const distance=Math.max(width/Math.max(.36,host.clientWidth/Math.max(1,host.clientHeight)),depth)*1.55;
  controls.target.set(x,0,z);camera.position.copy(controls.target).add(new THREE.Vector3(0,.92,.4).normalize().multiplyScalar(distance));controls.update();
 }home();
 function focus(top=false,instant=false){
  const m=byId.get(selected);if(!m)return;
  const box=new THREE.Box3().setFromObject(m),p=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
  const dir=top?new THREE.Vector3(0,1,.00001).normalize():new THREE.Vector3(.42,.96,1).normalize();
  if(display&&!top){box.max.y=Math.max(box.max.y,display.top??0);box.getCenter(p);}
  if(top)p.y=display?.y??0;
  const right=new THREE.Vector3(dir.z,0,-dir.x).normalize(),up=dir.clone().cross(right).normalize();
  const tan=Math.tan(THREE.MathUtils.degToRad(camera.fov*.5)),aspect=Math.max(.2,camera.aspect);
  let distance=0;
  // Fit every corner in camera space, including foreground depth and the taller exploded shell.
  for(const x of [box.min.x,box.max.x])for(const y of top?[p.y]:[box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
   const delta=new THREE.Vector3(x-p.x,y-p.y,z-p.z);
   distance=Math.max(distance,delta.dot(dir)+(selected===venueId?1.31:1.12)*Math.max(Math.abs(delta.dot(up))/tan,Math.abs(delta.dot(right))/(tan*aspect)));
  }
  const offset=dir.multiplyScalar(Math.max(12,distance));
  const to=p.clone().add(offset);
  if(instant||matchMedia('(prefers-reduced-motion: reduce)').matches){flight=null;controls.target.copy(p);camera.position.copy(to);controls.update();return;}
  flight={from:camera.position.clone(),targetFrom:controls.target.clone(),to,p,start:performance.now()};
 }
 function inspect(id,levels,index,view,spread,move=true){
  selected=id;const m=byId.get(id),building=recordsById.get(id),inside=id!==venueId&&view!=='exterior';
  selectedUniform.value=inside?(ids.get(id)??-1):-1;
  display=inside&&building?cutaway.show(building,building.geometry.coordinates.map(r=>r.map(project)),levels,index,view==='plan',spread):cutaway.clear();
  updatePrediction(prediction);
  if(m&&move)focus(view==='plan');
 }
 const ray=new THREE.Raycaster(),pointer=new THREE.Vector2();let down=null;
 let dragged=false,multi=false;const touches=new Set();
 const pd=e=>{flight=null;touches.add(e.pointerId);multi=touches.size>1||multi;down=[e.clientX,e.clientY];dragged=false;};
 const pm=e=>{if(down&&Math.hypot(e.clientX-down[0],e.clientY-down[1])>6)dragged=true;};
 const cancel=e=>{touches.delete(e.pointerId);down=null;if(!touches.size)multi=false;};
 const pu=e=>{
  const click=down&&!multi&&!dragged&&e.button===0&&Math.hypot(e.clientX-down[0],e.clientY-down[1])<=6;
  cancel(e);if(!click)return;
  const rect=renderer.domElement.getBoundingClientRect();pointer.set((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
  ray.setFromCamera(pointer,camera);const hit=ray.intersectObjects(meshes,false)[0];const surface=cutaway.pick(ray);
  if(surface&&(!hit||hit.object.userData.id===selected||surface.distance<hit.distance)){
   onLevel(surface.object.userData.levelIndex);return;
  }
  if(hit)onSelect(hit.object.userData.id);
 };
 const key=e=>{const dir={w:[0,-1],s:[0,1],a:[-1,0],d:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];if(!dir)return;e.preventDefault();const n=Math.max(5,controls.getDistance()*.04),delta=new THREE.Vector3(dir[0]*n,0,dir[1]*n);camera.position.add(delta);controls.target.add(delta);};
 renderer.domElement.addEventListener('pointermove',pm);renderer.domElement.addEventListener('pointercancel',cancel);renderer.domElement.addEventListener('pointerdown',pd);renderer.domElement.addEventListener('pointerup',pu);renderer.domElement.addEventListener('keydown',key);
 const resize=new ResizeObserver(()=>{const w=host.clientWidth,h=host.clientHeight;if(w&&h){camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);}});resize.observe(host);
 const drawLabels=createRoofLabels(host,records,project,meshes);
 let frame;const animate=()=>{if(flight){
  const t=Math.min(1,(performance.now()-flight.start)/480),p=t*t*(3-2*t);
  controls.target.lerpVectors(flight.targetFrom,flight.p,p);camera.position.lerpVectors(flight.from,flight.to,p);if(t===1)flight=null;
 }controls.update();renderer.render(scene,camera);drawLabels(camera,selected,performance.now(),!!display?.source);context?.draw(camera,controls.getDistance(),performance.now());frame=requestAnimationFrame(animate);};animate();const lost=e=>{e.preventDefault();cancelAnimationFrame(frame);onError();};renderer.domElement.addEventListener('webglcontextlost',lost);
 return {inspect,home,focus,updatePrediction,setContext,setVenueTelemetry,setContextVisibility(active){context?.toggle(active);},rendered:meshes.length,dispose(){cancelAnimationFrame(frame);resize.disconnect();controls.dispose();cutaway.dispose();context?.dispose();renderer.domElement.removeEventListener('pointermove',pm);renderer.domElement.removeEventListener('pointercancel',cancel);renderer.domElement.removeEventListener('pointerdown',pd);renderer.domElement.removeEventListener('pointerup',pu);renderer.domElement.removeEventListener('keydown',key);renderer.domElement.removeEventListener('webglcontextlost',lost);scene.traverse(o=>{o.geometry?.dispose();if(o.material)o.material.dispose();});for(const m of meshes){m.geometry.dispose();m.material.dispose();}renderer.dispose();renderer.domElement.remove();host.querySelector('.fp-roof-labels')?.remove();}};
}
