import * as THREE from 'three';
import survey from '../../public/models/escape/szcec-hall-3.json' with {type:'json'};
import {venuePoint} from '../../lib/operations/convention-escape.mjs';

const point=([x,y],z)=>{const [a,b]=venuePoint([x,y]);return [a,z,-b];};
function plate(ring,color,y){
 const top=new THREE.Shape();
 ring.forEach((p,i)=>{const [x,,z]=point(p,0);if(i)top.lineTo(x,-z);else top.moveTo(x,-z);});
 const geometry=new THREE.ShapeGeometry(top).rotateX(-Math.PI/2);
 const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color,side:THREE.DoubleSide}));
 mesh.position.y=y;
 return mesh;
}
function rectangle([a,b,c,d]){
 return [[a,b],[c,b],[c,d],[a,d],[a,b]];
}
export function venueArchitecture(){
 const scene=new THREE.Group();
 scene.add(plate(rectangle(survey.display.crop),'#34525c',-.12));
 for(const room of survey.rooms){
  scene.add(plate(room.polygon,room.id===1?'#a7b6ab':'#557b74',0));
 }
 // Use directly traced wall segments. Keep the model open above eye level
 // so the simulation route can be seen while orbiting.
 const walls=new THREE.MeshStandardMaterial({color:'#d9e3d7'});
 const doorway=new THREE.MeshStandardMaterial({color:'#f8d387'});
 function build(a,b,height,thickness,material){
  const [x,,z]=point(a,0),[u,,v]=point(b,0);
  const length=Math.hypot(u-x,v-z);
  const wall=new THREE.Mesh(new THREE.BoxGeometry(length,height,thickness),material);
  wall.position.set((x+u)/2,height/2,(z+v)/2);
  wall.rotation.y=-Math.atan2(v-z,u-x);
  scene.add(wall);
 }
 for(const [a,b] of survey.wallSegments)build(a,b,5.8,.46,walls);
 for(const p of survey.projections){
  scene.add(plate(rectangle(p),'#7d9290',.02));
  const [a,b,c,d]=p;
  for(const [from,to] of [[[a,b],[c,b]],[[a,b],[a,d]],[[c,b],[c,d]]])build(from,to,2,.32,walls);
 }
 for(const [a,b] of [[[482,1257],[482,1289]],[[556,901],[595,901]]])build(a,b,.12,1.12,doorway);
 return scene;
}
