import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildings, bounds } from '../../lib/shenzhen/replay-data.mjs';

const scaleX=111320*Math.cos(22.54*Math.PI/180);
const originLon=(bounds[0]+bounds[2])/2, originLat=(bounds[1]+bounds[3])/2;
const project=(lon,lat)=>[(lon-originLon)*scaleX,(originLat-lat)*111320];
const profile=id=>buildings.find(b=>b.id===id);
const lift = 2.5;
const layerKinds = ['alarm','fault','current','last'];
const layerColors = {alarm:'#fa776b',fault:'#baa4ff',current:'#5ee4c2',last:'#ffd17d'};

export function startDigitalTwin(host, onTower, onFloor, onError, onMask=(_id)=>{}) {
  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#102129');
  scene.fog=new THREE.FogExp2('#102129',.00046);
  const camera=new THREE.PerspectiveCamera(44,1,1,10000);
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  const canvas=renderer.domElement;
  canvas.setAttribute('aria-label','Interactive 3D Futian map');
  canvas.tabIndex=0;
  host.append(canvas);
  const controls=new OrbitControls(camera,canvas);
  controls.minDistance=60;
  controls.maxDistance=5550;
  controls.maxPolarAngle=Math.PI*.475;
  controls.enableDamping=true;
  controls.dampingFactor=.12;
  controls.zoomToCursor=true;

  scene.add(new THREE.HemisphereLight('#d2edfa','#547680',2.05));
  const key=new THREE.DirectionalLight('#d5f1fd',2.2);
  key.position.set(-600,1200,750);
  scene.add(key);
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(3300,3570),new THREE.MeshStandardMaterial({color:'#142d37',roughness:1}));
  ground.rotation.x=-Math.PI/2;ground.position.y=-1;
  scene.add(ground);
  const grid=new THREE.GridHelper(3400,34,'#426675','#2b4a57');
  scene.add(grid);
  const axes=new THREE.GridHelper(10000,20,'#284753','#1d3945');
  axes.position.y=-2;scene.add(axes);
  const mapLayer=new THREE.Group();
  scene.add(mapLayer);
  const groundMat=new THREE.MeshStandardMaterial({color:'#45646d',roughness:.85});
  const towerGroup=new THREE.Group();
  const floors=[];
  const clickable=[];
  const maskGroup=new THREE.Group();scene.add(maskGroup);
  const maskMeshes=new Map();
  scene.add(towerGroup);
  let chosenFloor=null;
  let state={candidates:[],floors:[],likely:null,last:false,fix:null};

  function floorTag(label) {
    const image=document.createElement('canvas');
    image.width=144;image.height=52;
    const ctx=image.getContext('2d');
    ctx.fillStyle='#12242d';
    ctx.fillRect(0,0,image.width,image.height);
    ctx.lineWidth=4;ctx.strokeStyle='#adcbcf';ctx.strokeRect(2,2,image.width-4,image.height-4);
    ctx.fillStyle='#eef8f7';ctx.font='600 24px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText('FLOOR '+label,72,25);
    const texture=new THREE.CanvasTexture(image);
    texture.colorSpace=THREE.SRGBColorSpace;
    const tag=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,depthTest:false}));
    tag.scale.set(24,8.65,1);
    tag.renderOrder=2;
    tag.visible=false;
    return tag;
  }

  function makeFloor(building,floor,index) {
    const h=(building.floors[index+1]?.height??(floor.height+3.2))-floor.height;
    const [x,z]=project(building.lon,building.lat);
    const width=building.halfLon*scaleX*2, depth=building.halfLat*111320*2;
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(width,h*lift*.79,depth),new THREE.MeshStandardMaterial({
      color:'#415a68',emissive:'#000000',metalness:.15,roughness:.43,transparent:true,opacity:.94,
    }));
    mesh.position.set(x,(floor.height+h*.43)*lift,z);
    mesh.userData={tower:building.id,floor:floor.label};
    const edges=new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry),new THREE.LineBasicMaterial({color:'#71939c',transparent:true,opacity:.68}));
    mesh.add(edges);
    const bands = layerKinds.map((kind,index)=>{
      const material=new THREE.MeshBasicMaterial({color:layerColors[kind]});
      const band=new THREE.Mesh(new THREE.BoxGeometry(width*.22,h*lift*.38,depth*1.04),material);
      band.position.x=(index-1.5)*width*.24;
      band.visible=false;
      mesh.add(band);
      return band;
    });
    mesh.userData.bands=bands;
    const tag=floorTag(floor.label);
    tag.position.set(x+width*.64,mesh.position.y,z+depth*.55);
    mesh.userData.tag=tag;
    towerGroup.add(tag);
    floors.push(mesh);clickable.push(mesh);towerGroup.add(mesh);
  }
  for(const b of buildings)b.floors.forEach((floor,index)=>makeFloor(b,floor,index));

  const fixDot=new THREE.Mesh(new THREE.SphereGeometry(5,16,10),new THREE.MeshBasicMaterial({color:'#54e3ce'}));
  const uncertainty=new THREE.Mesh(new THREE.RingGeometry(.975,1,72),new THREE.MeshBasicMaterial({color:'#54e3ce',side:THREE.DoubleSide,transparent:true,opacity:.8}));
  uncertainty.rotation.x=-Math.PI/2;
  const fill=new THREE.Mesh(new THREE.CircleGeometry(1,72),new THREE.MeshBasicMaterial({color:'#54e3ce',side:THREE.DoubleSide,transparent:true,opacity:.15,depthWrite:false}));
  fill.rotation.x=-Math.PI/2;
  scene.add(fixDot,uncertainty,fill);

  const routeGeometry=new THREE.BufferGeometry();
  const breadcrumb=new THREE.LineSegments(routeGeometry,new THREE.LineBasicMaterial({color:'#6bc7c4',transparent:true,opacity:.7}));
  scene.add(breadcrumb);

  function drawState() {
    const old=state.last;
    const markers=state.markers??[];
    for(const [id,mesh] of maskMeshes)if(!markers.some(m=>m.id===id)){
      maskGroup.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();maskMeshes.delete(id);
    }
    const laneCounts=new Map();
    for(const marker of markers){
      const b=profile(marker.tower),floor=b?.floors.find(f=>f.label===marker.floor);if(!b||!floor)continue;
      const laneKey=marker.tower+':'+marker.floor,lane=laneCounts.get(laneKey)??0;laneCounts.set(laneKey,lane+1);
      let mesh=maskMeshes.get(marker.id);
      if(!mesh){mesh=new THREE.Mesh(new THREE.SphereGeometry(2.1,12,8),new THREE.MeshBasicMaterial({depthTest:false}));
        mesh.userData.device_id=marker.id;mesh.renderOrder=5;maskMeshes.set(marker.id,mesh);maskGroup.add(mesh);}
      const [x,z]=project(b.lon,b.lat);
      mesh.position.set(x-18+(lane%7)*6,(floor.height+1.5)*lift,z+28+Math.floor(lane/7)*6);
      mesh.material.color.set(marker.selected?'#ffffff':({sos:'#ff6d67',conflict:'#c3a2ff',last:'#ffd17d',exit:'#8ce69a',current:'#5ee4c2'})[marker.status]);
      mesh.scale.setScalar(marker.selected?1.6:1);
    }
    for(const mesh of floors) {
      const build=state.candidates.includes(mesh.userData.tower);
      const floor=build&&state.floors.includes(mesh.userData.floor);
      const likely=floor&&state.likely===mesh.userData.floor;
      const inspected=chosenFloor?.tower===mesh.userData.tower&&chosenFloor?.floor===mesh.userData.floor;
      const active = new Set((state.layers??[]).filter(layer=>layer.tower===mesh.userData.tower&&layer.floors.includes(mesh.userData.floor)).map(layer=>layer.kind));
      mesh.userData.bands.forEach((band,i)=>{band.visible=active.has(layerKinds[i]);});
      mesh.userData.tag.visible=Boolean(state.layers?.length&&(active.has('alarm')||active.has('fault')||floor||inspected));
      const color=inspected?'#eefafa':likely?'#ff9e50':floor&&old?'#bd9049':floor?'#50d1b7':build?'#526f80':'#3a5159';
      mesh.material.color.set(color);
      mesh.material.emissive.set(likely?'#71340f':floor?'#14443e':'#000000');
      mesh.material.opacity=inspected||floor ? 1 : build ? .88 : .75;
      mesh.children[0].material.color.set(inspected?'#fff':floor?'#97fff0':'#6f9aa4');
    }
    fixDot.visible=uncertainty.visible=fill.visible=!!state.fix;
    if(state.fix){
      const [x,z]=project(state.fix.lon,state.fix.lat);
      fixDot.position.set(x,7,z);
      uncertainty.position.set(x,3,z);fill.position.copy(uncertainty.position);
      uncertainty.scale.setScalar(state.fix.horizontal);
      fill.scale.setScalar(state.fix.horizontal);
      for(const mesh of [fixDot,uncertainty,fill])mesh.material.color.set(old?'#ffb77b':'#54e3ce');
      uncertainty.material.opacity=old?.5:.9;
    }
  }
  drawState();

  const home=new THREE.Vector3(0,0,0);
  function cameraFocus(id) {
    const b=profile(id);
    if(!b){
      controls.target.copy(home);
      camera.position.set(625,810,1150);
    }else{
      const [x,z]=project(b.lon,b.lat);
      controls.target.set(x,42,z);
      camera.position.set(x+110,120,z+150);
    }
    controls.update();
  }
  cameraFocus(null);

  const observer=new ResizeObserver(()=>{
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h)return;
    renderer.setSize(w,h,false);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
  });
  observer.observe(host);
  const pointer=new THREE.Vector2();
  const ray=new THREE.Raycaster();
  let down;
  function identify(event){
    if (!down || Math.hypot(event.clientX-down.x,event.clientY-down.y)>5 || event.button!==0)return;
    const box=canvas.getBoundingClientRect();
    pointer.set(2*(event.clientX-box.left)/box.width-1,1-2*(event.clientY-box.top)/box.height);
    ray.setFromCamera(pointer,camera);
    const maskHit=ray.intersectObjects([...maskMeshes.values()],false)[0];
    if(maskHit){onMask(maskHit.object.userData.device_id);return;}
    const hit=ray.intersectObjects(clickable,false)[0];
    if(hit){
      const {tower,floor}=hit.object.userData;
      chosenFloor={tower,floor};
      drawState();
      onTower(tower);
      onFloor(tower,floor);
    }
  }
  function startPointer(event){down={x:event.clientX,y:event.clientY};}
  function keyMove(event){
    const direction={w:[0,-1],a:[-1,0],s:[0,1],d:[1,0],ArrowUp:[0,-1],ArrowLeft:[-1,0],ArrowDown:[0,1],ArrowRight:[1,0]}[event.key];
    if(!direction)return;
    event.preventDefault();
    const speed=Math.max(5,controls.getDistance()*.045);
    const delta=new THREE.Vector3(direction[0]*speed,0,direction[1]*speed);
    controls.target.add(delta);camera.position.add(delta);
    controls.update();
  }
  canvas.addEventListener('pointerdown',startPointer);
  canvas.addEventListener('pointerup',identify);
  canvas.addEventListener('keydown',keyMove);
  const abort=new AbortController();
  fetch('/shenzhen/futian-footprints.geojson',{signal:abort.signal}).then(async response=>{
    if(!response.ok)throw new Error('Footprint request failed');
    return response.json();
  }).then(collection=>{
    if(abort.signal.aborted)return;
    const parts=[];
    for(const feature of collection.features){
      const [ring,...holes]=feature.geometry.coordinates;
      const points=r=>r.map(([lon,lat])=>{const [x,z]=project(lon,lat);return new THREE.Vector2(x,-z);});
      const outline=points(ring);
      if(outline.length<4)continue;
      const shape=new THREE.Shape(outline);
      for(const hole of holes)if(hole.length>=4)shape.holes.push(new THREE.Path(points(hole)));
      const area=Math.abs(THREE.ShapeUtils.area(outline));
      const height=Math.min(38,Math.max(7,Math.sqrt(area)*.27));
      const geometry=new THREE.ExtrudeGeometry(shape,{depth:height,bevelEnabled:false});
      geometry.rotateX(-Math.PI/2);
      const colors=new Float32Array(geometry.attributes.position.count*3);
      const tint=new THREE.Color().setHSL(.54+(parts.length%5)*.018,.18+(parts.length%3)*.04,.37+(parts.length%8)*.028);
      for(let i=0;i<colors.length;i+=3)tint.toArray(colors,i);
      geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
      parts.push(geometry);
    }
    const merged=mergeGeometries(parts,false);
    for(const part of parts)part.dispose();
    if(!merged)throw new Error('Footprint geometry unavailable');
    groundMat.color.set('#b6d9e0');groundMat.vertexColors=true;groundMat.needsUpdate=true;
    mapLayer.add(new THREE.Mesh(merged,groundMat));
  }).catch(error=>{if(!abort.signal.aborted)onError(error);});
  let frame;
  function draw(){
    controls.update();
    renderer.render(scene,camera);
    frame=requestAnimationFrame(draw);
  }
  draw();

  return {
    focus:cameraFocus,
    inspect(tower,floor){chosenFloor=floor?{tower,floor}:null;drawState();},
    update(next){
      const previous=state.track;
      state=next;
      if (previous===next.track || (!previous?.length && !next.track?.length)) {
        drawState();
        return;
      }
      const points=(next.track??[]).flatMap((fix,index,track)=>{
        const prev=track[index-1];
        if(!fix||!prev)return [];
        return [prev,fix].map(({lon,lat})=>{
          const [x,z]=project(lon,lat);
          return new THREE.Vector3(x,4,z);
        });
      });
      breadcrumb.geometry.dispose();
      breadcrumb.geometry=new THREE.BufferGeometry().setFromPoints(points);
      drawState();
    },
    dispose(){
      abort.abort();
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener('pointerdown',startPointer);
      canvas.removeEventListener('pointerup',identify);
      canvas.removeEventListener('keydown',keyMove);
      controls.dispose();
      scene.traverse(object=>{
        object.geometry?.dispose();
        object.material?.map?.dispose();
        object.material?.dispose();
      });
      groundMat.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
