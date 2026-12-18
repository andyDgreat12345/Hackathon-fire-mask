import {publicAsset} from './public-asset.mjs';
import assets from './data/futian-drawing-assets.json' with {type:'json'};

const rasterRoot=publicAsset('/models/futian-plans/');
const byFile=new Map(assets.map(a=>[a.file,a]));
const library='xiangmi-science-library';
const complex='xiangmi-wedding-complex-ground';
const museum='osm-456331569', convention='osm-146862823';
const sources=[
 {id:'osm-1431519033',slug:'lianhuashan-exhibition-center',name:'Lianhuashan Park Exhibition Center'},
 {id:'osm-1343494466',slug:library,name:'Xiangmi Park Science Library'},
 {id:'osm-1343614310',slug:'xiangmi-chinese-hall',name:'Xiangmi Park Chinese Wedding Hall'},
 {id:'osm-1343614311',slug:'xiangmi-western-hall',name:'Xiangmi Park Western Wedding Hall'},
 {id:museum,slug:'museum',name:'Museum of Contemporary Art & Planning Exhibition'},
 {id:convention,slug:'convention-center',name:'Shenzhen Convention & Exhibition Center'}
];
function image(key){
 const a=byFile.get(key+'.webp');
 return {image:rasterRoot+a.file,width:a.width,height:a.height,source:a.source,credit:a.credit};
}
function schematic(key,label,index){
 const sheet=image(key);
 return {...sheet,floor:label,rect:[0,0,sheet.width,sheet.height],schematic:true,displayIndex:index};
}
function sheet(key,label){return {...image(key),label};}
export const publishedModels=sources.map(model=>{
 const {id,slug}=model;
 if(id===museum)return {...model,layers:[],sheets:[sheet('mocape-plus-10m','Design elevation +10 m'),sheet('mocape-plus-30m','Design elevation +30 m')]};
 if(id===convention)return {...model,layers:[],sheets:[sheet('convention-center-2f','2F venue plan')]};
 if(slug===library){
  const views=['upper-left','upper-right','lower-left','lower-right'];
  return {...model,layers:views.map((v,i)=>schematic(slug+'-'+v,'Sheet view · '+v.replace('-',' '),i)),sheets:[sheet(slug,'Complete four-view sheet')]};
 }
 const hall=slug.endsWith('-hall');
 return {...model,layers:[schematic(slug+'-detail',hall?'Ceremony hall plan':'Exhibition center plan',0)],
  sheets:[sheet(slug,hall?'Hall floor plan':'Exhibition center floor plan'),...(hall?[sheet(complex,'Shared courtyard and both halls')]:[])]};
});
export const publishedModelById=new Map(publishedModels.map(m=>[m.id,m]));

// Drawing display only. Keep rectangular sheets undistorted and rotate the
// presentation with the outline. Screen-space layout never enters floor inference.
export function referenceSheetFrame(layer,ring){
 const pts=ring.slice(1).map((p,i)=>[p[0]-ring[i][0],p[1]-ring[i][1]]);
 const edge=pts.reduce((a,b)=>Math.hypot(...a)>=Math.hypot(...b)?a:b);
 const length=Math.hypot(...edge)||1;
 let along=[edge[0]/length,edge[1]/length];
 if(along[0]<0)along=along.map(v=>-v);
 let across=[-along[1],along[0]];
 const dot=(p,v)=>p[0]*v[0]+p[1]*v[1];
 const range=v=>{const ns=ring.map(p=>dot(p,v));return [Math.min(...ns),Math.max(...ns)];};
 let [left,right]=range(along),[top,bottom]=range(across);
 if((right-left>bottom-top)!==(layer.width>layer.height)){
  [along,across]=[across,along.map(v=>-v)];[left,right]=range(along);[top,bottom]=range(across);
 }
 if(across[1]<0){along=along.map(v=>-v);across=across.map(v=>-v);[left,right]=range(along);[top,bottom]=range(across);}
 const scale=Math.min((right-left)/layer.width,(bottom-top)/layer.height);
 return (px,py)=>{
  const u=(right+left)/2+(px-layer.width/2)*scale,v=(bottom+top)/2+(py-layer.height/2)*scale;
  return [along[0]*u+across[0]*v,along[1]*u+across[1]*v];
 };
}
