import {Raycaster,Vector3} from 'three';

// Keep a small pool of labels near the view centre. Reuse DOM nodes while orbiting.
export function createRoofLabels(host, records, project, meshes) {
 const layer=document.createElement('div');
 layer.className='fp-roof-labels';
 layer.setAttribute('aria-hidden','true');
 host.append(layer);
 const pool=Array.from({length:10},()=>{
  const label=document.createElement('span'); layer.append(label); return label;
 });
 const candidates=records.filter(b=>b.center&&b.height_m).map(b=>{
  const [x,z]=project(b.center);
  let caption='? storeys';
  if(b.plan_scope_review||b.floor_status==='conflict') caption='Review floors';
  else if(b.levels) caption=b.levels+' storeys';
  else if(b.planning_prediction?.state==='experimental') caption='AI ≈ '+b.planning_prediction.estimated_storeys;
  return {position:new Vector3(x,b.height_m+2,z),caption,id:b.id};
 });
 const screen=new Vector3(), direction=new Vector3(), ray=new Raycaster();
 let lastUpdate=-Infinity;
 return function draw(camera, selected, now, hideSelected=false) {
  if(now-lastUpdate<180)return;
  lastUpdate=now;
  if(camera.position.y>2200){pool.forEach(node=>{node.hidden=true;});return;}
  const width=host.clientWidth,height=host.clientHeight,visible=[];
  for(const item of candidates){
   if(hideSelected&&item.id===selected)continue;
   screen.copy(item.position).project(camera);
   if(Math.abs(screen.x)>.88||Math.abs(screen.y)>.88||Math.abs(screen.z)>1)continue;
   const x=(screen.x+1)*width/2,y=(1-screen.y)*height/2;
   if(x<260&&y<110)continue;
   visible.push({x,y,position:item.position,id:item.id,caption:item.caption,rank:item.id===selected?-1:screen.x**2+screen.y**2});
  }
  visible.sort((a,b)=>a.rank-b.rank);
  const shown=[];
  for(const point of visible.slice(0,40)){
   if(shown.some(other=>Math.abs(point.x-other.x)<94&&Math.abs(point.y-other.y)<32))continue;
   // Hide labels of buildings behind a nearer facade.
   direction.subVectors(point.position,camera.position);
   ray.far=direction.length()-.4;
   ray.set(camera.position,direction.normalize());
   if(ray.intersectObjects(meshes,false).length)continue;
   shown.push(point);
   if(shown.length===pool.length)break;
  }
  pool.forEach((node,i)=>{
   const point=shown[i];node.hidden=!point;
   if(point){node.style.left=point.x+'px';node.style.top=point.y+'px';node.textContent=point.caption;}
  });
 };
}
