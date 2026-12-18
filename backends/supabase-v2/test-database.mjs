import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {test} from 'node:test';
import {createHandler} from './functions/firemask-v2/handler.mjs';
import {fixtureReport, signRequest, PROFILE_ID} from './functions/firemask-v2/protocol.mjs';

const pglite = process.env.FIREMASK_PGLITE_MODULE ?? '@electric-sql/pglite';
const {PGlite} = await import(pglite);
const migrationDirectory = new URL('./migrations/', import.meta.url);
const migrations = readdirSync(migrationDirectory).filter(file=>file.endsWith('.sql')).sort().map(file=>readFileSync(new URL(file,migrationDirectory),'utf8'));

test('signed reports, retries, role isolation, history and operator actions through PostgreSQL', async () => {
  const db = new PGlite();
  const base = 'https://abcdefghijklmnopqrst.supabase.co';
  const demoKeyId = 'demo-ingest';
  const keys = {'dashboard-read':'a'.repeat(64), 'dashboard-admin':'b'.repeat(64), [demoKeyId]:'c'.repeat(64)};
  const json = value => JSON.stringify(value);
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; create schema vault; create table vault.secrets(name text); create table vault.decrypted_secrets(name text,decrypted_secret text);');
    for (const migration of migrations) await db.exec(migration);
    for (const [id, key] of Object.entries(keys)) {
      await db.query('insert into vault.secrets values ($1)', ['firemask_v2_' + id]);
      await db.query('insert into vault.decrypted_secrets values ($1,$2)', ['firemask_v2_' + id, key]);
    }
    for (const role of ['anon','authenticated']) {
      const result = await db.query("select has_function_privilege($1,'public.fm_v2_credential(text)','execute') as credentials,has_function_privilege($1,'public.fm_v2_snapshot()','execute') as snapshot,has_table_privilege($1,'public.fm_v2_reports','select') as reports", [role]);
      assert.deepEqual(result.rows[0], {credentials:false,snapshot:false,reports:false});
    }
    const rpc = {
      fm_v2_credential: ['($1)', 'p_key_id'],
      fm_v2_admin: ['($1,$2::jsonb)', 'p_action','p_payload'],
      fm_v2_admit: ['($1,$2)','p_body','p_credential_id'],
      fm_pipeline_receive: ['($1,$2,$3)','p_body','p_credential_id','p_priority'],
      fm_v2_exercise_receive: ['($1,$2,$3)','p_body','p_credential_id','p_priority'],
      fm_v2_exercise_cases: ['()'],
      fm_v2_exercise_ack: ['($1,$2)','p_case_id','p_actor'],
      fm_v2_history: ['($1,$2)','p_device_id','p_limit'],
      fm_v2_snapshot: ['()'],
    };
    const fetcher = async (url, options) => {
      const name = new URL(url).pathname.split('/').pop();
      const [args, ...fields] = rpc[name];
      const payload = JSON.parse(options.body);
      const parameters = fields.map(field => typeof payload[field] === 'object' ? json(payload[field]) : payload[field]);
      try {
        const {rows} = await db.transaction(async tx=>{
          await tx.exec('set local role service_role');
          return tx.query('select public.' + name + args + ' as result', parameters);
        });
        return Response.json(rows[0].result);
      } catch (error) {
        console.error(name, error.message);
        throw new Error(error.message);
      }
    };
    const handler = createHandler({projectUrl:base, serviceKey:'test-service-role-value-only', fetcher});
    const send = async (target, keyId, payload, append = '') => {
      const method = payload ? 'POST' : 'GET';
      const body = payload ? json(payload) : '';
      const timestamp = keyId.startsWith('dashboard-') ? new Date().toISOString() : '';
      const signature = await signRequest(keys[keyId], {method,target,keyId,timestamp,body});
      const response = await handler(new Request(base + '/functions/v1/firemask-v2' + target, {
        method, headers:{'content-type':'application/json','x-firemask-key-id':keyId,'x-firemask-time':timestamp,'x-firemask-signature':signature},
        ...(payload ? {body:body+append} : {}),
      }));
      return [response.status, await response.json()];
    };
    const planned = {operation_id:'factory-register',actor:'operator',device_id:'FACTORY-01',label:'Factory',profile_id:PROFILE_ID,
      source_mode:'gateway_live',issuer_id:null,credential_id:null,ingest_enabled:false,capability_state:'intended',
      hardware_revision:null,firmware_version:null,enabled_channels:['tvoc_ppb','ambient_temperature_c','battery_percent'],position_enabled:false};
    assert.equal((await send('/admin/devices','dashboard-admin',planned))[0],201);
    const demo = {...planned,operation_id:'demo-register',device_id:'DEMO-FACTORY-01',label:'Demo',source_mode:'synthetic_fixture',
      issuer_id:'demo-issuer',credential_id:demoKeyId,ingest_enabled:true,capability_state:'documented'};
    assert.equal((await send('/admin/devices','dashboard-admin',demo))[0],201);
    const packet = fixtureReport();
    assert.equal((await send('/reports',demoKeyId,packet,' '))[0],401);
    assert.equal((await send('/reports',demoKeyId,{...packet,device_id:'FACTORY-01'}))[0],403);
    const accepted = await send('/reports',demoKeyId,packet);
    assert.equal(accepted[0],202,JSON.stringify(accepted));
    const retry = await send('/reports',demoKeyId,packet);
    assert.equal(retry[0],409);
    assert.equal(retry[1].report_sha256,accepted[1].report_sha256);
    assert.equal((await send('/reports',demoKeyId,{...packet,firmware_version:'changed'}))[0],422);
    const [status,snapshot] = await send('/snapshot','dashboard-read');
    assert.equal(status,200);
    assert.deepEqual(snapshot.devices.map(d => d.connection.state),['planned','simulated']);
    assert.equal(snapshot.devices[0].last_received_at,null);
    assert.equal(snapshot.devices[1].channels.find(c => c.channel==='ambient_temperature_c').value,null);
    const [,history] = await send('/history?device_id=DEMO-FACTORY-01&limit=50','dashboard-read');
    assert.equal(history.observations.length,3);
    assert.ok(history.observations.every(o => o.source_mode==='synthetic_fixture'));
    const [,factoryHistory] = await send('/history?device_id=FACTORY-01&limit=50','dashboard-read');
    assert.deepEqual(factoryHistory.observations,[]);
    const fault = snapshot.devices[1].faults[0];
    const ack = {operation_id:'demo-ack',actor:'operator',device_id:demo.device_id,fault_id:fault.id};
    assert.equal((await send('/admin/faults/ack','dashboard-admin',ack))[0],201);
    assert.equal((await send('/admin/faults/ack','dashboard-admin',ack))[1].status,'duplicate');
    const maintenance = {operation_id:'demo-service',actor:'operator',device_id:demo.device_id,kind:'inspection',
      installed_at:new Date().toISOString(),expires_at:null,expiry_basis:'unknown'};
    assert.equal((await send('/admin/maintenance','dashboard-admin',maintenance))[0],201);
    assert.equal((await send('/admin/maintenance','dashboard-admin',maintenance))[1].status,'duplicate');
    assert.equal((await send('/admin/maintenance','dashboard-admin',{...maintenance,kind:'battery_check'}))[0],409);
    const [,updated] = await send('/snapshot','dashboard-read');
    assert.equal(updated.devices[1].faults[0].state,'acknowledged');
    assert.equal(updated.devices[1].maintenance.length,1);
    const delayed={...packet,stream_id:'late-replay',seq:2,observations:[],
      events:[{event_id:'manual-2',kind:'manual_alarm',state:'pressed',occurred_at:packet.sample_time}]};
    await db.query("update public.fm_v2_devices set last_received_at = now() - interval '2 seconds' where device_id=$1",[demo.device_id]);
    const [later]=await send('/reports',demoKeyId,{...delayed,seq:3,events:[]});
    assert.equal(later,202);
    assert.equal((await send('/reports',demoKeyId,delayed))[0],422);
    assert.equal((await send('/sos',demoKeyId,delayed))[0],202);
    assert.equal((await send('/sos',demoKeyId,delayed))[0],409);
    assert.equal((await send('/sos',demoKeyId,{...delayed,seq:1}))[0],202);
    assert.equal((await send('/sos',demoKeyId,{...delayed,firmware_version:'changed'}))[0],422);
    assert.equal((await send('/sos',demoKeyId,{...delayed,events:[]}))[0],422);
    const casesRoute='/evacuation/cases';
    assert.equal((await send(casesRoute,demoKeyId))[0],401);
    const [caseStatus, caseList]=await send(casesRoute,'dashboard-read');
    assert.equal(caseStatus,200,JSON.stringify(caseList));
    assert.equal(caseList.cases.length,1);
    assert.equal(caseList.cases[0].position,null);
    const caseId=caseList.cases[0].id;
    const ackRoute='/admin/evacuation/ack';
    assert.equal((await send(ackRoute,'dashboard-read',{case_id:caseId,actor:'reader'}))[0],401);
    const [ackStatus, acknowledgement]=await send(ackRoute,'dashboard-admin',{case_id:caseId,actor:'test-operator'});
    assert.equal(ackStatus,200,JSON.stringify(acknowledgement));
    assert.equal(acknowledgement.case.acknowledged_by,'test-operator');
    assert.deepEqual((await send(ackRoute,'dashboard-admin',{case_id:caseId,actor:'second-operator'}))[1],acknowledgement);
    const grants = await db.query("select has_function_privilege('anon','public.fm_v2_exercise_cases()','execute') as rpc,has_table_privilege('authenticated','public.fm_v2_exercise_incidents','select') as cases");
    assert.deepEqual(grants.rows[0],{rpc:false,cases:false});

  } finally { await db.close(); }
});
