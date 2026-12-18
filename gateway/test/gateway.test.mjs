import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createStateStore,drainQueue,parseArgs,runGateway,sendEvent,SITE_ORIGIN} from '../gateway.mjs';
import {parseWireFrame,createFrameBuffer,canonicalSigningString,verifySignature,computeLiveStatus} from '../../lib/wire.ts';
const limits={maxSpoolBytes:10000,maxRawBytes:10000};
const event=(seq,source='synthetic_fixture')=>({device_id:'DEV-3DP-01',stream_id:'test',seq,event_id:`test:${seq}`,source_mode:source,raw_sample:'0',host_received_at:new Date().toISOString(),device_time_text:null});
const temp=t=>{const dir=mkdtempSync(path.join(tmpdir(),'firemask-gateway-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;};
const ack=(e,status=202)=>new Response(JSON.stringify({status:status===409?'duplicate':'accepted',seq:e.seq,event_id:e.event_id}),{status});

test('wire grammar rejects invented fields and preserves complete ASCII tokens',()=>{
 for(const s of ['0','00042','65535'])assert.equal(parseWireFrame(s).ok,true);
 for(const s of ['','65536','-1','+1','1.5','１２','a','1\n2'])assert.equal(parseWireFrame(s).ok,false,s);
 const b=createFrameBuffer();assert.deepEqual(b.push('12'),[]);assert.equal(b.push('3\r\n9\n0')[0].value,123);assert.equal(b.remainder(),'0');
 b.push('x'.repeat(9000));assert.ok(b.remainder().length<4097);assert.equal(b.push('\n')[0].ok,false);
});
test('freshness needs both clocks; old backlog and future clocks cannot be live',()=>{
 const now=Date.now(),at=ms=>new Date(ms).toISOString();
 assert.equal(computeLiveStatus(at(now-1000),now,at(now-500)).status,'live_recent');
 assert.equal(computeLiveStatus(at(now-180000),now,at(now)).status,'offline');
 assert.equal(computeLiveStatus(at(now+1000),now,at(now)).status,'no_live_data');
 assert.equal(computeLiveStatus(at(now),now,null).status,'no_live_data');
});
test('transactional spool survives abrupt process death with sequence and counters',t=>{
 const dir=temp(t),url=new URL('../store.mjs',import.meta.url).href;
 const script=`import {createStateStore} from ${JSON.stringify(url)};const s=createStateStore(process.argv[1],'test',${JSON.stringify(limits)},'synthetic_fixture');s.enqueueWithSeq(seq=>(${event.toString()})(seq));s.bump('framesRead',12);process.kill(process.pid,'SIGKILL');`;
 const result=spawnSync(process.execPath,['--input-type=module','-e',script,dir]);assert.equal(result.signal,'SIGKILL');
 const s=createStateStore(dir,'test',limits,'synthetic_fixture');assert.equal(s.state.nextSeq,2);assert.equal(s.state.counters.framesRead,12);assert.equal(s.pendingCount(),1);s.close();
 assert.throws(()=>createStateStore(dir,'test',limits,'live_usb'),/source_cannot_change/);
 assert.throws(()=>createStateStore(dir,'../escape',limits,'synthetic_fixture'),/stream_id/);
});
test('overflow counters are durable; full spool does not burn sequence',t=>{
 const dir=temp(t),bound={maxSpoolBytes:300,maxRawBytes:2};let s=createStateStore(dir,'test',bound,'synthetic_fixture');
 assert.equal(s.enqueueWithSeq(seq=>event(seq)).ok,true);assert.equal(s.enqueueWithSeq(seq=>event(seq)).ok,false);
 s.appendChunk(Buffer.from([0xff,10,0]),new Date().toISOString());s.close();
 s=createStateStore(dir,'test',bound,'synthetic_fixture');assert.equal(s.state.nextSeq,2);assert.equal(s.state.counters.spoolOverflow,1);assert.equal(s.state.counters.rawDropped,1);s.close();
});
test('acknowledging a sent row preserves concurrent enqueue and retry backlog',async t=>{
 const dir=temp(t),s=createStateStore(dir,'test',limits,'synthetic_fixture');s.enqueueWithSeq(seq=>event(seq));
 let release,started;const waiting=new Promise(r=>{release=r;}),seen=new Promise(r=>{started=r;});
 const pending=drainQueue(s,{endpoint:'https://example.test/ingest',secret:'test-only',retryBaseMs:2,retryMaxMs:4,fetchImpl:async(_u,init)=>{const e=JSON.parse(init.body);if(e.seq===1){started();await waiting;return ack(e);}throw new Error('offline');}},Date.now()+100);
 await seen;s.enqueueWithSeq(seq=>event(seq));release();await pending;
 assert.equal(s.state.counters.sent,1);assert.deepEqual(s.pending().map(e=>e.seq),[2]);s.close();
 const reopened=createStateStore(dir,'test',limits,'synthetic_fixture');assert.equal(reopened.state.nextSeq,3);assert.deepEqual(reopened.pending().map(e=>e.seq),[2]);reopened.close();
});
test('HMAC, private Site bearer, redirect refusal and exact acknowledgement',async()=>{
 const e=event(1);let called=false;
 const r=await sendEvent(e,{endpoint:SITE_ORIGIN+'/api/gateway/ingest',secret:'test-only',sitesToken:'fixture-bearer',fetchImpl:async(u,init)=>{called=true;assert.equal(init.redirect,'error');assert.equal(init.headers['OAI-Sites-Authorization'],'Bearer fixture-bearer');assert.equal(await verifySignature('test-only',canonicalSigningString(e),init.headers['x-firemask-signature']),true);return ack(e);}});
 assert.equal(called,true);assert.equal(r.outcome,'accepted');
 await assert.rejects(sendEvent(e,{endpoint:'https://evil.test/api/gateway/ingest',secret:'x',sitesToken:'fixture-bearer'}),/target_mismatch/);
 for(const response of [new Response('login',{status:200}),new Response('{}',{status:409}),ack({...e,seq:2})])assert.equal((await sendEvent(e,{endpoint:'https://example.test/ingest',secret:'x',fetchImpl:async()=>response})).outcome,'retry');
});
test('fixture EOF exits, forwards loaded secret, preserves exact bytes including partial frame',async t=>{
 const dir=temp(t),capture=path.join(dir,'capture.bin'),key=path.join(dir,'fixture.key');
 const bytes=Buffer.from([0xff,13,10,48,13,10,49]);writeFileSync(capture,bytes);writeFileSync(key,'test-only');let sent=0;
 const counters=await runGateway({...limits,port:null,capture,secretFile:key,source:'recorded_capture',spoolDir:dir,streamId:'test',deviceId:'DEV-3DP-01',intervalMs:1000,durationMs:1000,drainMs:50,endpoint:'https://example.test/ingest',fetchImpl:async(_u,init)=>{const e=JSON.parse(init.body);assert.equal(await verifySignature('test-only',canonicalSigningString(e),init.headers['x-firemask-signature']),true);sent++;return ack(e);}});
 assert.equal(sent,1);assert.equal(counters.sent,1);assert.equal(counters.rejectedFrames,1);assert.equal(counters.partialBytes,1);
 const db=new DatabaseSync(path.join(dir,'spool-test.sqlite'));const hex=db.prepare('SELECT bytes_hex FROM raw_chunks ORDER BY id').all().map(r=>r.bytes_hex).join('');assert.equal(hex,bytes.toString('hex'));db.close();
});
test('bounded EOF retains failed network data instead of pretending success',async t=>{
 const dir=temp(t),capture=path.join(dir,'capture'),key=path.join(dir,'key');writeFileSync(capture,'1\n');writeFileSync(key,'test-only');const started=Date.now();
 const c=await runGateway({...limits,capture,secretFile:key,source:'synthetic_fixture',spoolDir:dir,streamId:'test',deviceId:'DEV-3DP-01',intervalMs:1000,durationMs:1000,drainMs:50,endpoint:'https://example.test/ingest',retryBaseMs:2,retryMaxMs:4,fetchImpl:async()=>new Response('unavailable',{status:503})});
 assert.equal(c.backlogRemaining,1);assert.equal(c.sent,0);assert.ok(c.retries>0);assert.ok(Date.now()-started<1500);
});
test('CLI prevents live fixture labels, unsafe paths and invalid cadence',()=>{
 const args=['--capture','fixture','--source','recorded_capture','--endpoint','https://example.test/x','--device-id','DEV-3DP-01','--stream-id','test','--secret-file','key'];
 assert.equal(parseArgs(args).source,'recorded_capture');
 assert.throws(()=>parseArgs([...args,'--source','live_usb']),/nonlive/);
 assert.throws(()=>parseArgs([...args,'--stream-id','../escape']),/stream_id/);
 assert.throws(()=>parseArgs([...args,'--interval-ms','NaN']),/intervalMs/);
 assert.throws(()=>parseArgs([...args,'--sites-token-file','key']),/target_mismatch/);
});

test('transport reuses enabled macOS HTTPS proxy without overriding explicit configuration',async()=>{
 const {proxyEnvironment}=await import('../transport.mjs');
 const text='<dictionary> {\n  HTTPSEnable : 1\n  HTTPSProxy : 127.0.0.1\n  HTTPSPort : 58591\n}';
 assert.equal(proxyEnvironment({},'darwin',()=>text).HTTPS_PROXY,'http://127.0.0.1:58591');
 assert.equal(proxyEnvironment({HTTPS_PROXY:'http://explicit:1234'},'darwin',()=>{throw new Error('must not inspect system');}).HTTPS_PROXY,'http://explicit:1234');
 assert.equal(proxyEnvironment({},'darwin',()=>text.replace('HTTPSEnable : 1','HTTPSEnable : 0')).HTTPS_PROXY,undefined);
 assert.equal(proxyEnvironment({},'linux',()=>text).HTTPS_PROXY,undefined);
 assert.throws(()=>proxyEnvironment({},'darwin',()=>text.replace('127.0.0.1','evil@other')),/invalid_system_https_proxy/);
});
