// Public-key verifier only. No private keys, signer, simulator, scenario or answer-key imports.
import {stablePacketJson} from './protocol.mjs';
const encoder=new TextEncoder(),imported=new Map();
export const messageBytes=fields=>encoder.encode(JSON.stringify(fields));
export const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const decode=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
export async function bodyDigest(raw){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(raw)))].map(v=>v.toString(16).padStart(2,'0')).join('');}
export function maskMessage(packet,auth){return ['firemask-mask-v1',auth.key_id,packet.source_mode,packet.device_id,packet.stream_id,packet.seq,
 auth.packet_digest,auth.challenge_id??null,auth.radio_tag_id,auth.checkpoint_id??null];}
export function anchorMessage(packet,auth,parent,range){return ['firemask-anchor-range-v1',range.key_id,range.anchor_id,parent.kind,parent.source_id,parent.method,
 packet.source_mode,packet.device_id,packet.stream_id,packet.seq,auth.packet_digest,auth.key_id,auth.signature,
 parent.building_id,parent.checkpoint_id,parent.plan_version,parent.sample_time,parent.radio_tag_id??null,parent.challenge_id??null,
 range.radio_tag_id??null,range.challenge_id??null,range.distance_m,range.uncertainty_m];}
function keyFor(credentials,keyId,role,subject,packet,receivedAt){
 const key=credentials.find(k=>k.key_id===keyId),at=Date.parse(receivedAt);
 if(!key)return {reason:'Unknown registered key'};
 if(key.role!==role||key.subject_id!==subject||key.run_id!==packet.stream_id.slice(4)||key.source_mode!=='synthetic_fixture'||packet.source_mode!=='synthetic_fixture')return {reason:'Key role, identity, run or source scope mismatch'};
 if(!Number.isFinite(at)||at<Date.parse(key.valid_from)||at>=Date.parse(key.expires_at)||key.revoked_at&&at>=Date.parse(key.revoked_at))return {reason:'Key is not valid at server receipt time'};
 if(key.public_jwk?.kty!=='OKP'||key.public_jwk?.crv!=='Ed25519'||typeof key.public_jwk?.x!=='string'||Object.hasOwn(key.public_jwk,'d'))return {reason:'Invalid public-key registry record'};
 return {key};
}
async function signatureOK(key,signature,fields){
 if(typeof signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(signature))return false;
 try{
  const id=key.key_id+':'+key.public_jwk.x;
  if(!imported.has(id)){if(imported.size>512)imported.clear();imported.set(id,crypto.subtle.importKey('jwk',key.public_jwk,'Ed25519',false,['verify']));}
  return await crypto.subtle.verify('Ed25519',await imported.get(id),decode(signature),messageBytes(fields));
 }catch{return false;}
}
export async function verifyLabAuthentication(input,sources,challenge,credentials=[]){
 const packet=input.packet,claims=sources.filter(s=>s?.kind==='mask_auth'),claim=claims[0];
 let mask={valid:false,key_id:claim?.key_id??null,reason:'Exactly one signed mask envelope is required'};
 const base={version:'lab-device-auth-v1',state:'mask_rejected',mask,anchors:{valid:false,checked:0,invalid:0,signers:[],failures:[]},
  scope:'Real Ed25519 verification for software fixtures; no physical radio authentication, secure storage or relay validation.'};
 try{if(typeof input.raw_body!=='string'||stablePacketJson(JSON.parse(input.raw_body))!==stablePacketJson(packet)){mask.reason='Parsed packet does not match signed raw bytes';return base;}}
 catch{mask.reason='Signed raw packet is not valid JSON';return base;}
 if(claims.length!==1||claim.algorithm!=='Ed25519')return base;
 const checkpoint=sources.find(s=>s?.kind==='floor_checkpoint')?.checkpoint_id??null;
 const expectedNonce=challenge?.challenge_id??null;
 if(claim.packet_digest!==await bodyDigest(input.raw_body??'')||claim.challenge_id!==expectedNonce||claim.radio_tag_id!=='radio-'+packet.device_id||claim.checkpoint_id!==checkpoint){
  mask.reason='Mask digest, challenge, radio identity or checkpoint binding mismatch';return base;
 }
 const registry=keyFor(credentials,claim.key_id,'mask',packet.device_id,packet,input.received_at);
 if(!registry.key){mask.reason=registry.reason;return base;}
 if(!await signatureOK(registry.key,claim.signature,maskMessage(packet,claim))){mask.reason='Invalid mask signature';return base;}
 mask={valid:true,key_id:claim.key_id,reason:'Mask signature and receipt-time credential scope verified'};
 const parents=sources.filter(s=>['checkpoint_placement','mask_ranging'].includes(s?.kind));
 const checks=await Promise.all(parents.flatMap(parent=>(Array.isArray(parent.ranges)?parent.ranges:[]).map(async range=>{
  const reg=keyFor(credentials,range?.key_id,'anchor',range?.anchor_id,packet,input.received_at);
  const valid=range?.algorithm==='Ed25519'&&reg.key&&await signatureOK(reg.key,range.signature,anchorMessage(packet,claim,parent,range));
  return {valid:!!valid,anchor_id:range?.anchor_id??'missing',kind:parent.kind,reason:reg.reason??'Invalid anchor signature'};
 })));
 const failures=checks.filter(c=>!c.valid),enough=parents.length===2&&parents.every(p=>Array.isArray(p.ranges)&&p.ranges.length>=4);
 const anchors={valid:enough&&failures.length===0,checked:checks.length,invalid:failures.length,signers:[...new Set(checks.filter(c=>c.valid).map(c=>c.anchor_id))],failures:failures.slice(0,4)};
 return {...base,mask,anchors,state:anchors.valid?'supported':'anchor_rejected'};
}
