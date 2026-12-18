import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

export function officeViewer(host,onStatus,folder,embedded,architecture) {
 const renderer=new THREE.WebGLRenderer({antialias:true});
 renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));
 renderer.localClippingEnabled=true;
 host.append(renderer.domElement);
 const scene=new THREE.Scene();
 const escapeObjects=new THREE.Group();scene.add(escapeObjects);
 const screen=new THREE.Vector3();
 let labels=[];
 function clearLabels(){for(const label of labels)label.el.remove();labels=[];}
 function drawLabels(){
  for(const {point,el} of labels){
   screen.copy(point).project(camera);
   el.hidden=Math.abs(screen.x)>.98||Math.abs(screen.y)>.98||Math.abs(screen.z)>1;
   if(el.hidden)continue;
   el.style.left=Math.min(host.clientWidth-el.offsetWidth/2-4,Math.max(el.offsetWidth/2+4,(screen.x+1)*host.clientWidth/2))+'px';
   el.style.top=Math.max(25,(1-screen.y)*host.clientHeight/2)+'px';
  }
 }scene.background=new THREE.Color('#162f3c');
 const camera=new THREE.PerspectiveCamera(40,1,.1,500);
 const controls=new OrbitControls(camera,renderer.domElement);
 controls.enableDamping=true;controls.maxPolarAngle=Math.PI*.49;
 const sun=new THREE.DirectionalLight('#fff9e8',2.6);
 sun.position.set(25,60,35);scene.add(sun,new THREE.HemisphereLight('#fff','#91a4b0',2));
 const plane=new THREE.Plane(new THREE.Vector3(0,-1,0),100);
 const marker=new THREE.Mesh(new THREE.SphereGeometry(.32,14,10),new THREE.MeshBasicMaterial({color:'#df481c'}));
 marker.visible=false;scene.add(marker);
 let disposed=false,frame;
 function release(root){
  root.traverse(o=>{o.geometry?.dispose();if(o.material)for(const m of [].concat(o.material))m.dispose();});
 }
 const loader=new GLTFLoader(),abort=new AbortController();
 async function loadArchitecture(){
  if(architecture)return {scene:architecture()};
  if(embedded){
   const binary=Uint8Array.from(atob(embedded),c=>c.charCodeAt(0));
   return loader.parseAsync(binary.buffer,'');
  }
  if(typeof DecompressionStream==='function'){
   try{
    const response=await fetch(folder+'office-packed.bin',{signal:abort.signal});
    if(!response.ok||!response.body)throw Error('Compressed model unavailable');
    const bytes=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    return await loader.parseAsync(bytes,'');
   }catch(error){if(abort.signal.aborted)throw error;}
  }
  return loader.loadAsync(folder+'office.glb');
 }
 loadArchitecture().then(gltf=>{
  if(disposed){release(gltf.scene);return;}
  gltf.scene.traverse(o=>{if(o.isMesh){if(!o.geometry.attributes.normal)o.geometry.computeVertexNormals();o.material.clippingPlanes=[plane];}});
  scene.add(gltf.scene);
  const box=new THREE.Box3().setFromObject(gltf.scene),centre=box.getCenter(new THREE.Vector3());
  const size=box.getSize(new THREE.Vector3()).length();
  controls.target.copy(centre);camera.position.copy(centre).add(new THREE.Vector3(.65,.68,.9).multiplyScalar(size*.86));
  controls.maxDistance=size*4;controls.minDistance=3;controls.update();onStatus('ready');
 }).catch(()=>{if(!disposed)onStatus('failed');});
 const resize=()=>{if(!host.clientWidth||!host.clientHeight)return;camera.aspect=host.clientWidth/host.clientHeight;camera.updateProjectionMatrix();renderer.setSize(host.clientWidth,host.clientHeight,false);};
 const observer=new ResizeObserver(resize);observer.observe(host);resize();
 function draw(){controls.update();renderer.render(scene,camera);drawLabels();frame=requestAnimationFrame(draw);}draw();
 return {
  update(cut,fix){plane.constant=cut??1000;marker.visible=!!fix&&[fix.x,fix.y,fix.z].every(Number.isFinite);if(marker.visible)marker.position.set(fix.x,fix.z,-fix.y);},
  replaceOverlay(object){
   release(escapeObjects);escapeObjects.clear();clearLabels();
   if(!object)return;
   escapeObjects.add(object);
   labels=(object.userData.labels??[]).map(({text,point,kind})=>{
    const el=document.createElement('span');el.className='escape-map-label '+kind;
    el.textContent=text;el.setAttribute('aria-hidden','true');host.append(el);
    return {point,el};
   });
  },
  dispose(){disposed=true;abort.abort();cancelAnimationFrame(frame);observer.disconnect();controls.dispose();clearLabels();release(scene);renderer.dispose();renderer.domElement.remove();}
 };
}
