import assert from 'node:assert/strict';
import {signRequest, fixtureReport, CHANNELS, PROFILE_ID} from './functions/firemask-v2/protocol.mjs';

process.stdin.setRawMode(true);
let input = '';
const readKeys = new Promise((resolve, reject) => {
  process.stdin.setEncoding('utf8');
  function read(chunk) {
    if (chunk.includes('\x03')) process.exit(130);
    input += chunk;
    if (input.length > 2048) reject(new Error('input_limit'));
    const end = input.search(/[\r\n]/);
    if (end < 0) return;
    process.stdin.off('data',read);
    process.stdin.setRawMode(false);
    process.stdin.pause();
    try {resolve(JSON.parse(input.slice(0,end)));} catch {reject(new Error('invalid_key_input'));}
  }
  process.stdin.on('data',read);
});
console.log('Ready for credential JSON on stdin (input is hidden).');
const keys = await readKeys;
const base = 'https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-v2';
async function send(target, keyId, value, appended = '') {
  const method = value ? 'POST' : 'GET';
  const body = value ? JSON.stringify(value) : '';
  const timestamp = keyId.startsWith('dashboard-') ? new Date().toISOString() : '';
  const signature = await signRequest(keys[keyId],{method,target,keyId,timestamp,body});
  const response = await fetch(base+target,{method,redirect:'error',signal:AbortSignal.timeout(12000),headers:{
    'content-type':'application/json','x-firemask-key-id':keyId,'x-firemask-time':timestamp,'x-firemask-signature':signature,
  },...(value ? {body:body+appended} : {})});
  return {status:response.status,data:await response.json()};
}
async function verify(label, expected, work) {
  const result = await work;
  assert.ok(expected.includes(result.status), label + ' failed with HTTP ' + result.status + ' ' + (result.data.reason ?? ''));
  console.log(label + ' — HTTP ' + result.status);
  return result.data;
}

const admin = 'dashboard-admin', read = 'dashboard-read', ingest = 'demo-ingest';
const slot = {
  operation_id:'factory-v2-registration',actor:'cloud-provisioning',device_id:'FACTORY-01',label:'Factory mask',
  profile_id:PROFILE_ID,source_mode:'gateway_live',issuer_id:null,credential_id:null,ingest_enabled:false,capability_state:'intended',
  hardware_revision:null,firmware_version:null,enabled_channels:Object.keys(CHANNELS),position_enabled:false,
};
const demo = {...slot,operation_id:'demo-v2-registration',device_id:'DEMO-FACTORY-01',label:'Demonstration mask',source_mode:'synthetic_fixture',
  issuer_id:'demo-issuer',credential_id:ingest,ingest_enabled:true,capability_state:'documented'};
await verify('Register factory device with intake disabled',[200,201],send('/admin/devices',admin,slot));
await verify('Register separate simulation device',[200,201],send('/admin/devices',admin,demo));
const packet = fixtureReport({streamId:'hosted-check-'+Date.now()});
packet.events.push({event_id:'demo-alarm-press',kind:'alarm_button',state:'pressed',occurred_at:packet.sample_time});
await verify('Reject modified body',[401],send('/reports',ingest,packet,' '));
await verify('Reject fixture credential on factory record',[403],send('/reports',ingest,{...packet,device_id:slot.device_id}));
const accepted = await verify('Store simulated report',[202],send('/reports',ingest,packet));
const duplicate = await verify('Acknowledge exact retry once',[409],send('/reports',ingest,packet));
assert.equal(accepted.report_sha256,duplicate.report_sha256);
assert.equal(duplicate.status,'duplicate');
await verify('Reject changed report at same sequence',[422],send('/reports',ingest,{...packet,firmware_version:'changed'}));
const {devices} = await verify('Read private snapshot',[200],send('/snapshot',read));
const factory = devices.find(d=>d.device_id===slot.device_id);
assert.equal(factory.connection.state,'planned');
assert.equal(factory.last_received_at,null);
const sample = devices.find(d=>d.device_id===demo.device_id);
assert.equal(sample.connection.state,'simulated');
assert.equal(sample.channels.find(c=>c.channel==='ambient_temperature_c').value,null);
const history = await verify('Read stored simulated history',[200],send('/history?device_id=DEMO-FACTORY-01&limit=50',read));
assert.ok(history.observations.length>=3 && history.observations.every(o=>o.source_mode==='synthetic_fixture'));
const empty = await verify('Confirm factory history is empty',[200],send('/history?device_id=FACTORY-01&limit=50',read));
assert.deepEqual(empty.observations,[]);
await verify('Record demo maintenance',[200,201],send('/admin/maintenance',admin,
  {operation_id:'hosted-demo-inspection',actor:'cloud-provisioning',device_id:demo.device_id,kind:'inspection',installed_at:null,expires_at:null,expiry_basis:'unknown'}));
const fault = sample.faults[0];
await verify('Acknowledge simulated sensor fault',[200,201],send('/admin/faults/ack',admin,
  {operation_id:'hosted-demo-ack-'+fault.id,actor:'cloud-provisioning',device_id:demo.device_id,fault_id:fault.id}));
console.log('Hosted data path passed.');
