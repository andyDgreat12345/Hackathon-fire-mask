import {test} from 'node:test';import assert from 'node:assert/strict';
import {readFileSync,readdirSync,mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';
import {Miniflare} from 'miniflare';
import {catalogWithUploads,catalogSummary,floorEnvelope,buildingsCSV} from '../../lib/operations/catalog.mjs';
import {parseBuildingUpload,parseCSV} from '../../lib/operations/import.mjs';
import {readOperations,readCatalog,importBuildings,saveOperation,saveDocument} from '../../lib/operations/store.mjs';
import {readSources} from '../../lib/operations/sources.mjs';
import {buildingFeatures,predictShadowFloorCount,floorModelValidation} from '../../lib/operations/floor-count.mjs';
import {passwordHash,checkPassword,makeSession,checkSession} from '../internal-server/auth.mjs';
const encode=x=>new TextEncoder().encode(x);
await test('Building catalog distinguishes counts, inferred ranges, conflicts and missing evidence',()=>{
 const rows=catalogWithUploads(),summary=catalogSummary(rows);assert.equal(summary.total,1525);const tower=rows.find(b=>b.id==='osm-535860513');if(tower.ai_height_m){assert.equal(tower.height_conflict,true);assert.equal(tower.height_m,599.1);}assert.ok(summary.reported>=193);assert.equal(rows.length,new Set(rows.map(x=>x.id)).size);
 assert.equal(floorEnvelope(null),null);assert.equal(floorEnvelope(-999),null);assert.equal(floorEnvelope(80).calibrated,false);
 const b=rows.find(x=>x.levels),conflict=catalogWithUploads([{payload:JSON.stringify({building_id:b.id,levels:b.levels+1,reference:'operator source'})}]).find(x=>x.id===b.id);
 assert.equal(conflict.floor_status,'conflict');assert.equal(conflict.levels,null);assert.deepEqual(conflict.floor_labels,[]);
 assert.ok(buildingsCSV([{id:'=cmd',name:'@danger',floors:null}]).includes("'=cmd"));
});
await test('Structured import validation rejects bad geometry, missing provenance and malformed rows',()=>{
 const ids=new Set(catalogWithUploads().map(x=>x.id)),id=[...ids][0],good={building_id:id,levels:6,reference:'Property file A',floor_labels:['G','1','2','3','4','5']};
 assert.equal(parseBuildingUpload(JSON.stringify([good]),'x.json',ids)[0].levels,6);
 assert.deepEqual(parseCSV('id,note\r\na,"quoted, note"\r\n'),[{id:'a',note:'quoted, note'}]);
 for(const patch of [{levels:-1},{levels:4.5},{height_m:0},{height_m:2000},{reference:''},{floor_labels:['1','1']},{floor_labels:['1']},{building_id:'unknown'},{building_id:'bad id'},{reference:'http://untrusted.example'}])assert.throws(()=>parseBuildingUpload(JSON.stringify([{...good,...patch}]),'x.json',ids));
 assert.throws(()=>parseBuildingUpload(JSON.stringify([good,good]),'x.json',ids));assert.throws(()=>parseCSV('id,note\na,"broken'));
 const geometry={type:'Polygon',coordinates:[[[114.05,22.53],[114.0501,22.53],[114.0501,22.5301],[114.05,22.53]]]};
 assert.equal(parseBuildingUpload(JSON.stringify([{building_id:'custom-1',geometry,reference:'survey file'}]),'x.json',ids)[0].geometry.type,'Polygon');
});
await test('Real SQLite data path persists imports, guarded incident actions, private PDFs and source freshness',async t=>{
 const state=mkdtempSync(join(tmpdir(),'firemask-store-test-'));const options={modules:true,script:'export default {fetch(){return new Response("ok")}}',d1Databases:{DB:'test'},d1Persist:join(state,'db'),r2Buckets:['BUCKET'],r2Persist:join(state,'files')};let mf=new Miniflare(options);let db=await mf.getD1Database('DB'),bucket=await mf.getR2Bucket('BUCKET');
 t.after(async()=>{await mf.dispose();rmSync(state,{recursive:true,force:true});});
 for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())for(const sql of readFileSync('drizzle/'+f,'utf8').split('--> statement-breakpoint').map(x=>x.trim()).filter(Boolean))await db.prepare(sql).run();
 const owner='one',other='two',id=catalogWithUploads().find(b=>!b.levels).id,record={building_id:id,levels:9,floor_labels:[],reference:'Property record 7',source_mode:'operator_uploaded'},bytes=encode(JSON.stringify([record]));
 const imported=await importBuildings(db,owner,'a.json',bytes,[record]);assert.equal(imported.duplicate,false);assert.equal((await importBuildings(db,owner,'a.json',bytes,[record])).duplicate,true);
 assert.equal((await readCatalog(db,owner)).find(b=>b.id===id).levels,9);assert.equal((await readOperations(db,other)).imports.length,0);
 const known=new Set(catalogWithUploads().map(b=>b.id)),p={id:crypto.randomUUID(),action:'create',building_id:id,title:'Property alarm report',floor_text:'7',source_mode:'operator_report',note:'Human reported; not confirmed'};
 assert.equal((await saveOperation(db,owner,p,known)).incident.status,'open');assert.equal((await saveOperation(db,owner,p,known)).duplicate,true);
 await assert.rejects(saveOperation(db,owner,{...p,title:'changed'},known),/Changed retry/);await assert.rejects(saveOperation(db,other,{id:p.id,action:'acknowledged',expected_revision:1,note:'x'},known),/not found/);
 const ack={id:p.id,action:'acknowledged',expected_revision:1,note:'Operator reviewed original source'};assert.equal((await saveOperation(db,owner,ack,known)).incident.revision,2);assert.equal((await saveOperation(db,owner,ack,known)).duplicate,true);
 await assert.rejects(saveOperation(db,owner,{...ack,note:'changed'},known),/Record changed/);await assert.rejects(saveOperation(db,owner,{...ack,expected_revision:2,action:'closed'},known),/next action/);
 for(const [revision,action] of [[2,'in_progress'],[3,'resolved'],[4,'closed']])await saveOperation(db,owner,{id:p.id,action,expected_revision:revision,note:'Named operator recorded '+action},known);
 const doc=await saveDocument(db,bucket,owner,id,new File(['%PDF-1.4\nresearch-test'],'floor-plan.pdf',{type:'application/pdf'}),known);assert.ok(doc.id);
 await assert.rejects(saveDocument(db,bucket,owner,id,new File(['<html>bad'], 'fake.pdf'),known),/must be PDF/);
 const fixtures={station:'station.js',warnings:'alarm.js',forecast:'forecast.js',eonet:'eonet.json'};let fetched=0;
 const fetcher=async url=>{fetched++;const key=url.includes('szOssmo')?'station':url.includes('szAlarm')?'warnings':url.includes('MESIS')?'forecast':'eonet';return new Response(readFileSync(new URL('./fixtures/'+fixtures[key],import.meta.url),'utf8'));};
 const now=Date.parse('2026-11-24T05:20:00Z'),sources=await readSources(db,{fetcher,now});assert.equal(fetched,4);assert.ok(sources.sources.every(s=>s.transport==='live'));assert.equal(sources.sources.find(s=>s.id==='warnings').data.active_shenzhen.length,0);
 const cached=await readSources(db,{fetcher,now:now+1000});assert.equal(fetched,4);assert.ok(cached.sources.every(s=>s.transport==='cached'));
 const older=await readSources(db,{fetcher:async url=>new Response(readFileSync(new URL('./fixtures/'+(url.includes('szOssmo')?'station.js':url.includes('szAlarm')?'alarm.js':url.includes('MESIS')?'forecast.js':'eonet.json'),import.meta.url),'utf8').replaceAll('2026-11-24','2026-11-23')),now:now+600000});assert.equal(older.sources.find(s=>s.id==='station').transport,'cached_older_response_rejected');assert.equal(older.sources.find(s=>s.id==='station').source_time,'2026-11-24T05:00:00.000Z');
 const future=await readSources(db,{fetcher:async url=>new Response(readFileSync(new URL('./fixtures/'+(url.includes('szOssmo')?'station.js':url.includes('szAlarm')?'alarm.js':url.includes('MESIS')?'forecast.js':'eonet.json'),import.meta.url),'utf8').replaceAll('2026-11-24','2026-11-25')),now:now+900000});assert.equal(future.sources.find(s=>s.id==='station').fetch_failed,true);assert.equal(future.sources.find(s=>s.id==='station').source_time,'2026-11-24T05:00:00.000Z');
 const stale=await readSources(db,{fetcher:async()=>{throw Error('offline')},now:now+2*3600000});assert.ok(stale.sources.every(s=>s.fetch_failed));assert.equal(stale.sources.find(s=>s.id==='warnings').freshness,'stale');
 await mf.dispose();mf=new Miniflare(options);db=await mf.getD1Database('DB');bucket=await mf.getR2Bucket('BUCKET');
 const loaded=await readOperations(db,owner);assert.equal(loaded.incidents[0].status,'closed');assert.equal(loaded.audit.length,5);assert.equal(loaded.documents[0].id,doc.id);const metadata=await db.prepare('select object_key from fm_ops_documents where id=?').bind(doc.id).first();assert.equal(await (await bucket.get(metadata.object_key)).text(),'%PDF-1.4\nresearch-test');
});
await test('Internal authentication rejects altered, expired, wrong-user and revoked-by-password-change sessions',()=>{
 const config={username:'operator',password_hash:passwordHash('test-only-password'),session_secret:'a'.repeat(64)},now=Date.now(),token=makeSession(config,now);
 assert.equal(checkPassword('test-only-password',config.password_hash),true);assert.equal(checkPassword('wrong',config.password_hash),false);assert.equal(checkSession(token,config,now),true);
 assert.equal(checkSession(token+'x',config,now),false);assert.equal(checkSession(token,{...config,username:'other'},now),false);assert.equal(checkSession(token,config,now+8*3600000),false);assert.equal(checkSession(token,{...config,password_hash:passwordHash('another-test-password')},now),false);
});

await test('Portable CPU model matches Python probes but failed validation cannot emit operational floor counts',()=>{
 const probes=JSON.parse(readFileSync('tools/operations/floor-count-parity-probes.json','utf8'));const byKey=new Map(catalogWithUploads().map(b=>[b.source+b.source_id+b.region,b]));let within=0;
 for(const row of probes.rows){const features=buildingFeatures(byKey.get(row.key));features.forEach((v,i)=>assert.ok(Math.abs(v-row.features[i])<Math.max(1e-7,Math.abs(v)*1e-10)));const output=predictShadowFloorCount(row.features);if(row.feature_admissible){within++;assert.ok(Math.abs(output.estimated_storeys-row.expected_prediction)<1e-10);assert.deepEqual([output.research_interval.min,output.research_interval.max],row.expected_interval);}else assert.equal(output.state,'outside_training_range');}
 assert.equal(within,1459);const direct=JSON.parse(readFileSync('tools/operations/floor-count-sklearn-probes.json','utf8'));assert.equal(direct.weights_reproduced_exactly,true);for(const row of direct.rows){const o=predictShadowFloorCount(row.features);if(row.feature_admissible)assert.ok(Math.abs(o.estimated_storeys-row.expected_sklearn_prediction)<1e-10);else assert.equal(o.state,'outside_training_range');}assert.equal(predictShadowFloorCount(null).state,'missing_features');
 assert.equal(floorModelValidation.operationally_approved,false);assert.equal(floorModelValidation.coverage_criterion_met,false);
 const rows=catalogWithUploads();assert.ok(rows.filter(b=>!b.levels).every(b=>!b.floors));
});
