#!/usr/bin/env node
import {configureTransport} from "./transport.mjs";
import {spawn} from 'node:child_process';
import {createReadStream,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {canonicalSigningString,createFrameBuffer,signCanonical} from '../lib/wire.ts';
import {createStateStore} from './store.mjs';
export {createStateStore} from './store.mjs';
export const SITE_ORIGIN='https://firemask-building-pilot.secretjam1.chatgpt.site';
export function assertHttpsEndpoint(endpoint) {
  const u=new URL(endpoint);
  if(u.protocol!=='https:'||u.username||u.password||u.hash)throw new Error('endpoint_must_be_https_without_credentials');
  return u;
}
export function isExactOrigin(endpoint,origin=SITE_ORIGIN){const u=assertHttpsEndpoint(endpoint);return origin===SITE_ORIGIN&&u.origin===SITE_ORIGIN&&u.pathname==='/api/gateway/ingest'&&!u.search;}
export function classifyResponse(status){return status>=200&&status<300?'accepted':status===409?'duplicate':[400,413,422].includes(status)?'permanent_reject':'retry';}
export function createSampler(intervalMs){let last=-Infinity;return {shouldSample(now){if(now-last<intervalMs)return false;last=now;return true;}};}
export async function sendEvent(event,{endpoint,secret,sitesToken,fetchImpl=fetch,timeoutMs=5000}){
  assertHttpsEndpoint(endpoint);
  if(!secret)throw new Error('missing_device_secret');
  if(sitesToken&&!isExactOrigin(endpoint))throw new Error('sites_token_target_mismatch');
  const signature=await signCanonical(secret,canonicalSigningString(event));
  const headers={'content-type':'application/json','x-firemask-signature':signature};
  if(sitesToken)headers['OAI-Sites-Authorization']=`Bearer ${sitesToken}`;
  const r=await fetchImpl(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.floor(timeoutMs))),headers,body:JSON.stringify(event)});
  let outcome=classifyResponse(r.status);
  if(outcome==='accepted'||outcome==='duplicate'){
    let body;try{body=await r.json();}catch{body=null;}
    if(body?.status!==(outcome==='accepted'?'accepted':'duplicate')||body?.event_id!==event.event_id||body?.seq!==event.seq)outcome='retry';
  }
  return {outcome,status:r.status};
}
export async function drainQueue(store,config,deadline=Date.now()+10000){
  let backoff=config.retryBaseMs??200;
  while(store.pendingCount()&&Date.now()<deadline){
    const event=store.pending()[0];let result;
    try{result=await sendEvent(event,{...config,timeoutMs:Math.min(config.timeoutMs??5000,deadline-Date.now())});}catch{result={outcome:'retry'};}
    const counter={accepted:'sent',duplicate:'duplicatesAcked',permanent_reject:'permanentRejects'}[result.outcome];
    if(counter){store.acknowledge(event.seq,counter);backoff=config.retryBaseMs??200;continue;}
    store.recordRetry();
    const wait=Math.min(backoff,Math.max(0,deadline-Date.now()));
    if(wait)await new Promise(r=>setTimeout(r,wait));
    backoff=Math.min(backoff*2,config.retryMaxMs??2000);
  }
}
export function parseArgs(argv){
  const o={intervalMs:1000,maxSpoolBytes:2*1024*1024,maxRawBytes:8*1024*1024,durationMs:30000,drainMs:5000};
  const fields={'--port':'port','--capture':'capture','--source':'source','--endpoint':'endpoint','--device-id':'deviceId','--stream-id':'streamId','--secret-file':'secretFile','--sites-token-file':'sitesTokenFile','--spool-dir':'spoolDir','--interval-ms':'intervalMs','--duration-ms':'durationMs','--drain-ms':'drainMs','--max-spool-bytes':'maxSpoolBytes','--max-raw-bytes':'maxRawBytes'};
  for(let i=0;i<argv.length;i++){
    if(argv[i]==='--stdin'){o.stdin=true;continue;}
    const field=fields[argv[i]];if(!field)throw new Error('unknown_argument');
    const value=argv[++i];if(!value||value.startsWith('--'))throw new Error('missing_argument_value');
    o[field]=['intervalMs','durationMs','drainMs','maxSpoolBytes','maxRawBytes'].includes(field)?Number(value):value;
  }
  if([o.port,o.capture,o.stdin].filter(Boolean).length!==1)throw new Error('exactly_one_source_required');
  if(o.port){if(o.source&&o.source!=='live_usb')throw new Error('serial_source_must_be_live_usb');o.source='live_usb';}
  else if(!['recorded_capture','synthetic_fixture'].includes(o.source))throw new Error('fixture_requires_nonlive_source');
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(o.streamId??''))throw new Error('invalid_stream_id');
  if(o.deviceId!=='DEV-3DP-01')throw new Error('invalid_device_id');
  for(const [key,min,max] of [['intervalMs',1000,60000],['durationMs',1,3600000],['drainMs',1,60000],['maxSpoolBytes',1024,16*1024*1024],['maxRawBytes',1024,32*1024*1024]])if(!Number.isSafeInteger(o[key])||o[key]<min||o[key]>max)throw new Error(`invalid_${key}`);
  if(!o.secretFile||!o.endpoint)throw new Error('missing_connection_configuration');
  assertHttpsEndpoint(o.endpoint);
  if(o.sitesTokenFile&&!isExactOrigin(o.endpoint))throw new Error('sites_token_target_mismatch');
  o.spoolDir??=path.join(process.cwd(),'.runtime');return o;
}
export function readSecretFile(file){const s=readFileSync(file,'utf8').trim();if(!s)throw new Error('empty_credential_file');return s;}
export async function runGateway(options){
  const restore=options.fetchImpl?()=>{}:configureTransport();
  try{return await runGatewayWithTransport(options);}finally{restore();}
}
async function runGatewayWithTransport(options){
  const secret=readSecretFile(options.secretFile),sitesToken=options.sitesTokenFile?readSecretFile(options.sitesTokenFile):null;
  const config={...options,secret,sitesToken};
  const store=createStateStore(options.spoolDir,options.streamId,options,options.source),sampler=createSampler(options.intervalMs),buffer=createFrameBuffer();
  let stopping=false,child=null,input=null,timer=null,senderError=null;
  const stop=()=>{stopping=true;if(child)child.kill('SIGTERM');else if(input&&input!==process.stdin)input.destroy();else if(input===process.stdin)input.destroy();};
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
  const sender=(async()=>{while(!stopping){await drainQueue(store,config,Date.now()+options.drainMs);if(!stopping)await new Promise(r=>setTimeout(r,50));}})().catch(e=>{senderError=e;stop();});
  let inputError=null;
  try {
    if(options.port){
      child=spawn('python3',[fileURLToPath(new URL('./serial-reader.py',import.meta.url)),options.port,String(options.durationMs)],{stdio:['ignore','pipe','pipe']});
      // Keep diagnostics bounded and omit local paths/raw serial bytes.
      let serialError='';child.stderr.on('data',b=>{serialError=(serialError+b.toString()).slice(-1024);});
      const exited=new Promise((resolve,reject)=>{child.once('error',()=>reject(new Error('serial_reader_start_failed')));child.once('close',(code,signal)=>code===0||signal==='SIGTERM'?resolve():reject(new Error('serial_reader_failed')));});
      // Register rejection before consuming stdout to prevent an unhandled rejection.
      exited.catch(()=>{});input=child.stdout;
      for await(const chunk of input) consume(chunk);
      await exited;
    } else {
      input=options.capture?createReadStream(options.capture):process.stdin;
      timer=setTimeout(stop,options.durationMs);
      for await(const chunk of input)consume(Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk));
    }
  }catch(e){inputError=e;}finally{
    stopping=true;if(timer)clearTimeout(timer);if(child&&!child.killed)child.kill('SIGTERM');
    await sender;
    try{await drainQueue(store,config,Date.now()+options.drainMs);}catch(e){senderError??=e;}
    const summary={...store.state.counters,backlogRemaining:store.pendingCount(),partialBytes:buffer.remainder().length};
    store.close();process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);
    if(inputError||senderError)throw inputError??senderError;
    return summary;
  }
  function consume(chunk){
    const now=Date.now(),at=new Date(now).toISOString();
    store.appendChunk(chunk,at);
    for(const f of buffer.push(chunk.toString('latin1'))){
      store.bump('framesRead');
      if(!f.ok){store.bump('rejectedFrames');continue;}
      if(!sampler.shouldSample(now)){store.bump('skippedByCadence');continue;}
      store.bump('sampled');
      store.enqueueWithSeq(seq=>({device_id:options.deviceId,stream_id:options.streamId,seq,event_id:`${options.streamId}:${seq}`,source_mode:options.source,raw_sample:f.raw,host_received_at:at,device_time_text:null}));
    }
  }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  runGateway(parseArgs(process.argv.slice(2))).then(counters=>console.log(JSON.stringify({counters}))).catch(()=>{console.error('Gateway stopped: check the port/configuration; queued data remains on disk.');process.exitCode=1;});
}
