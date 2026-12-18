import * as THREE from 'three';
import {sheetFrame} from '../../lib/operations/cutaway-levels.mjs';
import {mapDivisions} from '../../lib/operations/map-floors.mjs';
function perimeter(ring,y){return ring.slice(1).flatMap((p,i)=>[ring[i][0],y,ring[i][1],p[0],y,p[1]]);}
function lines(parent,points,color,opacity=1){
 if(!points.length)return;
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
 parent.add(new THREE.LineSegments(g,new THREE.LineBasicMaterial({color,transparent:opacity<1,opacity,depthWrite:false})));
}
function slab(loops,world,uv,y,material){
 const outer=loops[0],holes=loops.slice(1);
 const points=loops.flat(),coords=[],uvs=[];
 const vectors=loop=>loop.map(p=>new THREE.Vector2(...p));
 for(const face of THREE.ShapeUtils.triangulateShape(vectors(outer),holes.map(vectors))){
  for(const i of face){const p=points[i],[x,z]=world(...p);coords.push(x,y,z);if(uv)uvs.push(...uv(...p));}
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
 if(uv)g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
 return new THREE.Mesh(g,material);
}
// Triangulation removes repeated closure points. Remove them here too so UV indices
// after a polygon hole stay aligned with the corresponding source position.
const open=loop=>loop.length>1&&loop[0][0]===loop.at(-1)[0]&&loop[0][1]===loop.at(-1)[1]?loop.slice(0,-1):loop;
export function createCutaway(scene,renderer,onTextureState){
 const root=new THREE.Group();scene.add(root);const textures=new Map();const surfaces=[];
 function clear(){surfaces.length=0;root.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});root.clear();}
 function texture(url){
  if(!textures.has(url)){
   const item={state:'loading',texture:null};
   item.texture=new THREE.TextureLoader().load(url,()=>{item.state='ready';onTextureState(url,'ready');},undefined,()=>{item.state='failed';onTextureState(url,'failed');});
   item.texture.colorSpace=THREE.SRGBColorSpace;item.texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
   textures.set(url,item);
  }
  return textures.get(url);
 }
 function show(building,rings,levels,index,plan,spread){
  clear();if(!building||!rings)return;
  const source=Boolean(levels[index]?.image);
  const coords=rings.flat(),xs=coords.map(p=>p[0]),zs=coords.map(p=>p[1]),width=Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...zs)-Math.min(...zs));
  // Provide separation for unregistered views without assigning real elevations.
  const drawY=level=>level?.schematic?level.displayIndex*width*.105+(width*.025):(level?.elevationM??0);
  const diagramTop=levels[index]?.schematic?width*(.12+.105*(levels.length-1)):0;
  const height=Math.max(1,building.height_m??0,diagramTop,...levels.map(drawY));
  const gap=spread&&source?width*.085:0,shellTop=height+gap*Math.max(0,levels.length-1);
  const selectionY=drawY(levels[index])+gap*Math.max(0,index);
  if(!plan){
   const outline=[],panels=[];
   for(const ring of rings){
    outline.push(...perimeter(ring,0),...perimeter(ring,shellTop));
    ring.slice(1).forEach(([x,z],i)=>{
     const [px,pz]=ring[i];panels.push(px,0,pz,x,0,z,x,shellTop,z,px,0,pz,x,shellTop,z,px,shellTop,pz);
     if(Math.hypot(x-px,z-pz)>width*.08)outline.push(x,0,z,x,shellTop,z);
    });
   }
   const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(panels,3));
   root.add(new THREE.Mesh(g,new THREE.MeshBasicMaterial({color:'#83e3e5',transparent:true,opacity:.105,side:THREE.DoubleSide,depthWrite:false})));
   lines(root,outline,'#a1e9ec',.88);
   if(!levels.length){
    const guide=mapDivisions(building);
    if(guide)for(const ring of rings)lines(root,guide.heights.flatMap(y=>perimeter(ring,y)),'#548797',.46);
   }
  }
  for(let n=0;n<levels.length;n++){
   const level=levels[n],active=n===index;
   if(plan&&!active||!plan&&n>index)continue;
   const y=drawY(level)+n*gap+.18;
   if(!level.image){
    if(!plan)for(const ring of rings)lines(root,perimeter(ring,y),active?'#c0fff1':'#5dc6cb',active?1:.55);
    if(active)root.add(slab(rings.map(open),(x,z)=>[x,z],null,y,new THREE.MeshBasicMaterial({color:'#63d3cc',transparent:true,opacity:.33,side:THREE.DoubleSide,depthWrite:false})));
    continue;
   }
   const frame=sheetFrame(building.id,level,rings[0]),uv=(x,y)=>[x/level.width,1-y/level.height];
   const [l,t,r,b]=level.rect;
   const polys=level.surface?.length?level.surface:level.outlines?.length?level.outlines:[[[l,t],[r,t],[r,b],[l,b]]];
   const entry=texture(level.image);
   for(const loop of polys){
    const g=slab([open(loop)],frame,uv,y,new THREE.MeshBasicMaterial({map:entry.texture,side:THREE.DoubleSide,transparent:true,alphaTest:.12,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1}));
    g.userData.levelIndex=n;root.add(g);surfaces.push(g);
   }
   const partitions=[];
   for(const wall of level.walls??[]){
    const mapped=wall.map(p=>frame(...p)),top=y+Math.min(2.8,width*.018);
    mapped.slice(1).forEach(([x,z],i)=>{
     const [px,pz]=mapped[i];partitions.push(px,y,pz,x,y,z,x,top,z,px,y,pz,x,top,z,px,top,pz);
    });lines(root,perimeter(mapped,top),'#133e4e');
   }
   if(partitions.length){
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(partitions,3));
    root.add(new THREE.Mesh(g,new THREE.MeshBasicMaterial({color:'#569396',side:THREE.DoubleSide})));
   }
  }
  return {y:selectionY,top:shellTop,source};
 }
 return {show,clear,pick(ray){return ray.intersectObjects(surfaces,false)[0];},dispose(){clear();for(const item of textures.values())item.texture.dispose();scene.remove(root);}};
}
