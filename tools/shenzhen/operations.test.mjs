import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readdirSync,readFileSync} from 'node:fs';
import {Miniflare} from 'miniflare';
import {build} from 'esbuild';
import {fleetSnapshot} from '../../lib/shenzhen/fleet.mjs';
import {replay,getScenario} from '../../lib/shenzhen/replay.mjs';
import {responseBrief,responseSteps} from '../../lib/shenzhen/response.mjs';

test('10,000 device rollup reconciles with filtered and paged results',()=>{
  const p=fleetSnapshot({step:13,scenario:'dropout'});
  assert.equal(Object.values(p.rollup).reduce((a,x)=>a+x,0),10000);
  assert.equal(p.matching,10000);
  assert.equal(p.rollup.SOS,1);
  assert.equal(p.rows.length,20);
  assert.equal(fleetSnapshot({step:13,state:'SOS'}).rows[0].id,'SIM-MASK-00001');
  assert.equal(fleetSnapshot({step:13,search:'SIM-MASK-10000'}).matching,1);
  assert.equal(fleetSnapshot({step:13,page:500}).rows.at(-1).id,'SIM-MASK-10000');
  assert.equal(p.panel.building,'Demo Tower B');
});

test('building event never turns stale or ambiguous mask evidence into a known floor',()=>{
  const d=responseBrief(replay(getScenario('dropout'),13,'ai'));
  assert.deepEqual(d.floors,[]);
  assert.equal(d.likelyFloor,null);
  assert.equal(d.last.age,5);
  assert.equal(d.panel.buildingId,'tower-b');
  const wide=responseBrief(replay(getScenario('ambiguous'),10,'ai'));
  assert.equal(wide.likelyFloor,null);
  assert.equal(wide.building,null);
  const clear=responseBrief(replay(getScenario('clear'),12,'ai'));
  assert.ok(clear.floors.includes(clear.likelyFloor));
  assert.equal(clear.building,'Demo Tower A');
});

test('D1 stores evidence and enforces ownership, ordered changes and exact-once audit entries',async()=>{
  const worker=new Miniflare({modules:true,script:'export default {fetch(){return new Response("test")}}',d1Databases:{DB:'firemask-ops-test'}});
  try{
    const db=await worker.getD1Database('DB');
    for(const name of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort()){
      const text=readFileSync('drizzle/'+name,'utf8');
      for(const sql of text.split('--> statement-breakpoint'))if(sql.trim())await db.prepare(sql).run();
    }
    const {outputFiles}=await build({entryPoints:['lib/shenzhen/incident-store.ts'],bundle:true,write:false,format:'esm',platform:'node'});
    const {saveIncident,listIncidents}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
    const id=crypto.randomUUID(), owner='demo-user';
    const open=await saveIncident(db,owner,id,'open','dropout');
    assert.equal(open.status,200);
    assert.equal(open.incident.evidence.last.age,5);
    assert.equal(open.incident.evidence.likelyFloor,null);
    assert.equal((await saveIncident(db,owner,id,'open','clear')).status,409);
    assert.equal((await saveIncident(db,owner,id,'open','dropout')).incident.openedAt,open.incident.openedAt);
    assert.equal((await saveIncident(db,'different-user',id,'acknowledge')).status,404);
    assert.deepEqual(await listIncidents(db,'different-user'),[]);
    assert.equal((await saveIncident(db,owner,id,'close')).status,409);
    await Promise.all([saveIncident(db,owner,id,'acknowledge'),saveIncident(db,owner,id,'acknowledge')]);
    for(const step of responseSteps.slice(1))assert.equal((await saveIncident(db,owner,id,step.id)).status,200);
    const [closed]=await listIncidents(db,owner);
    assert.equal(closed.status,'Exercise closed');
    assert.equal(closed.next,null);
    assert.deepEqual(closed.audit.map(x=>x.action),['open',...responseSteps.map(s=>s.id)]);
    assert.deepEqual(closed.evidence,open.incident.evidence);
  }finally{await worker.dispose();}
});
