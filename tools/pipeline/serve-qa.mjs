// Local-only integration server for manual browser QA. Never included in Site runtime.
import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pipelineHarness} from '../../backends/supabase-v2/pipeline-harness.mjs';
import {simulateBatch} from '../../backends/supabase-v2/functions/firemask-v2/worker.mjs';
import {advanceLab} from '../../backends/supabase-v2/functions/firemask-v2/lab-worker.mjs';
const require=createRequire(resolve('package.json'));
const {Miniflare}=require('miniflare');
const h=await pipelineHarness({automatic:true});
const mf=new Miniflare({modulesRoot:resolve('dist/server'),
  modules:['index.js',...readdirSync('dist/server',{recursive:true}).filter(p=>p!=='index.js'&&/\.m?js$/.test(p))].map(path=>({type:'ESModule',path:resolve('dist/server',path)})),
  compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],host:'127.0.0.1',
  assets:{directory:resolve('dist/client'),routerConfig:{has_user_worker:true}},d1Databases:{DB:'pipeline-manual-qa'},
  bindings:{FIREMASK_V2_READ_SECRET:h.keys['dashboard-read'],FIREMASK_V2_ADMIN_SECRET:h.keys['dashboard-admin'],FIREMASK_V2_OPERATOR_EMAIL:'operator@example.invalid'},
  outboundService:async request=>{
    assert.equal(new URL(request.url).origin,'https://rwjegnjgjmbrbczzcirj.supabase.co');
    const body=request.method==='GET'?null:await request.text();
    const response=await h.handler(new Request(request.url,{method:request.method,headers:request.headers,...(body?{body}:{})}));
    return new Response(await response.arrayBuffer(),{status:response.status,headers:response.headers});
  },
});
await mf.ready;
let origin,sending=false;
const server=createServer(async(req,res)=>{
  try{
    const chunks=[];let size=0;for await(const b of req){size+=b.length;if(size>16384)throw new Error('request_limit');chunks.push(b);}
    const headers={...req.headers,'oai-authenticated-user-id':'local-manual-qa','oai-authenticated-user-email':'operator@example.invalid'};
    delete headers.host;
    const response=await mf.dispatchFetch(origin+req.url,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch(e){res.writeHead(500);res.end('Local QA request failed');console.error(e.message);}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+server.address().port;
const timer=setInterval(()=>{
  if(sending)return;sending=true;
  void (async()=>{await advanceLab(h.rpc,{ticks:1});await simulateBatch(h.rpc,{projectUrl:h.base,batchSize:1,fetcher:(url,options)=>h.handler(new Request(url,options))});})()
    .catch(e=>console.error(e.message)).finally(()=>{sending=false;});
},1150);
console.log('LOCAL QA ONLY — production Worker + real receiver + isolated PostgreSQL.');
console.log(origin+'/shenzhen');
async function close(){clearInterval(timer);server.close();await mf.dispose();while(sending)await new Promise(r=>setTimeout(r,50));await h.db.close();process.exit(0);}
process.on('SIGINT',close);process.on('SIGTERM',close);
