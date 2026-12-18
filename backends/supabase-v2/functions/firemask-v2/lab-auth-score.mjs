// Independent evaluator implementation: no production auth, signing, simulator or model imports.
const enc=new TextEncoder(),keys=new Map();
const stable=x=>JSON.stringify((function ordered(v){return Array.isArray(v)?v.map(ordered):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,ordered(v[k])])):v;})(x));
const sha=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s)))].map(v=>v.toString(16).padStart(2,'0')).join('');
async function valid(credentials,id,role,subject,p,receipt,sig,fields){
 const k=credentials.find(x=>x.key_id===id),at=Date.parse(receipt);
 if(!k||k.role!==role||k.subject_id!==subject||k.run_id!==p.stream_id.slice(4)||k.source_mode!=='synthetic_fixture'||p.source_mode!=='synthetic_fixture'||
  !Number.isFinite(at)||at<Date.parse(k.valid_from)||at>=Date.parse(k.expires_at)||k.revoked_at&&at>=Date.parse(k.revoked_at)||typeof sig!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(sig)||k.public_jwk?.d)return false;
 try{
  const cache=id+':'+k.public_jwk.x;if(!keys.has(cache)){if(keys.size>512)keys.clear();keys.set(cache,crypto.subtle.importKey('jwk',k.public_jwk,'Ed25519',false,['verify']));}
  const bytes=Uint8Array.from(atob(sig.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  return await crypto.subtle.verify('Ed25519',await keys.get(cache),bytes,enc.encode(JSON.stringify(fields)));
 }catch{return false;}
}
export async function auditLabSignatures(row,credentials=[]){
 const p=row.packet,s=row.sources??[],a=s.filter(x=>x?.kind==='mask_auth'),m=a[0];
 const fail={mask_valid:false,anchors_valid:false};if(!p||typeof row.raw_body!=='string'||a.length!==1||m.algorithm!=='Ed25519')return fail;
 try{if(stable(JSON.parse(row.raw_body))!==stable(p))return fail;}catch{return fail;}
 if(await sha(row.raw_body)!==m.packet_digest||m.radio_tag_id!=='radio-'+p.device_id||m.challenge_id!==(row.challenge?.challenge_id??null)||
  m.checkpoint_id!==(s.find(x=>x?.kind==='floor_checkpoint')?.checkpoint_id??null))return fail;
 const mask=await valid(credentials,m.key_id,'mask',p.device_id,p,row.received_at,m.signature,
  ['firemask-mask-v1',m.key_id,p.source_mode,p.device_id,p.stream_id,p.seq,m.packet_digest,m.challenge_id??null,m.radio_tag_id,m.checkpoint_id??null]);
 if(!mask)return fail;
 const parents=s.filter(x=>['checkpoint_placement','mask_ranging'].includes(x?.kind));
 const sufficient=parents.length===2&&parents.every(x=>Array.isArray(x.ranges)&&x.ranges.length>=4);
 const verified=await Promise.all(parents.flatMap(x=>(x.ranges??[]).map(r=>r?.algorithm==='Ed25519'&&valid(credentials,r.key_id,'anchor',r.anchor_id,p,row.received_at,r.signature,
  ['firemask-anchor-range-v1',r.key_id,r.anchor_id,x.kind,x.source_id,x.method,p.source_mode,p.device_id,p.stream_id,p.seq,
   m.packet_digest,m.key_id,m.signature,x.building_id,x.checkpoint_id,x.plan_version,x.sample_time,x.radio_tag_id??null,x.challenge_id??null,
   r.radio_tag_id??null,r.challenge_id??null,r.distance_m,r.uncertainty_m]))));
 return {mask_valid:true,anchors_valid:sufficient&&verified.every(v=>v===true)};
}
