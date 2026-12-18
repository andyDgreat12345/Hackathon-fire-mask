import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { signRequest, validateReport } from '../../backends/supabase-v2/functions/firemask-v2/protocol.mjs';
import { exactAcknowledgement } from '../../integration-kit/lib/client.mjs';
import { replay } from '../../lib/shenzhen/replay.mjs';
import { scenarios } from '../../lib/shenzhen/replay-data.mjs';
import { DEVICE_ID, ISSUER_ID, KEY_ID, makeWireReport } from './wire-report.mjs';

function readKeys() {
  return new Promise(resolve => {
    process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    let input='';
    const read=chunk=>{
      if (chunk.includes('\x03')) process.exit(130);
      input+=chunk;
      if(input.length>1024) process.exit(1);
      if(!/[\r\n]/.test(input))return;
      process.stdin.off('data',read);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      resolve(JSON.parse(input.trim()));
    };
    process.stdin.on('data',read);
    console.log('Ready for credential JSON on stdin (input is hidden).');
  });
}

const base='https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-v2';
const keys=await readKeys();
async function call(method,target,keyId,payload) {
  const body=payload===undefined?'':JSON.stringify(payload);
  const timestamp=keyId.startsWith('dashboard-')?new Date().toISOString():'';
  const signature=await signRequest(keys[keyId],{method,target,keyId,timestamp,body});
  const start=performance.now();
  const response=await fetch(base+target,{method,redirect:'error',signal:AbortSignal.timeout(12000),headers:{
    'content-type':'application/json','x-firemask-key-id':keyId,'x-firemask-time':timestamp,'x-firemask-signature':signature,
  }, ...(method==='POST'?{body}:{})});
  const data=await response.json();
  return {status:response.status,data,body,ms:performance.now()-start};
}

const registration=await call('POST','/admin/devices','dashboard-admin',{
  operation_id:'shenzhen-simulator-registration-v1',actor:'firemask-demo-operator',
  device_id:DEVICE_ID,label:'Shenzhen simulated mask',profile_id:'factory-intended-v1',
  source_mode:'synthetic_fixture',issuer_id:ISSUER_ID,credential_id:KEY_ID,ingest_enabled:true,
  capability_state:'documented',hardware_revision:null,firmware_version:'shenzhen-replay-v1',
  enabled_channels:['tvoc_ppb','battery_percent'],position_enabled:true,
});
assert.ok([200,201].includes(registration.status),JSON.stringify(registration.data));
const reportRows=[];
const elapsed=[];
const duplicates=[];
for(const scenario of scenarios){
  const streamId='benchmark-'+scenario.id+'-'+randomUUID();
  const points = scenario.id==='dropout'?[0,9,scenario.sos,23,scenario.seconds] :
    scenario.id==='ambiguous'?[0,4,scenario.sos,18]:[0,5,scenario.sos,scenario.seconds];
  for(const step of points) {
    const report=makeWireReport(replay(scenario,step,'median').frame,{time:new Date().toISOString(),streamId});
    assert.equal(validateReport(report).ok,true);
    const upload=await call('POST','/reports',KEY_ID,report);
    assert.equal(upload.status,202,JSON.stringify(upload.data));
    assert.ok(exactAcknowledgement({status:upload.status,body:upload.data},report,upload.body));
    const history=await call('GET','/history?device_id='+DEVICE_ID+'&limit=50','dashboard-read');
    assert.equal(history.status,200);
    const expected=report.observations[0];
    assert.ok(history.data.observations.some(item=>item.source_mode==='synthetic_fixture'&&item.seq===report.seq&&
      item.channel===expected.channel&&item.sample_time===report.sample_time&&item.value===expected.value));
    const snapshot=await call('GET','/snapshot','dashboard-read');
    assert.equal(snapshot.status,200);
    const record=snapshot.data.devices.find(item=>item.device_id===DEVICE_ID);
    assert.equal(record.position.fix_valid,report.position.fix_valid);
    assert.equal(record.channels.find(c=>c.channel==='tvoc_ppb').value,expected.value);
    if (report.events.length) {
      assert.ok(record.events.some(event=>event.kind==='manual_alarm'&&event.occurred_at===report.sample_time));
      const duplicate=await call('POST','/reports',KEY_ID,report);
      assert.equal(duplicate.status,409);
      assert.ok(exactAcknowledgement({status:duplicate.status,body:duplicate.data},report,duplicate.body));
      const after=await call('GET','/snapshot','dashboard-read');
      const events=after.data.devices.find(d=>d.device_id===DEVICE_ID).events;
      assert.equal(events.filter(e=>e.kind==='manual_alarm'&&e.occurred_at===report.sample_time).length,1);
      duplicates.push(scenario.id);
    }
    reportRows.push({scenario:scenario.id,replay_second:step,stream_id:streamId,sequence:report.seq,fix_valid:report.position.fix_valid,
      sos:!!report.events.length,upload_ms:upload.ms,history_ms:history.ms,snapshot_ms:snapshot.ms});
    elapsed.push(upload.ms);
    console.log(scenario.id+' '+step+'s · matched upload, history and snapshot');
    await wait(1100);
  }
}

const metrics=arr=>{
  const s=[...arr].sort((a,b)=>a-b);
  return {n:s.length,p50_ms:Math.round(s[Math.ceil(s.length*.5)-1]),
    p95_ms:Math.round(s[Math.ceil(s.length*.95)-1]),max_ms:Math.round(s.at(-1))};
};
const out={sample_source:'synthetic_fixture',environment:'Hosted Firemask v2 receiver and database; one sequential sender',
  captured_at:new Date().toISOString(),upload:metrics(elapsed),
  history:metrics(reportRows.map(x=>x.history_ms)),snapshot:metrics(reportRows.map(x=>x.snapshot_ms)),
  duplicate_sos_scenarios:duplicates,rows:reportRows};
writeFileSync(process.argv[2],JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({upload:out.upload,history:out.history,snapshot:out.snapshot,duplicate_sos_scenarios:duplicates}));
