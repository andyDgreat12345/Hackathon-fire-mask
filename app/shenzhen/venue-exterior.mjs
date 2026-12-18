// Architect gmp gives the A-frame pitch and congress block dimensions. Roof curvature,
// glazing patterns and local footprint registration are illustrative.
import * as THREE from 'three';
export function exhibitionExterior(ring) {
 const edges=ring.slice(1).map(([x,z],i)=>[x-ring[i][0],z-ring[i][1]]).filter(([x,z])=>Math.abs(x)>Math.abs(z));
 const [dx,dz]=edges.sort((a,b)=>Math.hypot(...b)-Math.hypot(...a))[0];
 const angle=Math.atan(dz/dx),c=Math.cos(angle),s=Math.sin(angle);
 const coords=ring.map(([x,z])=>[x*c+z*s,-x*s+z*c]);
 const xs=coords.map(p=>p[0]),zs=coords.map(p=>p[1]);
 const cx=(Math.min(...xs)+Math.max(...xs))/2,cz=(Math.min(...zs)+Math.max(...zs))/2;
 const point=(x,y,z)=>[(cx+x)*c-(cz+z)*s,y,(cx+x)*s+(cz+z)*c];
 const positions=[],colors=[];
 function quad(a,b,c,d,tint){const col=new THREE.Color(tint);for(const p of [a,b,c,a,c,d]){positions.push(...point(...p));colors.push(col.r,col.g,col.b);}}
 function roof(z){return 16+19*(1-(z/141)**2);}
 // The north forecourt cuts into the hall wings at the centre of the public footprint.
 for(let x=-270;x<270;x+=7.5){
  const forecourt=Math.abs(x+3.75)<60,lo=forecourt?-52:-141;
  const zBands=[lo,...[-117,-94,-70,-47,-23,0,23,47,70,94,117].filter(z=>z>lo),141];
  for(let i=1;i<zBands.length;i++){
   const a=zBands[i-1],b=zBands[i];
   quad([x,roof(a),a],[x+7.5,roof(a),a],[x+7.5,roof(b),b],[x,roof(b),b],Math.round((x+270)/7.5)%4===1?'#81b2bf':'#bcced2');
  }
  for(const z of [lo,141])quad([x,0,z],[x+7.5,0,z],[x+7.5,roof(z),z],[x,roof(z),z],Math.round(x/7.5)%2?'#52808a':'#709aa3');
 }
 for(const x of [-270,270])for(let i=0;i<16;i++){
  const a=-141+i*282/16,b=a+282/16;
  quad([x,0,a],[x,0,b],[x,roof(b),b],[x,roof(a),a],i%2?'#577e8c':'#79a3ad');
 }
 // Raised central congress volume and the architect's repeated steel frames.
 const crown=z=>55+5*(1-(z/30)**2);
 for(let z=-30;z<30;z+=5){
  quad([-180,crown(z),z],[180,crown(z),z],[180,crown(z+5),z+5],[-180,crown(z+5),z+5],'#d7e4e7');
  for(const x of [-180,180])quad([x,37,z],[x,37,z+5],[x,crown(z+5),z+5],[x,crown(z),z],'#84abb6');
 }
 for(const z of [-30,30])for(let x=-180;x<180;x+=7.5){
  quad([x,37,z],[x+7.5,37,z],[x+7.5,55,z],[x,55,z],x%30===0?'#537785':'#88b2ba');
 }
 for(let x=-240;x<=240;x+=30)for(const sign of [-1,1]){
  const hi=Math.abs(x)<=180?57:48;
  quad([x-1.4,26,sign*40],[x+1.4,26,sign*40],[x+1.4,hi,sign*10],[x-1.4,hi,sign*10],'#cce8e9');
 }
 const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.computeVertexNormals();
 return new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.72}));
}
