import * as THREE from 'three';
import {planContainment} from '../../../lib/operations/plan-containment.mjs';

const maxPuffs=1500;
const noiseSeed=key=>{
 let value=2166136261;
 for(const char of key)value=Math.imul(value^char.charCodeAt(0),16777619);
 return (value>>>0)/4294967296;
};

const vertexShader=`
 uniform float clock;
 attribute vec3 anchor;
 attribute vec4 puff;
 attribute float maskEvidence;
 varying vec2 smokeUv;
 varying float seed;
 varying float opacity;
 varying float evidence;

 void main() {
  seed = puff.w;
  float phase = 6.2831853 * seed;
  float lift = fract(seed + clock * (0.085 + seed * 0.045));
  vec3 drift = vec3(
   sin(clock * 0.66 + phase) * puff.x * 0.09,
   (lift - 0.35) * puff.y * 0.47,
   cos(clock * 0.54 + phase * 2.0) * puff.x * 0.085
  );
  vec4 center = modelViewMatrix * vec4(anchor + drift, 1.0);
  float roll = 0.30 * sin(phase + clock * 0.32);
  mat2 rotation = mat2(cos(roll), -sin(roll), sin(roll), cos(roll));
  center.xy += rotation * position.xy * puff.xy * mix(0.86, 1.16, lift);
  gl_Position = projectionMatrix * center;
  smokeUv = uv;
  opacity = puff.z * (0.58 + 0.42 * sin(3.14159 * lift));
  evidence = maskEvidence;
 }
`;

const fragmentShader=`
 uniform float clock;
 uniform vec3 forecastTint;
 uniform vec3 maskTint;
 varying vec2 smokeUv;
 varying float seed;
 varying float opacity;
 varying float evidence;

 float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
 }
 float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
 }
 void main() {
  vec2 uv = (smokeUv - 0.5) * 2.0;
  vec2 flow = uv * 2.55 + vec2(seed * 27.0 + clock * 0.09, seed * 16.0 - clock * 0.18);
  float coarse = noise(flow);
  float detail = noise(flow * 2.2 + coarse * 1.65);
  float grain = 0.68 * coarse + 0.32 * detail;
  float edge = length(uv) + (0.5 - grain) * 0.48;
  float envelope = 1.0 - smoothstep(0.22, 0.98, edge);
  float alpha = opacity * envelope * mix(0.35, 1.0, grain);
  if (alpha < 0.012) discard;
  vec3 tint = mix(forecastTint, maskTint, evidence);
  gl_FragColor = vec4(tint * (0.67 + 0.34 * grain + 0.12 * uv.y), alpha);
  #include <colorspace_fragment>
 }
`;

export function createSmokeVolume(){
 const plane=new THREE.PlaneGeometry(1,1);
 const geometry=new THREE.InstancedBufferGeometry();
 geometry.setIndex(plane.index);
 geometry.setAttribute('position',plane.attributes.position);
 geometry.setAttribute('uv',plane.attributes.uv);
 const anchors=new THREE.InstancedBufferAttribute(new Float32Array(maxPuffs*3),3);
 const parameters=new THREE.InstancedBufferAttribute(new Float32Array(maxPuffs*4),4);
 const sources=new THREE.InstancedBufferAttribute(new Float32Array(maxPuffs),1);
 for(const attribute of [anchors,parameters,sources])attribute.setUsage(THREE.DynamicDrawUsage);
 geometry.setAttribute('anchor',anchors);
 geometry.setAttribute('puff',parameters);
 geometry.setAttribute('maskEvidence',sources);
 geometry.instanceCount=0;
 const material=new THREE.ShaderMaterial({
  vertexShader,fragmentShader,transparent:true,depthWrite:false,
  uniforms:{clock:{value:0},forecastTint:{value:new THREE.Color('#c7bfdf')},maskTint:{value:new THREE.Color('#e2bd89')}},
 });
 const mesh=new THREE.Mesh(geometry,material);
 mesh.frustumCulled=false;
 mesh.renderOrder=5;
 mesh.visible=false;
 const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
 const started=performance.now();
 return {
  mesh,
  update(puffs){
   const count=Math.min(puffs.length,maxPuffs);
   for(let i=0;i<count;i++){
    const {position,width,height,opacity,seed,source}=puffs[i];
    anchors.setXYZ(i,position.x,position.y,position.z);
    parameters.setXYZW(i,width,height,opacity,seed);
    sources.setX(i,source==='mask'?1:0);
   }
   for(const attribute of [anchors,parameters,sources]){
    attribute.clearUpdateRanges();
    if(count)attribute.addUpdateRange(0,count*attribute.itemSize);
    attribute.needsUpdate=!!count;
   }
   geometry.instanceCount=count;
   mesh.visible=count>0;
   return count;
  },
  animate(now){
   material.uniforms.clock.value=reducedMotion.matches?0:(now-started)/1000;
  },
 };
}

export function roomSmokePuffs(puffs,room,height,toScene){
 const xs=room.polygon.map(point=>point[0]),ys=room.polygon.map(point=>point[1]);
 const left=Math.min(...xs),top=Math.min(...ys);
 const width=Math.max(...xs)-left,depth=Math.max(...ys)-top;
 const columns=Math.max(1,Math.min(8,Math.ceil(width/88)));
 const rows=Math.max(1,Math.min(5,Math.ceil(depth/87)));
 for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
  const seed=noiseSeed(room.id+'/'+row+'/'+column);
  const point=[left+(column+.34+.31*seed)*width/columns,top+(row+.35+.30*(1-seed))*depth/rows];
  if(!planContainment([room.polygon],...point).inside)continue;
  const size=Math.min(11,Math.max(2.8,width/columns*.052));
  puffs.push({position:toScene(point,height+1.8+seed*1.6),width:size*(1.4+.4*seed),
   height:Math.min(4.7,size*.85),opacity:.58,seed,source:room.source});
 }
}

export function stairSmokePuffs(puffs,path,source,id){
 for(const [index,end] of path.slice(1).entries()){
  const start=path[index];
  const length=start.distanceTo(end);
  if(!length)continue;
  const steps=Math.ceil(length/1.1);
  for(let step=0;step<steps;step++){
   const seed=noiseSeed(id+'/'+index+'/'+step);
   const position=start.clone().lerp(end,(step+.47)/steps);
   position.y+=.75+seed*.48;
   puffs.push({position,width:3.5+seed*1.0,height:2.5+seed*.7,opacity:.64,seed,source});
  }
 }
}

export function hallwaySmokePuffs(puffs,cells,toScene){
 const jump=Math.max(1,Math.ceil(cells.length/Math.max(1,maxPuffs-puffs.length)));
 for(let i=0;i<cells.length;i+=jump){
  const cell=cells[i],seed=noiseSeed(cell.id);
  const position=toScene(cell,1.42+seed*1.5);
  position.x+=(seed-.5)*1.08;
  position.z+=(.5-seed)*.68;
  puffs.push({position,width:5.5+seed*2.5,height:2.7+seed*1.45,opacity:.52,seed,source:cell.source});
 }
}
