import assert from 'node:assert/strict';
import {readdirSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pipelineHarness} from '../../backends/supabase-v2/pipeline-harness.mjs';
import {simulateBatch} from '../../backends/supabase-v2/functions/firemask-v2/worker.mjs';
const require=createRequire(resolve('package.json'));
const {Miniflare}=require('miniflare');
const {chromium}=require(process.env.FIREMASK_PLAYWRIGHT_MODULE??'playwright');
const output=process.argv[2];assert.ok(output,'Pass the output directory');
const h=await pipelineHarness({automatic:true});
const mf=new Miniflare({modulesRoot:resolve('dist/server'),
  modules:['index.js',...readdirSync('dist/server',{recursive:true}).filter(p=>p!=='index.js'&&/\.m?js$/.test(p))].map(path=>({type:'ESModule',path:resolve('dist/server',path)})),
  compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],host:'127.0.0.1',
  assets:{directory:resolve('dist/client'),routerConfig:{has_user_worker:true}},d1Databases:{DB:'pipeline-browser'},
  bindings:{FIREMASK_V2_READ_SECRET:h.keys['dashboard-read'],FIREMASK_V2_ADMIN_SECRET:h.keys['dashboard-admin'],FIREMASK_V2_OPERATOR_EMAIL:'operator@example.invalid'},
  outboundService:async request=>{
    assert.equal(new URL(request.url).origin,'https://rwjegnjgjmbrbczzcirj.supabase.co');
    const body=request.method==='GET'?null:await request.text();
    const response=await h.handler(new Request(request.url,{method:request.method,headers:request.headers,...(body?{body}:{})}));
    return new Response(await response.arrayBuffer(),{status:response.status,headers:response.headers});
  },
});
let browser,timer,sending=false;
const auth={'oai-authenticated-user-id':'local-pipeline-qa','oai-authenticated-user-email':'operator@example.invalid'};
const evidence={environment:'Local production Worker + real handler and isolated PGlite; local test identity',checks:[]};
try{
  const url=(await mf.ready).origin;
  assert.equal((await fetch(url+'/api/shenzhen/pipeline')).status,401);
  assert.equal((await fetch(url+'/api/shenzhen/pipeline',{method:'POST',headers:{...auth,'content-type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(url+'/api/shenzhen/pipeline',{method:'POST',headers:{...auth,'oai-authenticated-user-email':'viewer@example.invalid',origin:url,'content-type':'application/json'},body:'{}'})).status,403);
  evidence.checks.push('Anonymous read, missing origin and non-operator mutations rejected');
  timer=setInterval(()=>{
    if(sending)return;sending=true;
    void simulateBatch(h.rpc,{projectUrl:h.base,batchSize:1,fetcher:(url,options)=>h.handler(new Request(url,options))})
      .finally(()=>{sending=false;});
  },1150);
  browser=await chromium.launch({headless:true,executablePath:process.env.FIREMASK_CHROME_PATH??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const context=await browser.newContext({extraHTTPHeaders:auth,viewport:{width:1380,height:1000}});
  let page=await context.newPage();const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push(r.url()));page.setDefaultTimeout(45000);
  await page.goto(url+'/shenzhen');
  await page.getByRole('heading',{name:'Mask readings → cloud → map'}).waitFor();
  await page.getByRole('region',{name:'Cloud-driven 3D map'}).locator('canvas').waitFor();
  await page.getByRole('button',{name:'Start cloud stream',exact:true}).click();
  const result=page.getByRole('region',{name:'Cloud results'});
  await result.getByText('Demo Tower B',{exact:true}).waitFor();
  await result.getByText(/Floor[s]? .*8/).waitFor();
  evidence.checks.push('Signed samples created saved floor estimates and updated 3D map automatically');
  const cases=page.getByRole('region',{name:'Automatic SOS cases'});
  await cases.getByText('Test SOS · SIM-SHENZHEN-01',{exact:true}).waitFor();
  await result.getByText('GPS fix unavailable',{exact:true}).waitFor();
  const side=page.getByRole('complementary',{name:'Cloud analysis evidence'});
  assert.match(await side.innerText(),/Last known floor[\s\S]*8/i);
  await cases.getByRole('button',{name:/Test SOS · SIM-SHENZHEN-01/}).click();
  await side.getByRole('heading',{name:'Evidence at SOS'}).waitFor();
  await cases.getByRole('button',{name:/Acknowledge SOS/}).click();
  await cases.getByText(/Acknowledged/).waitFor();
  await page.screenshot({path:output+'/AUTOMATIC-PIPELINE-DESKTOP.png',fullPage:true});
  evidence.checks.push('GPS loss preserved last-known floor; SOS appeared and acknowledgement persisted');
  const before=(await h.rpc('fm_pipeline_snapshot')).devices[0].seq;
  await page.close();
  await new Promise(resolve=>setTimeout(resolve,5000));
  const after=(await h.rpc('fm_pipeline_snapshot')).devices[0].seq;
  assert.ok(after>before,'Sender must continue when the browser page closes');
  evidence.closed_page_progress={before,after};
  page=await context.newPage();page.setDefaultTimeout(45000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url+'/shenzhen');
  await page.getByRole('region',{name:'Automatic SOS cases'}).getByText(/Acknowledged/).waitFor();
  const current=page.getByRole('region',{name:'Cloud results'});
  await current.getByText(/Floor[s]? .*8/).waitFor();
  evidence.checks.push('Reload restored the saved SOS and acknowledgement; location recovered');
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.getByRole('region',{name:'Cloud-driven 3D map'}).getByRole('button',{name:'Elevation',exact:true}).click();
  await page.getByRole('button',{name:'Show elevation floor 8',exact:true}).click();
  await page.screenshot({path:output+'/AUTOMATIC-PIPELINE-MOBILE.png',fullPage:true});
  evidence.checks.push('390px mobile layout, elevation and floor selection passed without horizontal overflow');
  const deadline=Date.now()+15000;
  while((await h.rpc('fm_pipeline_snapshot')).run.status!=='completed'&&Date.now()<deadline)
    await new Promise(resolve=>setTimeout(resolve,500));
  assert.equal((await h.rpc('fm_pipeline_snapshot')).run.status,'completed');
  await new Promise(resolve=>setTimeout(resolve,16000));
  await current.getByText('No recent mask sample',{exact:true}).waitFor();
  await current.getByText('Unknown',{exact:true}).first().waitFor();
  assert.match(await page.getByRole('complementary',{name:'Cloud analysis evidence'}).innerText(),/LAST KNOWN FLOOR[\s\S]*8/);
  evidence.checks.push('After the source stopped, current location expired to unknown while last-known evidence and acknowledgement remained');
  assert.deepEqual(errors,[]);
  assert.equal(requests.some(url=>/\/api\/shenzhen\?/.test(url)),false,'The cloud view must not request scripted replay frames');
  evidence.replay_requests=0;evidence.browser_errors=errors;
  writeFileSync(output+'/AUTOMATIC-PIPELINE-BROWSER.json',JSON.stringify(evidence,null,2)+'\n');
  console.log(JSON.stringify(evidence,null,2));
}finally{
  clearInterval(timer);await browser?.close();await mf.dispose();
  while(sending)await new Promise(resolve=>setTimeout(resolve,50));
  await h.db.close();
}
