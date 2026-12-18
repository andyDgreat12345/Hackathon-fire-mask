// Software-device fixture signer. Private keys are provided by a lease-bound server RPC,
// never a browser, public registry response, source file or measurement envelope.
import {bodyDigest,maskMessage,anchorMessage,messageBytes,b64url} from './lab-auth.mjs';
import {stablePacketJson} from './protocol.mjs';
const privateImports=new Map();
export async function createLabKey(role,subject_id){
 const pair=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 return {key_id:crypto.randomUUID(),role,subject_id,public_jwk:await crypto.subtle.exportKey('jwk',pair.publicKey),private_jwk:await crypto.subtle.exportKey('jwk',pair.privateKey)};
}
export async function labSigningKeys(rpc,run){
 let keys=await rpc('fm_pipeline_lab_signing_keys',{p_run:run.run_id,p_lease:run.lease_id});
 if(!keys.length){
  const subjects=[...Array.from({length:run.mask_count},(_,i)=>['mask','LAB-'+String(i+1).padStart(2,'0')]),...['A1','A2','A3','A4','A5'].map(a=>['anchor',a])];
  const generated=await Promise.all(subjects.map(([r,s])=>createLabKey(r,s)));
  await rpc('fm_pipeline_lab_register_keys',{p_run:run.run_id,p_lease:run.lease_id,p_keys:generated});
  keys=await rpc('fm_pipeline_lab_signing_keys',{p_run:run.run_id,p_lease:run.lease_id});
 }
 return keys;
}
async function sign(key,fields){
 if(!key)throw Error('fixture_signer_not_provisioned');
 if(!privateImports.has(key.key_id)){if(privateImports.size>512)privateImports.clear();privateImports.set(key.key_id,crypto.subtle.importKey('jwk',key.private_jwk,'Ed25519',false,['sign']));}
 return b64url(await crypto.subtle.sign('Ed25519',await privateImports.get(key.key_id),messageBytes(fields)));
}
export async function signLabFrame(frame,keys,challenge=null,{maskOnly=false}={}){
 const packet=frame.packet,raw_body=stablePacketJson(packet),sources=frame.sources.filter(s=>s?.kind!=='mask_auth');
 const key=keys.filter(k=>k.role==='mask'&&k.subject_id===packet.device_id).at(-1);
 const auth={kind:'mask_auth',algorithm:'Ed25519',key_id:key?.key_id,packet_digest:await bodyDigest(raw_body),
  challenge_id:challenge?.challenge_id??null,radio_tag_id:'radio-'+packet.device_id,checkpoint_id:sources.find(s=>s?.kind==='floor_checkpoint')?.checkpoint_id??null};
 auth.signature=await sign(key,maskMessage(packet,auth));
 if(!maskOnly)await Promise.all(sources.filter(s=>['checkpoint_placement','mask_ranging'].includes(s?.kind)).flatMap(parent=>(parent.ranges??[]).map(async range=>{
  const anchor=keys.filter(k=>k.role==='anchor'&&k.subject_id===range.anchor_id).at(-1);
  range.algorithm='Ed25519';range.key_id=anchor?.key_id;range.signature=await sign(anchor,anchorMessage(packet,auth,parent,range));
 })));
 return {...frame,raw_body,sources:[...sources,auth]};
}
// Post-signing faults belong only to the explicit simulation exercise.
export function authenticationFault(frame,run,keys){
 if(run.scenario!=='device_auth')return frame;
 const i=Number(frame.packet.device_id.slice(4)),a=frame.sources.find(s=>s.kind==='mask_auth');
 const audit=frame.sources.find(s=>s.kind==='checkpoint_placement');
 if(i===5){frame.packet.position.altitude_m+=8;frame.raw_body=stablePacketJson(frame.packet);}
 if(i===10)audit.ranges[0].distance_m+=4;
 if(i===15)a.key_id=keys.find(k=>k.role==='mask'&&k.subject_id==='LAB-16').key_id;
 if(i===20)a.challenge_id='00000000-0000-0000-0000-000000000000';
 if(i===25)frame.sources=frame.sources.filter(s=>s.kind!=='mask_auth');
 if(i===30)delete audit.ranges[0].signature;
 if(i===35)audit.ranges[0].key_id='00000000-0000-0000-0000-000000000000';
 if(i===45)audit.ranges[0].key_id=a.key_id;
 if(i===50)a.algorithm='none';
 return frame;
}
