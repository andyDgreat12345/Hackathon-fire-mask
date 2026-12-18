import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdirSync,readFileSync} from 'node:fs';
import test from 'node:test';
import model from '../../public/models/escape/whole/venue.json' with {type:'json'};
import {venueAlarmAreas,exerciseDetectorEvents} from '../../lib/operations/venue-alarm.mjs';
import {buildVenuePacket,consoleRows,contract} from './functions/firemask-venue-live/packets.mjs';

const {PGlite}=await import(process.env.FIREMASK_PGLITE_MODULE??'@electric-sql/pglite');
const dir=new URL('./hosted-migrations/',import.meta.url);
const migrations=readdirSync(dir).filter(name=>name>='20261203'&&name.endsWith('.sql')).sort();

test('panel incidents survive quiet batches and release, require explicit clear, and reject replay',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`
   create role anon; create role authenticated; create role service_role bypassrls;
   create schema firemask_private; grant usage on schema firemask_private to service_role;
   create schema cron; create function cron.schedule(text,text,text) returns integer language sql as 'select 1';
  `);
  for(const file of migrations)await db.exec(readFileSync(new URL(file,dir),'utf8'));
  async function rpc(sql,parameters=[]){
   return db.transaction(async tx=>{
    await tx.exec('set local role service_role');
    return (await tx.query(sql,parameters)).rows[0].value;
   });
  }
  const snapshot=()=>rpc('select public.fm_pipeline_venue_snapshot() as value');
  const started=Date.now();
  const run=randomUUID();
  let sequence=0;
  const send=(alarm_events,runId=run)=>rpc('select public.fm_pipeline_venue_receive($1::jsonb) as value',[JSON.stringify({
   contract,run_id:runId,sequence:++sequence,alarm_events,
   packets:consoleRows(0).map(mask=>buildVenuePacket(mask,new Date().toISOString())),
  })]);
  const clear=(incident,note)=>rpc('select public.fm_pipeline_venue_all_clear($1::uuid,$2) as value',[incident,note]);
  const registry=venueAlarmAreas(model).flatMap(room=>exerciseDetectorEvents(room.id,started-10000,true));
  const registered=await rpc('select jsonb_agg(event) as value from firemask_private.venue_registered_alarms($1::jsonb) as a(event)',[JSON.stringify(registry)]);
  assert.equal(registered.length,registry.length);
  assert.equal((await send(exerciseDetectorEvents('unknown-room',started-11000,true))).status,'accepted');
  assert.equal((await snapshot()).incident,null);
  const alarms=exerciseDetectorEvents('4F-west',started-10000,true);
  assert.equal((await send(alarms)).status,'accepted');
  const incident=(await snapshot()).incident;
  assert.equal(incident.alarm_events.length,2);
  assert.equal((await clear(incident.id,'Lab test complete')).reason,'panel_still_reporting');
  assert.equal((await send([])).status,'accepted');
  assert.equal((await snapshot()).incident.id,incident.id);
  assert.equal((await rpc('select public.fm_pipeline_venue_control($1::uuid,\'release\') as value',[run])).status,'scheduled');
  assert.equal((await snapshot()).incident.id,incident.id);
  assert.equal((await clear(incident.id,'')).reason,'clearance_note_required');
  assert.equal((await clear(incident.id,'Lab test complete')).status,'cleared');
  assert.equal((await snapshot()).incident,null);
  assert.equal((await clear(incident.id,'Lab test complete')).status,'cleared');
  const nextRun=randomUUID();
  assert.equal((await send(alarms,nextRun)).status,'accepted');
  assert.equal((await snapshot()).incident,null);
  assert.equal((await send(exerciseDetectorEvents('4F-west',started-8000,true),nextRun)).status,'accepted');
  const second=(await snapshot()).incident;
  assert.notEqual(second.id,incident.id);
  assert.equal((await clear(incident.id,'Repeated old request')).status,'cleared');
  assert.equal((await snapshot()).incident.id,second.id);
  for(const role of ['anon','authenticated']){
   const {rows}=await db.query("select has_function_privilege($1,'public.fm_pipeline_venue_all_clear(uuid,text)','execute') as operator",[role]);
   assert.equal(rows[0].operator,false);
  }
 } finally {await db.close();}
});
