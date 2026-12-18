// Real operator login -> built Site Worker -> durable SQLite/R2-compatible local storage.
import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createServer} from 'node:net';import {randomBytes} from 'node:crypto';
import {passwordHash} from '../internal-server/auth.mjs';
const state=mkdtempSync(join(tmpdir(),'firemask-http-')),password=randomBytes(16).toString('hex'),config={username:'test-operator',email:'operator@firemask.internal',password_hash:passwordHash(password),session_secret:randomBytes(32).toString('hex')};writeFileSync(join(state,'admin.json'),JSON.stringify(config),{mode:0o600});
const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));const base='http://127.0.0.1:'+port;
let proc,cookie='',output='',errs='';
async function start(){proc=spawn(process.execPath,['tools/internal-server/server.mjs'],{env:{...process.env,FIREMASK_STATE:state,PORT:String(port)},stdio:['ignore','pipe','pipe']});output='';errs='';proc.stdout.on('data',b=>output+=b);proc.stderr.on('data',b=>errs+=b);await new Promise((resolve,reject)=>{const end=Date.now()+45000;const poll=setInterval(()=>{if(output.includes('ready at')){clearInterval(poll);resolve();}else if(proc.exitCode!==null||Date.now()>end){clearInterval(poll);reject(Error('Internal server failed readiness: '+errs));}},100);});}
async function stop(){if(!proc||proc.exitCode!==null)return;proc.kill('SIGTERM');await new Promise((resolve,reject)=>{const t=setTimeout(()=>{proc.kill('SIGKILL');reject(Error('Graceful server stop timed out'));},12000);proc.once('exit',()=>{clearTimeout(t);resolve();});});}
async function request(path,options={}){return fetch(base+path,{redirect:'manual',...options,headers:{cookie,origin:base,...options.headers}});}
async function json(path,payload){const r=await request(path,payload?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)}:{});return {status:r.status,body:await r.json()};}
async function login(){const r=await request('/internal/login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:config.username,password})});assert.equal(r.status,303);cookie=r.headers.get('set-cookie').split(';')[0];assert.ok(cookie.startsWith('firemask_session='));}
const checks=[];const pass=label=>{checks.push(label);console.log('PASS '+label);};
try{
 await start();assert.equal((await request('/api/operations',{headers:{'oai-authenticated-user-id':'forged','oai-authenticated-user-email':config.email}})).status,401);pass('Unauthenticated and forged-header access rejected');
 const badLogin=await request('/internal/login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'username=x&password=x'});assert.equal(badLogin.status,401);await login();
 const page=await request('/shenzhen');assert.equal(page.status,200);const html=await page.text();assert.ok(html.includes('Incident log'));assert.ok(html.includes('Map &amp; incident log')||html.includes('Map & incident log'));pass('Real operator login opens built operations page');
 const etagResponse=await request('/api/operations');const etag=etagResponse.headers.get('etag');assert.ok(etag);assert.equal((await request('/api/operations',{headers:{'if-none-match':etag}})).status,304);pass('Unchanged catalog polling returns304 without retransmitting geometry');
 const initial=await json('/api/operations');assert.equal(initial.status,200);assert.equal(initial.body.buildings.length,1521);assert.equal(initial.body.can_write,true);assert.equal(initial.body.file_storage,true);
 assert.equal((await request('/api/operations',{method:'POST',headers:{origin:'https://wrong.example','content-type':'application/json'},body:'{}'})).status,403);pass('Mutation origin gate enforced');
 const b=initial.body.buildings.find(b=>!b.levels),record={building_id:b.id,name:'HTTP integration evidence fixture',levels:7,height_m:null,reference:'Isolated test fixture; not physical truth',floor_labels:['G','1','2','3','4','5','6']},text=JSON.stringify([record]);
 const upload=async(action,content=text)=>{const f=new FormData();f.set('file',new File([content],'building-test.json',{type:'application/json'}));f.set('kind','buildings');f.set('action',action);const r=await request('/api/operations',{method:'POST',body:f});return {status:r.status,body:await r.json()};};
 assert.equal((await upload('preview','[{"building_id":"unknown","levels":8}]')).status,400);assert.equal((await json('/api/operations')).body.imports.length,0);
 const preview=await upload('preview');assert.equal(preview.status,200);assert.equal(preview.body.row_count,1);assert.equal((await json('/api/operations')).body.imports.length,0);pass('Invalid upload rejected and preview performs no persistence');
 assert.equal((await upload('import')).status,200);assert.equal((await upload('import')).body.duplicate,true);pass('Validated building import persists and exact retry deduplicates');
 const f=new FormData();f.set('kind','document');f.set('building_id',b.id);f.set('file',new File(['%PDF-1.4\nHTTP fixture'],'test-plan.pdf',{type:'application/pdf'}));const pdfR=await request('/api/operations',{method:'POST',body:f});assert.equal(pdfR.status,200);const pdf=await pdfR.json();const pdfRead=await request('/api/operations?view=document&id='+pdf.id);assert.equal(pdfRead.status,200);assert.equal(await pdfRead.text(),'%PDF-1.4\nHTTP fixture');pass('Private PDF upload/download works');
 const p={id:crypto.randomUUID(),action:'create',building_id:b.id,title:'Isolated HTTP incident',source_mode:'simulation',floor_text:'3',note:'This fixture creates no real emergency'};const created=await json('/api/operations',p);assert.equal(created.status,200);assert.equal(JSON.parse(created.body.incident.context).building.id,b.id);assert.equal(JSON.parse(created.body.incident.context).building.floor_model_operationally_approved,false);assert.equal((await json('/api/operations',p)).body.duplicate,true);
 for(const [revision,action] of [[1,'acknowledged'],[2,'in_progress'],[3,'resolved'],[4,'closed']]){const a={id:p.id,action,expected_revision:revision,note:'Test operator '+action};assert.equal((await json('/api/operations',a)).status,200);assert.equal((await json('/api/operations',a)).body.duplicate,true);}
 pass('Incident lifecycle and action retries preserve audit without duplication');
 const exportR=await request('/api/operations?view=export&format=csv');assert.equal(exportR.status,200);assert.ok((await exportR.text()).includes('HTTP integration evidence fixture'));pass('Combined evidence dataset exports');
 await stop();await start();assert.equal((await request('/api/operations')).status,401);await login();const reopened=(await json('/api/operations')).body;assert.equal(reopened.imports.length,1);assert.equal(reopened.incidents[0].status,'closed');assert.equal(reopened.audit.length,5);assert.equal(reopened.documents.length,1);assert.equal((await request('/api/operations?view=document&id='+pdf.id)).status,200);pass('Restart preserves SQLite records and documents while invalidating sessions');
 const predictionPath='/api/operations/prediction',at=new Date().toISOString();
 const profile=Array.from({length:7},(_,i)=>({label:i===0?'G':String(i),bottom_m:i*4,top_m:(i+1)*4}));
 const profileRecord={...record,floor_profile:profile,profile_datum:'entry_relative_m',profile_uncertainty_m:.1};
 assert.equal((await upload('preview',JSON.stringify([{...profileRecord,profile_datum:'sea_level_m'}]))).status,400);
 assert.equal((await upload('import',JSON.stringify([profileRecord]))).status,200);
 const evidence={source_mode:'simulation',device_id:'SIM-HTTP-01',gps_state:'available',sos:false,calibrated:true,datum:'entry_relative_m',sample_time:at,reference_time:at,height_m:10,uncertainty_m:.2,reference_height_m:10.1,reference_uncertainty_m:.2};
 const evaluate=await json(predictionPath,{action:'evaluate',building_id:b.id,evidence,analysis:{state:'estimated',candidate_labels:['999']}});
 assert.equal(evaluate.status,200);assert.deepEqual(evaluate.body.analysis.candidate_labels,['2']);assert.equal(evaluate.body.analysis.usable_for_rescue,false);
 assert.equal((await json('/api/operations')).body.incidents.length,1);pass('Uploaded floor intervals drive server analysis; client-provided answer ignored; evaluate creates no incident');
 for(const patch of [{gps_state:'lost'},{gps_state:'ambiguous'},{reference_height_m:18},{reference_height_m:null},{height_m:null}]){
  const r=await json(predictionPath,{action:'evaluate',building_id:b.id,evidence:{...evidence,...patch}});assert.equal(r.status,200);assert.equal(r.body.analysis.state,'unknown');
 }
 pass('Real HTTP prediction withholds GPS loss, ambiguity, conflicting and missing readings');
 const sos={action:'record_sos',id:crypto.randomUUID(),building_id:b.id,evidence:{...evidence,sos:true,gps_state:'lost'}};
 const saved=await json(predictionPath,sos);assert.equal(saved.status,200);assert.equal(saved.body.incident.floor_text,'Unknown');assert.equal(saved.body.incident.source_mode,'simulation');
 const context=JSON.parse(saved.body.incident.context);assert.equal(context.building.prediction.input.gps_state,'lost');assert.equal(context.building.prediction.input_sha256.length,64);assert.equal(context.building.floor_profile.length,7);
 assert.equal((await json(predictionPath,sos)).body.duplicate,true);assert.equal((await json(predictionPath,{...sos,evidence:{...sos.evidence,height_m:11}})).status,409);
 pass('GPS-loss SOS persists with Unknown floor, raw evidence/hash/profile and idempotent retry; changed retry rejected');
 const located={...sos,id:crypto.randomUUID(),evidence:{...evidence,sos:true}};const locatedCase=await json(predictionPath,located);assert.deepEqual(locatedCase.body.analysis.candidate_labels,['2']);
 const changedProfile={...profileRecord,floor_labels:['new-G','new-1','new-2','new-3','new-4','new-5','new-6'],floor_profile:profile.map((f,i)=>({...f,label:i===0?'new-G':'new-'+i}))};
 assert.equal((await upload('import',JSON.stringify([changedProfile]))).status,200);
 const retry=await json(predictionPath,located);assert.equal(retry.body.duplicate,true);assert.deepEqual(retry.body.analysis.candidate_labels,['2']);
 const newEvaluation=await json(predictionPath,{...located,action:'evaluate'});assert.deepEqual(newEvaluation.body.analysis.candidate_labels,['new-2']);pass('Case retry preserves saved analysis after building evidence changes; new evaluations use updated profile');
 assert.equal((await json(predictionPath,{...sos,id:crypto.randomUUID(),evidence:{...sos.evidence,source_mode:'gateway_live'}})).status,400);
 assert.equal((await json(predictionPath,{...sos,id:p.id})).status,409);
 assert.equal((await request(predictionPath,{method:'POST',headers:{origin:'https://wrong.example','content-type':'application/json'},body:JSON.stringify(sos)})).status,403);
 pass('Prediction mutation enforces simulation-only inputs, existing-ID integrity and same-origin access');
 const reportBuilding=initial.body.buildings.find(row=>row.id==='osm-1275990708');
 const attestation={action:'confirm_storeys',building_id:reportBuilding.id,levels:8,attested:true,request_id:crypto.randomUUID(),reference:'Test lobby directory'};
 assert.equal((await json('/api/operations',{...attestation,attested:false})).status,400);
 assert.equal((await json('/api/operations',{...attestation,document_id:pdf.id})).status,400);
 assert.equal((await json('/api/operations',attestation)).status,200);
 assert.equal((await json('/api/operations',attestation)).body.duplicate,true);
 let afterReport=(await json('/api/operations')).body.buildings.find(row=>row.id===reportBuilding.id);
 assert.equal(afterReport.user_floor_report.levels,8);assert.equal(afterReport.levels,8);
 assert.equal((await json('/api/operations',{...attestation,levels:9,request_id:crypto.randomUUID()})).status,200);
 afterReport=(await json('/api/operations')).body.buildings.find(row=>row.id===reportBuilding.id);
 assert.equal(afterReport.floor_status,'conflict');assert.equal(afterReport.levels,null);
 assert.equal(afterReport.evidence.filter(e=>e.kind==='floor_attestation').length,2);
 pass('User confirmation persists and deduplicates, blocks unrelated PDFs, preserves corrections and flags a conflicting count');
 const token=cookie;assert.equal((await request('/internal/logout',{method:'POST'})).status,303);cookie=token;assert.equal((await request('/api/operations')).status,401);assert.equal((await request(predictionPath,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(sos)})).status,401);pass('Sign out revokes the session for operations and predictions');
 console.log(JSON.stringify({checked_at:new Date().toISOString(),environment:'Built production Worker behind real internal-server login; isolated persistent SQLite and file store',checks:checks.length,passed:checks,building_count:1521,real_government_dispatch:false,physical_mask:false}));
}finally{await stop();rmSync(state,{recursive:true,force:true});}
