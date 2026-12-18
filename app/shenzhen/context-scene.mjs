import * as THREE from 'three';
import {contextControls,contextStyles} from '../../lib/operations/map-context.mjs';

function surface(vertices,color){
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  return new THREE.Mesh(geo,new THREE.MeshBasicMaterial({color,side:THREE.DoubleSide}));
}

function polygonTriangles(polygons,vertices,y){
  for(const polygon of polygons){
    const rings=polygon.map(r=>r.slice(0,-1).map(p=>new THREE.Vector2(...p)));
    const points=rings.flat();
    for(const face of THREE.ShapeUtils.triangulateShape(rings[0],rings.slice(1))){
      for(const i of face)vertices.push(points[i].x,y,points[i].y);
    }
  }
}

function ribbon(paths,width,vertices,y){
  for(const path of paths){
    for(let i=1;i<path.length;i++){
      const [ax,az]=path[i-1],[bx,bz]=path[i],length=Math.hypot(bx-ax,bz-az);
      if(!length)continue;
      const nx=(bz-az)*width/(2*length),nz=(ax-bx)*width/(2*length);
      const extend=Math.min(width*.26,length*.45);
      const dx=(bx-ax)*extend/length,dz=(bz-az)*extend/length;
      const a=[ax+nx-dx,y,az+nz-dz],b=[ax-nx-dx,y,az-nz-dz],c=[bx+nx+dx,y,bz+nz+dz],d=[bx-nx+dx,y,bz-nz+dz];
      vertices.push(...a,...b,...c,...c,...b,...d);
    }
  }
}

function repeated(group,geometry,color,locations){
  if(!locations.length){geometry.dispose();return;}
  const mesh=new THREE.InstancedMesh(geometry,new THREE.MeshBasicMaterial({color}),locations.length);
  const transform=new THREE.Matrix4();
  for(let i=0;i<locations.length;i++){
    const [x,y,z]=locations[i];
    mesh.setMatrixAt(i,transform.makeTranslation(x,y,z));
  }
  mesh.computeBoundingSphere();
  group.add(mesh);
}

export function createMapContext(scene,host,data){
  const groups=new Map(contextControls.map(([key])=>[key,new THREE.Group()]));
  for(const group of groups.values())scene.add(group);
  const border=[];
  ribbon(data.boundary.flat(),9,border,-.96);
  const boundaryMesh=surface(border,'#6898a3');scene.add(boundaryMesh);
  const heights={green:-.87,recreation:-.84,water:-.81,plaza:-.78,arterial:-.67,street:-.66,path:-.55,steps:-.51,tree_row:-.47};
  const batches=new Map(Object.keys(heights).map(kind=>[kind,[]]));
  for(const [kind,,rings] of data.areas)polygonTriangles(rings,batches.get(kind),heights[kind]);
  for(const [kind,,paths,,tags] of data.lines){
    if(tags.tunnel&&tags.tunnel!=='no'&&tags.tunnel!=='building_passage')continue;
    const {width}=contextStyles[kind];
    // Roads and paths use a schematic ground plane. The source tags retain grade.
    ribbon(paths,width,batches.get(kind),heights[kind]);
  }
  for(const [kind,vertices] of batches)if(vertices.length){
    const style=contextStyles[kind];
    groups.get(style.group).add(surface(vertices,style.color));
  }
  const landscape=groups.get('landscape');
  repeated(landscape,new THREE.CylinderGeometry(.42,.51,3.8,5),'#6e6544',data.trees.map(([,x,z])=>[x,1.2,z]));
  repeated(landscape,new THREE.IcosahedronGeometry(2.3,0),'#6ca36b',data.trees.map(([,x,z])=>[x,3.5,z]));
  const facilities=groups.get('facilities');
  const candidates=data.places.filter(([, , ,name])=>name).map(([kind,,[x,z],name])=>({kind,name,pos:new THREE.Vector3(x,9,z)}));
  for(const [kind,,lines,name,tags] of data.lines){
    if(kind!=='arterial'||!name||tags.tunnel&&tags.tunnel!=='no')continue;
    for(const line of lines){
      const a=line[0],b=line.at(-1);
      if(Math.hypot(a[0]-b[0],a[1]-b[1])<64)continue;
      const i=Math.floor((line.length-1)/2),p=line[i],q=line[i+1];
      candidates.push({kind,name,pos:new THREE.Vector3((p[0]+q[0])/2,1,(p[1]+q[1])/2)});
    }
  }
  for(const [kind,style] of Object.entries(contextStyles)){
    if(style.group!=='facilities')continue;
    const locations=data.places.filter(p=>p[0]===kind).map(([, ,[x,z]])=>[x,3,z]);
    repeated(facilities,new THREE.OctahedronGeometry(5.8),style.color,locations);
  }
  const labels=document.createElement('div');
  labels.className='fp-context-labels';
  labels.setAttribute('aria-hidden','true');host.append(labels);
  const names=Array.from({length:6},()=>{
    const el=document.createElement('span');
    el.hidden=true;labels.append(el);return el;
  });
  const screen=new THREE.Vector3();
  let last=-Infinity;
  return {
    toggle(active){
      for(const [id,group] of groups)group.visible=active[id]!==false;
      labels.hidden=active.facilities===false&&active.roads===false;
      for(const el of names)el.hidden=true;
      last=-Infinity;
    },
    draw(camera,distance,now){
      if(labels.hidden||now-last<250)return;
      last=now;
      const w=host.clientWidth,h=host.clientHeight,visible=[];
      if(distance<2200)for(const p of candidates){
        if(!groups.get(contextStyles[p.kind].group).visible)continue;
        screen.copy(p.pos).project(camera);
        if(Math.abs(screen.x)>.86||screen.y>0.69||screen.y<-.86||Math.abs(screen.z)>1)continue;
        const x=(screen.x+1)*w/2,y=(1-screen.y)*h/2;
        visible.push({...p,x,y,rank:screen.x**2+screen.y**2+(p.kind==='arterial'?.13:0)});
      }
      visible.sort((a,b)=>a.rank-b.rank);
      const shown=[];
      for(const p of visible){
        if(shown.some(q=>p.name===q.name||Math.abs(p.x-q.x)<125&&Math.abs(p.y-q.y)<28))continue;
        shown.push(p);if(shown.length===names.length)break;
      }
      names.forEach((el,i)=>{
        const p=shown[i];el.hidden=!p;
        if(p){el.textContent=p.name;el.style.left=p.x+'px';el.style.top=p.y+'px';el.style.borderColor=contextStyles[p.kind].color;}
      });
    },
    dispose(){
      labels.remove();
      boundaryMesh.geometry.dispose();boundaryMesh.material.dispose();scene.remove(boundaryMesh);
      for(const group of groups.values()){
        group.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
        scene.remove(group);
      }
    }
  };
}
