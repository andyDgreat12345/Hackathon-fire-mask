// Offline conversion of the two supported metre-based KIT IFC4 examples. Usage in the accompanying README.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const W=require(process.env.WEB_IFC_MODULE || 'web-ifc');
const {Matrix4,Vector3}=require('three');
const [source,destination,referencePath,connectionsPath]=process.argv.slice(2);
const bytes=fs.readFileSync(source),api=new W.IfcAPI();
const sha256=crypto.createHash('sha256').update(bytes).digest('hex');
const catalogue=new Map([
 ['cfb2124497b25d9a72101075e84be0feb44ff669cb1bd3251be11efebeea945c','https://www.ifcwiki.org/images/9/98/AC20-Institute-Var-2.ifc'],
 ['70cc8ff245fc0894201d96496c031005a5cbd7a96b22d8a1b87c5a883fb77994','https://www.ifcwiki.org/images/e/e3/AC20-FZK-Haus.ifc'],
]);
if(!catalogue.has(sha256))throw Error('Unrecognized IFC revision; verify source, units and geometry before importing');
const round=n=>Math.round(n*10000)/10000;
async function run(){
 await api.Init();
 const model=api.OpenModel(bytes,{COORDINATE_TO_ORIGIN:false});
 const get=id=>api.GetLine(model,id);
 const ids=type=>{const v=api.GetLineIDsWithType(model,type);return Array.from({length:v.size()},(_,i)=>v.get(i));};
 const ref=h=>get(h.value);
 const tuple=h=>ref(h).Coordinates.map(n=>n.value);
 const direction=(h,def)=>new Vector3(...(h?ref(h).DirectionRatios.map(n=>n.value):def)).normalize();
 function placement(h){
  if(!h)return new Matrix4();
  const p=ref(h),a=ref(p.RelativePlacement),z=direction(a.Axis,[0,0,1]),x=direction(a.RefDirection,[1,0,0]);
  const y=new Vector3().crossVectors(z,x).normalize();x.crossVectors(y,z).normalize();
  return placement(p.PlacementRelTo).multiply(new Matrix4().makeBasis(x,y,z).setPosition(new Vector3(...tuple(a.Location))));
 }
 const projects=ids(W.IFCPROJECT);
 if(projects.length!==1)throw Error('Expected one IFC project');
 const assigned=ref(get(projects[0]).UnitsInContext).Units.map(ref);
 const lengths=assigned.filter(u=>u.UnitType?.value==='LENGTHUNIT');
 if(lengths.length!==1||lengths[0].Name?.value!=='METRE'||lengths[0].Prefix)throw Error('Expected project length unit of unprefixed metres');
 const storeys=ids(W.IFCBUILDINGSTOREY).map(id=>{
  const s=get(id),declaredZ=s.Elevation?.value,placementZ=round(placement(s.ObjectPlacement).elements[14]);
  if(!Number.isFinite(declaredZ)||Math.abs(placementZ-declaredZ)>0.001)throw Error('Conflicting local elevations for storey '+id);
  return {id,name:s.Name.value,z:placementZ,declaredZ,placementZ};
 }).sort((a,b)=>a.z-b.z);
 const parent=new Map();
 for(const id of ids(W.IFCRELAGGREGATES)){const r=get(id);for(const child of r.RelatedObjects)parent.set(child.value,r.RelatingObject.value);}
 function geometry(mesh){
  const out=[];
  for(let i=0;i<mesh.geometries.size();i++){
   const part=mesh.geometries.get(i),g=api.GetGeometry(model,part.geometryExpressID),transform=new Matrix4().fromArray(part.flatTransformation);
   const vertices=api.GetVertexArray(g.GetVertexData(),g.GetVertexDataSize()),indices=api.GetIndexArray(g.GetIndexData(),g.GetIndexDataSize());
   const points=[];
   for(let j=0;j<vertices.length;j+=6)points.push(new Vector3(vertices[j],vertices[j+1],vertices[j+2]).applyMatrix4(transform).toArray());
   out.push({points,indices:Array.from(indices)});g.delete();
  }
  return out;
 }
 const rooms=[],reference=[],skipped=[];
 for(const id of ids(W.IFCSPACE)){
  const space=get(id),repr=ref(space.Representation).Representations.map(ref).find(r=>r.RepresentationIdentifier?.value==='FootPrint');
  const storey=parent.get(id),matrix=placement(space.ObjectPlacement),loops=[];
  for(const item of repr?.Items??[])for(const curve of ref(item).Elements??[]){
   const poly=ref(curve);if(!poly.Points)continue;
   loops.push(poly.Points.map(h=>{const [x,y]=tuple(h);return new Vector3(x,y,0).applyMatrix4(matrix).toArray().slice(0,2).map(round);}));
  }
  const mesh=api.GetFlatMesh(model,id),parts=geometry(mesh);mesh.delete?.();
  const triangles=[];
  for(const part of parts)for(let k=0;k<part.indices.length;k+=3){
   triangles.push(part.indices.slice(k,k+3).map(i=>{const [x,z,minusY]=part.points[i];return [x,-minusY,z].map(round);}));
  }
  if(triangles.length)reference.push({id,storey,triangles});
  if(!loops.length||!triangles.length||!storeys.some(s=>s.id===storey)){skipped.push(id);continue;}
  const zs=triangles.flat().map(v=>v[2]);
  rooms.push({id,storey,number:space.Name?.value??String(id),name:space.LongName?.value??'',bottom:Math.min(...zs),top:Math.max(...zs),loops,...(new Set(zs).size>2?{body:triangles}:{})});
 }
 if(connectionsPath){
  const boundaries=new Map(), openBoundaries=new Map();
  for(const id of ids(W.IFCRELSPACEBOUNDARY)){
   const b=get(id), element=b.RelatedBuildingElement?.value;
   if(!element)continue;
   const type=api.GetLineType(model,element);
   if(type===W.IFCVIRTUALELEMENT&&b.PhysicalOrVirtualBoundary?.value==='VIRTUAL'){
    if(!openBoundaries.has(element))openBoundaries.set(element,[]);
    openBoundaries.get(element).push(b.RelatingSpace.value);
   }
   if(type!==W.IFCDOOR)continue;
   if(!boundaries.has(element))boundaries.set(element,[]);
   boundaries.get(element).push({space:b.RelatingSpace.value,external:b.InternalOrExternalBoundary?.value==='EXTERNAL'});
  }
  const modelFeatures=(type)=>ids(type).map(id=>{
   const element=get(id),mesh=api.GetFlatMesh(model,id),parts=geometry(mesh);mesh.delete?.();
   const points=parts.flatMap(part=>part.points.map(([x,z,nY])=>[x,-nY,z]));
   if(!points.length)throw Error('Missing geometry for IFC connector '+id);
   const min=[0,1,2].map(i=>round(Math.min(...points.map(p=>p[i]))));
   const max=[0,1,2].map(i=>round(Math.max(...points.map(p=>p[i]))));
   const center=min.map((n,i)=>round((n+max[i])/2));
   return {id,name:element.Name?.value??String(id),min,max,center,...(type===W.IFCDOOR?{boundaries:boundaries.get(id)??[]}:{} )};
  });
  fs.writeFileSync(connectionsPath,JSON.stringify({sha256,doors:modelFeatures(W.IFCDOOR),stairs:modelFeatures(W.IFCSTAIR),openBoundaries:[...openBoundaries].map(([id,spaces])=>({id,spaces}))},null,2)+'\n');
 }
 // Write the renderable architectural products in glTF axes. Spaces are overlaid separately.
 const batches=new Map(),rendered=new Set();
 api.StreamAllMeshes(model,mesh=>{
  const type=api.GetLineType(model,mesh.expressID);
  if(type===W.IFCSPACE||type===W.IFCOPENINGELEMENT)return;
  const category=type===W.IFCWINDOW?'Windows':type===W.IFCDOOR?'Doors':type===W.IFCSLAB?'Slabs':'Structure';
  if(!batches.has(category))batches.set(category,{xyz:[],indices:[]});
  const batch=batches.get(category);
  for(const part of geometry(mesh)){
   const offset=batch.xyz.length/3;
   for(const point of part.points)batch.xyz.push(...point);
   for(const index of part.indices)batch.indices.push(offset+index);
   if(part.indices.length)rendered.add(mesh.expressID);
  }
 });
 const gltf={asset:{version:'2.0',generator:'Firemask KIT IFC converter'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[]}],buffers:[],bufferViews:[],accessors:[],materials:[]},chunks=[];
 let size=0;
 function attribute(array,type,componentType,count,extra={}){
  const chunk=Buffer.from(array.buffer);const view=gltf.bufferViews.push({buffer:0,byteOffset:size,byteLength:chunk.length})-1;
  chunks.push(chunk);size+=chunk.length;
  return gltf.accessors.push({bufferView:view,componentType,count,type,...extra})-1;
 }
 const colors={Windows:[.26,.55,.68,1],Doors:[.63,.43,.25,1],Slabs:[.49,.57,.59,1],Structure:[.71,.77,.77,1]};
 for(const [name,b] of batches){
  if(!b.indices.length)continue;
  const min=[Infinity,Infinity,Infinity],max=min.map(()=>-Infinity);
  b.xyz.forEach((v,i)=>{min[i%3]=Math.min(min[i%3],v);max[i%3]=Math.max(max[i%3],v);});
  const pos=attribute(Float32Array.from(b.xyz),'VEC3',5126,b.xyz.length/3,{min,max});
  const ix=attribute(Uint32Array.from(b.indices),'SCALAR',5125,b.indices.length);
  const material=gltf.materials.push({name,doubleSided:true,pbrMetallicRoughness:{baseColorFactor:colors[name],metallicFactor:0,roughnessFactor:1}})-1;
  gltf.meshes[0].primitives.push({attributes:{POSITION:pos},indices:ix,material});
 }
 gltf.buffers=[{byteLength:size}];
 const encoded=Buffer.from(JSON.stringify(gltf)),js=Buffer.alloc(Math.ceil(encoded.length/4)*4,32);encoded.copy(js);
 const header=Buffer.alloc(20),binary=Buffer.alloc(8);header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+js.length+size,8);header.writeUInt32LE(js.length,12);header.write('JSON',16);binary.writeUInt32LE(size,0);binary.writeUInt32LE(0x004e4942,4);
 fs.mkdirSync(destination,{recursive:true});
 const glb=Buffer.concat([header,js,binary,...chunks]);
 fs.writeFileSync(path.join(destination,'office.glb'),glb);
 fs.writeFileSync(path.join(destination,'office-packed.bin'),require('node:zlib').gzipSync(glb,{level:9}));
 const manifest={source:catalogue.get(sha256),lengthUnit:'metre',author:'Institute for Automation and Applied Informatics (IAI) / Karlsruhe Institute of Technology (KIT)',sha256,renderedProducts:rendered.size,storeys,rooms,skipped};
 fs.writeFileSync(path.join(destination,'rooms.json'),JSON.stringify(manifest));
 fs.writeFileSync(referencePath,JSON.stringify(reference));api.CloseModel(model);
 console.log(JSON.stringify({...manifest,rooms:rooms.length,oracleSpaces:reference.length,glbBytes:28+js.length+size}));
}
run().catch(e=>{console.error(e);process.exitCode=1;});
