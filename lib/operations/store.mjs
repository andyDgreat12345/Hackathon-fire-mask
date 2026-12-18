import {catalogWithUploads,catalogSummary,catalogProvenance,floorModelValidation} from './catalog.mjs';
export const digest=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
const enc=s=>new TextEncoder().encode(s);
export async function readCatalog(db,owner){const rows=await db.prepare('select import_id,payload,created_at from fm_ops_building_evidence where owner=? order by created_at,import_id').bind(owner).all();return catalogWithUploads(rows.results);}
export async function readOperations(db,owner,full=false){
 const [buildings,imports,incidents,documents]=await Promise.all([readCatalog(db,owner),
  db.prepare('select id,kind,filename,digest,created_at,row_count from fm_ops_imports where owner=? order by created_at desc'+(full?'':' limit 50')).bind(owner).all(),
  db.prepare('select * from fm_ops_incidents where owner=? order by updated_at desc,id'+(full?'':' limit 100')).bind(owner).all(),
  db.prepare('select id,building_id,filename,content_type,size,digest,created_at from fm_ops_documents where owner=? order by created_at desc'+(full?'':' limit 100')).bind(owner).all()]);
 const audit=await db.prepare('select a.* from fm_ops_audit a join fm_ops_incidents i on i.id=a.incident_id where i.owner=? order by a.created_at desc,a.revision desc'+(full?'':' limit 500')).bind(owner).all();
 return {buildings,coverage:catalogSummary(buildings),floor_model:floorModelValidation,provenance:catalogProvenance,imports:imports.results,incidents:incidents.results,documents:documents.results,audit:audit.results,server_time:new Date().toISOString()};
}
export async function importBuildings(db,owner,filename,bytes,rows){
 const hash=await digest(bytes),id=await digest(enc(owner+'|buildings|'+hash));
 const prior=await db.prepare('select id,row_count from fm_ops_imports where id=? and owner=?').bind(id,owner).first();if(prior)return {...prior,duplicate:true};
 const at=new Date().toISOString();
 await db.batch([db.prepare('insert into fm_ops_imports(id,owner,kind,filename,digest,created_at,row_count) values(?,?,?,?,?,?,?) on conflict(id) do nothing').bind(id,owner,'buildings',filename,hash,at,rows.length),
  ...rows.map(row=>db.prepare('insert into fm_ops_building_evidence(import_id,owner,building_id,payload,created_at) values(?,?,?,?,?) on conflict(import_id,building_id) do nothing').bind(id,owner,row.building_id,JSON.stringify(row),at))]);
 return {id,row_count:rows.length,duplicate:false,digest:hash};
}
export class OperationError extends Error{constructor(message,status=400){super(message);this.status=status;}}
const text=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
/** @param {Record<string, unknown>|null} [buildingContext] */
export async function saveOperation(db,owner,p,known,buildingContext=null){
 const at=new Date().toISOString();if(!uuid(p.id))throw new OperationError('A valid operation ID is required');
 if(p.action==='create'){
  const title=text(p.title,200),note=text(p.note,2000),floor=text(p.floor_text,100),mode=p.source_mode;
  if(!known.has(p.building_id)||!title||!['operator_report','simulation'].includes(mode))throw new OperationError('Choose a building, title and report origin');
  const prior=await db.prepare('select * from fm_ops_incidents where id=? and owner=?').bind(p.id,owner).first();
  if(prior){if(prior.building_id!==p.building_id||prior.title!==title||prior.note!==note||prior.source_mode!==mode||prior.floor_text!==floor)throw new OperationError('Changed retry rejected',409);return {incident:prior,duplicate:true};}
  const sourceRows=await db.prepare('select source_id,fetched_at,observed_at,digest,payload from fm_ops_source_snapshots').all();
  const evidenceContext={captured_at:at,building:buildingContext,public_sources:sourceRows.results.map(s=>{const d=JSON.parse(s.payload).data;return {id:s.source_id,fetched_at:s.fetched_at,observed_at:s.observed_at,response_sha256:s.digest,summary:s.source_id==='station'?{temperature_c:d.temperature_c,relative_humidity_percent:d.relative_humidity_percent,rain_24h_mm:d.rain_24h_mm}:s.source_id==='warnings'?{active_count:d.active_shenzhen.length,active:d.active_shenzhen.slice(0,20).map(w=>({type:w.type,level:w.level,area:w.area,issued_at:w.issued_at}))}:s.source_id==='eonet'?{curated_event_count:d.events.length}: {issued_at:d.issued_at,summary_zh:d.summary_zh}};}),interpretation:'Evidence available at operator report creation; does not verify a fire, occupant position or dispatch.'};
  await db.batch([db.prepare('insert into fm_ops_incidents(id,owner,building_id,title,source_mode,status,revision,floor_text,note,created_at,updated_at,context) values(?,?,?,?,?,?,?,?,?,?,?,?)').bind(p.id,owner,p.building_id,title,mode,'open',1,floor,note,at,at,JSON.stringify(evidenceContext)),
   db.prepare('insert into fm_ops_audit values(?,?,?,?,?,?)').bind(p.id,1,owner,'created',note,at)]);
 }else{
  const old=await db.prepare('select * from fm_ops_incidents where id=? and owner=?').bind(p.id,owner).first();if(!old)throw new OperationError('Incident not found',404);
  if(!Number.isInteger(p.expected_revision))throw new OperationError('Expected revision required');
  const next={open:'acknowledged',acknowledged:'in_progress',in_progress:'resolved',resolved:'closed'}[old.status],note=text(p.note,2000);
  if(old.revision!==p.expected_revision){
   const prior=await db.prepare('select action,note from fm_ops_audit where incident_id=? and revision=? and owner=?').bind(p.id,p.expected_revision+1,owner).first();
   if(prior?.action===p.action&&prior.note===note)return {incident:old,duplicate:true};
   throw new OperationError('Record changed. Refresh before continuing.',409);
  }
  if(typeof next!=='string'||p.action!==next||!note)throw new OperationError('Follow the next action and record a note',409);
  if(old.revision!==p.expected_revision)throw new OperationError('Record changed. Refresh before continuing.',409);
  await db.batch([
   db.prepare('insert into fm_ops_audit(incident_id,revision,owner,action,note,created_at) select id,revision+1,owner,?,?,? from fm_ops_incidents where id=? and owner=? and revision=?').bind(next,note,at,p.id,owner,p.expected_revision),
   db.prepare('update fm_ops_incidents set status=?,revision=revision+1,updated_at=? where id=? and owner=? and revision=?').bind(next,at,p.id,owner,p.expected_revision)]);
  const event=await db.prepare('select action,note from fm_ops_audit where incident_id=? and revision=? and owner=?').bind(p.id,p.expected_revision+1,owner).first();
  if(!event||event.action!==next||event.note!==note)throw new OperationError('Concurrent update; refresh the incident',409);
 }
 return {incident:await db.prepare('select * from fm_ops_incidents where id=? and owner=?').bind(p.id,owner).first()};
}
export async function saveDocument(db,bucket,owner,buildingId,file,known){
 if(!bucket)throw new OperationError('File storage unavailable',503);
 if(!known.has(buildingId)||file.size<5||file.size>5*1024*1024)throw new OperationError('Choose a building and a PDF up to 5 MB');
 const bytes=new Uint8Array(await file.arrayBuffer());if(new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')throw new OperationError('Supporting documents must be PDF files');
 const hash=await digest(bytes),id=await digest(enc(owner+'|'+buildingId+'|'+hash)),key='operations/'+id;
 const prior=await db.prepare('select id from fm_ops_documents where id=? and owner=?').bind(id,owner).first();if(prior)return {...prior,duplicate:true};
 await bucket.put(key,bytes,{httpMetadata:{contentType:'application/pdf'}});
 const filename=(text(file.name,150)||'building-document.pdf').replace(/[\r\n\\/]/g,'_');
 await db.prepare('insert into fm_ops_documents values(?,?,?,?,?,?,?,?,?) on conflict(id) do nothing').bind(id,owner,buildingId,filename,'application/pdf',bytes.length,hash,key,new Date().toISOString()).run();
 return {id,duplicate:false,digest:hash};
}
