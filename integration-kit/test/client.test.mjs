import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac, createHash} from 'node:crypto';
import {mkdtempSync, rmSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixtureReport, signRequest, validateReport} from '../../backends/supabase-v2/functions/firemask-v2/protocol.mjs';
import {withSpool, digest} from '../lib/spool.mjs';
import {exactAcknowledgement, flushSpool, sendItem, readSnapshot, validateMode} from '../lib/client.mjs';
import {mapFactoryJson} from '../lib/factory-adapter.mjs';

const config = {base:'https://fixture.invalid/functions/v1/firemask-v2',keyId:'fixture-key',secret:'a'.repeat(64),maxAttempts:2,deadlineMs:1000,sleep:async()=>{}};
const report = () => fixtureReport({deviceId:'DEMO-FACTORY-01',streamId:'client-fixture',seq:1});
const item = r => ({report:r,body:JSON.stringify(r),report_sha256:digest(JSON.stringify(r))});
const ack = (r,body,status=202) => ({status,body:{status:status===202?'accepted':'duplicate',device_id:r.device_id,stream_id:r.stream_id,seq:r.seq,source_mode:r.source_mode,report_sha256:digest(body),server_received_at:new Date().toISOString()}});

test('shared signer matches independent Node HMAC for exact bytes, target and key ID', async () => {
  const body = JSON.stringify(report()), request = {method:'POST',target:'/reports',keyId:'fixture-key',body};
  const canonical = ['firemask-v2-request','POST','/reports','fixture-key','',createHash('sha256').update(body).digest('hex')].join('\n');
  const expected = createHmac('sha256',config.secret).update(canonical).digest('hex');
  assert.equal(await signRequest(config.secret,request), expected);
  assert.notEqual(await signRequest(config.secret,{...request,body:body+' '}),expected);
  assert.notEqual(await signRequest(config.secret,{...request,target:'/snapshot'}),expected);
});

test('only exact accepted/duplicate acknowledgements authorize queue removal', () => {
  const r=report(), body=JSON.stringify(r), good=ack(r,body);
  assert.equal(exactAcknowledgement(good,r,body),true);
  assert.equal(exactAcknowledgement(ack(r,body,409),r,body),true);
  for (const change of [{seq:2},{device_id:'OTHER'},{stream_id:'other'},{source_mode:'device_live'},{report_sha256:'b'.repeat(64)},{server_received_at:'invalid'},{status:'ok'}]) assert.equal(exactAcknowledgement({...good,body:{...good.body,...change}},r,body),false);
  assert.equal(exactAcknowledgement({...good,status:200},r,body),false);
});

test('lost response after commit retries identical bytes and accepts exact duplicate; restart keeps receipt', async () => {
  const dir=mkdtempSync(join(tmpdir(),'firemask-kit-spool-')); let firstBody, calls=0;
  try {
    await withSpool(dir,async store => {
      store.bind({version:1,stream_id:'client-fixture'}); store.enqueue(report());
      const result=await flushSpool(store,{...config,transport:async(_url,options)=>{calls++; if(calls===1){firstBody=options.body;throw new Error('lost_after_commit');} assert.equal(options.body,firstBody);return ack(JSON.parse(options.body),options.body,409);}});
      assert.equal(result.pending,0); assert.equal(result.duplicate,1); assert.equal(result.attempts,2);
    });
    await withSpool(dir,async store=>{assert.equal(store.pending().length,0);assert.equal(store.manifest().stream_id,'client-fixture');});
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('mismatched ack and permanent reject preserve queued data after restart', async () => {
  const dir=mkdtempSync(join(tmpdir(),'firemask-kit-retain-'));
  try {
    await withSpool(dir,async store=>{store.enqueue(report()); const result=await flushSpool(store,{...config,transport:async()=>({status:202,body:{status:'accepted'}})});assert.equal(result.pending,1);assert.equal(result.attempts,2);assert.equal(result.stopped,'acknowledgement_mismatch');});
    await withSpool(dir,async store=>{assert.equal(store.pending().length,1);const result=await flushSpool(store,{...config,transport:async()=>({status:401,body:{}})});assert.equal(result.pending,1);assert.equal(result.attempts,1);assert.equal(result.stopped,'server_rejected_report');});
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('same sequence with changed content is blocked; stream/endpoint binding cannot change', async () => {
  const dir=mkdtempSync(join(tmpdir(),'firemask-kit-conflict-'));
  try {await withSpool(dir,async store=>{const r=report();store.bind({base:config.base,stream_id:r.stream_id});store.enqueue(r);assert.throws(()=>store.enqueue({...r,firmware_version:'changed'}),/sequence_content_conflict/);assert.throws(()=>store.bind({base:'https://other.invalid',stream_id:r.stream_id}),/spool_endpoint_or_stream_mismatch/);});}
  finally {rmSync(dir,{recursive:true,force:true});}
});

test('default sender rejects live modes; transient 503 retries and TLS/redirect failures stop', async () => {
  const r=report(); assert.throws(()=>validateMode({...r,source_mode:'gateway_live'}),/source_mode_not_allowed/);
  assert.equal((await sendItem(item(r),{...config,transport:async()=>({status:503,body:{}})})).outcome,'retry');
  for(const name of ['tls_verification_failed','redirect_rejected']) assert.equal((await sendItem(item(r),{...config,transport:async()=>{throw new Error(name);}})).outcome,'blocked');
});

test('snapshot uses separate signed GET domain without query; checks schema and requested device', async () => {
  const got=await readSnapshot({...config,transport:async(url,options)=>{assert.equal(url,config.base+'/snapshot');assert.equal(options.method,'GET');assert.ok(options.headers['x-firemask-time']);assert.equal(options.headers['x-firemask-signature'],await signRequest(config.secret,{method:'GET',target:'/snapshot',keyId:config.keyId,timestamp:options.headers['x-firemask-time'],body:''}));return {status:200,body:{schema_version:'firemask-v2',devices:[{device_id:'DEMO-FACTORY-01'}]}};}},'DEMO-FACTORY-01');assert.equal(got.devices.length,1);
  await assert.rejects(readSnapshot({...config,transport:async()=>({status:200,body:{status:'ok'}})}),/snapshot_not_confirmed/);
});

test('unverified factory mapping fails; known recorded fields retain null/fault and zero without inventing time', () => {
  const template=JSON.parse(readFileSync(new URL('../templates/factory-mapping.template.json',import.meta.url),'utf8'));
  assert.throws(()=>mapFactoryJson({},template,{streamId:'recorded-fixture',seq:1}),/factory_mapping_not_verified/);
  const mapping={...template,verified:true,reviewed_by:'isolated-test',mapping_reference:'synthetic-test-only',timestamp_path:['at'],firmware_path:null,channels:[{channel:'tvoc_ppb',value_path:['value'],state_path:['state'],unit:'ppb',scale:1,offset:0,states:{normal:'valid',fault:'invalid'}}]};
  const now=new Date().toISOString();
  const zero=mapFactoryJson({at:now,value:0,state:'normal'},mapping,{streamId:'recorded-fixture',seq:1});assert.equal(zero.observations[0].value,0);assert.equal(zero.source_mode,'recorded_capture');assert.equal(validateReport(zero).ok,true);
  const fault=mapFactoryJson({at:now,value:500,state:'fault'},mapping,{streamId:'recorded-fixture',seq:2});assert.equal(fault.observations[0].value,null);assert.equal(fault.observations[0].state,'invalid');
  const noTime=mapFactoryJson({value:0,state:'normal'},mapping,{streamId:'recorded-fixture',seq:3});assert.equal(noTime.sample_time,null);assert.equal(noTime.observations[0].value,null);assert.equal(noTime.observations[0].state,'invalid');
});
