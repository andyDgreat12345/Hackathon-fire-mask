import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '../../chatgpt-auth';
import {factoryCanWrite,validateBrowserMutation,readBrowserBody} from '../../../lib/factory-cloud';
import {digest,readOperations,readCatalog,importBuildings,saveOperation,saveDocument} from '../../../lib/operations/store.mjs';
import {parseBuildingUpload} from '../../../lib/operations/import.mjs';
import {buildingsCSV} from '../../../lib/operations/catalog.mjs';
import {readSources} from '../../../lib/operations/sources.mjs';
export const dynamic='force-dynamic';
const json=(d:unknown,s=200)=>Response.json(d,{status:s,headers:{'cache-control':'no-store'}});
export async function GET(request:Request){
 const user=await getChatGPTUser();if(!user)return json({error:'Sign in required'},401);if(!env.DB)return json({error:'Database unavailable'},503);
 try{
  const view=new URL(request.url).searchParams;
  if(view.get('view')==='sources')return json(await readSources(env.DB));
  if(view.get('view')==='document'){
   const doc=await env.DB.prepare('select * from fm_ops_documents where id=? and owner=?').bind(view.get('id'),user.userId).first<{object_key:string;filename:string}>();
   if(!doc||!env.BUCKET)return json({error:'Document not found'},404);const object=await env.BUCKET.get(doc.object_key);if(!object)return json({error:'File unavailable'},503);
   return new Response(object.body,{headers:{'content-type':'application/pdf','content-disposition':(view.get('display')==='inline'?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(doc.filename),'x-content-type-options':'nosniff','cache-control':'private,no-store'}});
  }
  if(view.get('view')==='export'){
   const buildings=await readCatalog(env.DB,user.userId);
   if(view.get('format')==='csv')return new Response(buildingsCSV(buildings),{headers:{'content-type':'text/csv;charset=utf-8','content-disposition':'attachment; filename="firemask-building-evidence.csv"','cache-control':'no-store'}});
   return json(await readOperations(env.DB,user.userId,true));
  }
  const data={...await readOperations(env.DB,user.userId),can_write:factoryCanWrite(user,env),file_storage:!!env.BUCKET};
  const tag='"'+await digest(new TextEncoder().encode(JSON.stringify([user.userId,data.coverage.source_version,data.imports.map((x:{id:string})=>x.id),data.incidents.map((x:{id:string;revision:number})=>[x.id,x.revision]),data.documents.map((x:{id:string})=>x.id),data.can_write,data.file_storage])))+'"';
  const headers={'cache-control':'private,no-store',etag:tag};if(request.headers.get('if-none-match')===tag)return new Response(null,{status:304,headers});
  return Response.json(data,{headers});
 }catch{return json({error:'Records could not be loaded. No substitute data was generated.'},503);}
}
export async function POST(request:Request){
 const user=await getChatGPTUser();if(!user)return json({error:'Sign in required'},401);if(!factoryCanWrite(user,env))return json({error:'Operator access required'},403);if(!env.DB)return json({error:'Database unavailable'},503);
 try{
  const buildings=await readCatalog(env.DB,user.userId),ids=new Set(buildings.map((b:{id:string})=>b.id));
  if(request.headers.get('content-type')?.startsWith('multipart/form-data')){
   if(request.headers.get('origin')!==new URL(request.url).origin||request.headers.get('sec-fetch-site')==='cross-site')return json({error:'Same-origin upload required'},403);
   const reader=request.body?.getReader();if(!reader)return json({error:'Empty upload'},400);let total=0;const chunks:Uint8Array[]=[];
   try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>6*1024*1024){await reader.cancel();return json({error:'Upload exceeds 6 MB'},413);}chunks.push(value);}}finally{reader.releaseLock();}
   const bytes=new Uint8Array(total);let offset=0;for(const b of chunks){bytes.set(b,offset);offset+=b.length;}
   const form=await new Response(bytes,{headers:{'content-type':request.headers.get('content-type')!}}).formData();
   const file=form.get('file');if(!(file instanceof File))return json({error:'Select a file'},400);
   if(form.get('kind')==='document')return json(await saveDocument(env.DB,env.BUCKET,user.userId,String(form.get('building_id')),file,ids));
   if(file.size>2*1024*1024)return json({error:'Structured data is limited to 2 MB'},413);
   const raw=new Uint8Array(await file.arrayBuffer()),rows=parseBuildingUpload(new TextDecoder('utf-8',{fatal:true}).decode(raw),file.name,ids);
   if(form.get('action')==='preview')return json({preview:true,row_count:rows.length,rows,warnings:['Uploaded claims remain unverified; conflicts with existing counts require review.']});
   if(form.get('action')!=='import')return json({error:'Preview or import action required'},400);
   return json(await importBuildings(env.DB,user.userId,file.name.slice(0,150),raw,rows));
  }
  validateBrowserMutation(request);const p=await readBrowserBody(request);
  const b=buildings.find((b:{id:string})=>b.id===p.building_id);
  if (p.action === 'confirm_storeys') {
   const reference = typeof p.reference === 'string' ? p.reference.trim() : '';
   if (!b || !Number.isInteger(p.levels) || Number(p.levels) < 1 || Number(p.levels) > 300 ||
       p.attested !== true || !reference || reference.length > 300 || typeof p.request_id !== 'string' ||
       !/^[a-f0-9-]{36}$/.test(p.request_id)) return json({error:'Confirm a building, above-ground count and evidence source.'},400);
   if (p.document_id!=null) {
    if (typeof p.document_id!=='string') return json({error:'Invalid document reference'},400);
    const document=await env.DB.prepare('select id from fm_ops_documents where id=? and owner=? and building_id=?')
     .bind(p.document_id,user.userId,b.id).first();
    if (!document) return json({error:'Choose a document attached to this building'},400);
   }
   const row = {document_id:p.document_id??null,building_id:b.id, levels:p.levels, reference, request_id:p.request_id,
    source_mode:'user_attestation', evidence_status:'user_reported', count_scope:'above_ground'};
   const bytes = new TextEncoder().encode(JSON.stringify(row));
   return json(await importBuildings(env.DB,user.userId,'User floor confirmation',bytes,[row]));
  }
  return json(await saveOperation(env.DB,user.userId,p,ids,b?{id:b.id,name:b.name,center:b.center,height_m:b.height_m,height_source:b.height_source,height_conflict:b.height_conflict,reported_storeys:b.levels,floor_labels:b.floor_labels,evidence_status:b.evidence_status,floor_model_operationally_approved:false}:null));
 }catch(e){const error=e as {message:string;status?:number};return json({error:error.status?error.message:'Unable to save records'},error.status??503);}
}
