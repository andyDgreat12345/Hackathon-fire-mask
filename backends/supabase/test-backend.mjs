import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHmac} from 'node:crypto';
import {createDeviceHandler} from './functions/firemask-device/handler.mjs';
import {canonicalDeviceReport, canonicalDeviceStatus} from './functions/firemask-device/protocol.mjs';

const {PGlite} = await import(process.env.FIREMASK_PGLITE_PATH
  ? pathToFileURL(resolve(process.env.FIREMASK_PGLITE_PATH)).href : '@electric-sql/pglite');
const directory = mkdtempSync(join(tmpdir(), 'firemask-pg-test-'));
const migration = readFileSync(fileURLToPath(new URL('./migrations/20261016000000_device_reports.sql', import.meta.url)), 'utf8');
const secret = 'a'.repeat(64), admin = 'isolated-fixture-service-role-key', origin = 'https://abcdefghijklmnopqrst.supabase.co';
let db = new PGlite(directory), checks = 0, databaseCalls = 0;
const ok = label => {checks++; console.log('PASS ' + label);};
const sign = text => createHmac('sha256', secret).update(text).digest('hex');
const makeReport = (stream = 'fixture', seq = 1, change = {}) => ({device_id: 'DEV-3DP-01', stream_id: stream,
  seq, source_mode: 'live_esp32', raw_sample: null, sensor_state: 'read_error', sensor_status: 1,
  sensor_part_id: 352, firmware_version: 'firemask-wifi-0.1.0', host_received_at: new Date().toISOString(),
  uptime_ms: 1000, dropped_reports: 0, ...change});
const rpc = async (report, canonical = canonicalDeviceReport(report)) =>
  (await db.query('SELECT public.firemask_admit_report($1::jsonb,$2::text) AS result', [JSON.stringify(report), canonical])).rows[0].result;
const count = async table => Number((await db.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
async function fetcher(url, options) {
  databaseCalls++;
  assert.equal(options.headers.apikey, admin); assert.equal(options.headers.authorization, 'Bearer ' + admin);
  assert.equal(options.redirect, 'manual'); assert.ok(url.startsWith(origin + '/rest/v1/'));
  if (url.endsWith('/rpc/firemask_admit_report')) {
    const body = JSON.parse(options.body); return Response.json(await rpc(body.p_report, body.p_canonical));
  }
  const limit = new URL(url).searchParams.get('limit') === '40' ? 40 : 1;
  const rows = (await db.query('SELECT device_id,stream_id,seq,source_mode,raw_sample,wire_value,sensor_state,sensor_status,sensor_part_id,firmware_version,host_received_at,server_received_at,uptime_ms,dropped_reports,value_unverified,signature_verified FROM public.firemask_reports WHERE device_id=$1 ORDER BY server_received_at DESC,id DESC LIMIT ' + limit, ['DEV-3DP-01'])).rows;
  const total = await count('firemask_reports');
  return Response.json(rows, {headers: {'content-range': (rows.length ? '0-' + (rows.length - 1) : '*') + '/' + total}});
}
const handler = createDeviceHandler({projectUrl: origin, serviceKey: admin, deviceSecret: secret, fetcher});
const post = (report, signature = sign(canonicalDeviceReport(report)), target = handler) => target(new Request(origin + '/functions/v1/firemask-device/report', {
  method: 'POST', headers: {'x-firemask-signature': signature, 'content-type': 'application/json'}, body: JSON.stringify(report),
}));
const status = (target = handler, timestamp = new Date().toISOString()) => target(new Request(origin + '/functions/v1/firemask-device/status', {
  headers: {'x-firemask-time': timestamp, 'x-firemask-signature': sign(canonicalDeviceStatus(timestamp))},
}));
try {
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;');
  await db.exec(migration);
  ok('actual PostgreSQL migration executes with no optional extensions');

  const candidate = makeReport();
  assert.equal((await post(candidate, 'b'.repeat(64))).status, 401);
  assert.equal(databaseCalls, 0); assert.equal(await count('firemask_reports'), 0); assert.equal(await count('firemask_streams'), 0);
  ok('bad device HMAC performs no database call or metadata write');

  await db.exec('SET ROLE service_role;');
  let result = await post(candidate); assert.equal(result.status, 202);
  const first = await result.json(); assert.match(first.server_received_at, /\.\d{3}Z$/);
  const row = (await db.query('SELECT raw_sample,wire_value,sensor_status,value_unverified FROM public.firemask_reports')).rows[0];
  assert.deepEqual(row, {raw_sample: null, wire_value: null, sensor_status: 1, value_unverified: true});
  result = await post(candidate); assert.equal(result.status, 409); assert.equal((await result.json()).server_received_at, first.server_received_at);
  assert.equal((await post({...candidate, dropped_reports: 1})).status, 422);
  assert.equal(await count('firemask_reports'), 1);
  ok('service-role RPC persists null sensor data and acknowledges only exact duplicates');

  assert.equal((await post(makeReport('ordering', 20))).status, 202);
  assert.equal((await post(makeReport('ordering', 19))).status, 422);
  const zero = makeReport('zero', 1, {raw_sample: '00000', sensor_state: 'normal', sensor_status: 0x82});
  assert.equal((await post(zero)).status, 202);
  assert.equal((await db.query("SELECT wire_value FROM public.firemask_reports WHERE stream_id='zero'")).rows[0].wire_value, 0);
  ok('persistent high-water admission rejects older unused sequences and retains actual zero');

  let calls = databaseCalls;
  for (const change of [{extra: 1}, {seq: 0}, {seq: 1.2}, {raw_sample: 0}, {stream_id: 'bad\n'},
    {raw_sample: '1\n'}, {raw_sample: '1\r'}, {raw_sample: '1\u2028'}, {raw_sample: '1\u2029'},
    {stream_id: 'bad\u2028'}, {sensor_status: 256}, {source_mode: 'live_usb'}])
    assert.equal((await post(makeReport('invalid', 1, change))).status, 400);
  assert.equal((await post(makeReport('future', 1, {host_received_at: new Date(Date.now() + 60000).toISOString()}))).status, 422);
  assert.equal((await post(makeReport('bad-normal', 1, {raw_sample: '5', sensor_state: 'normal', sensor_status: 1}))).status, 422);
  assert.equal(databaseCalls, calls);
  ok('schema, trailing line terminators, sensor consistency and future clocks fail before database use');

  calls = databaseCalls;
  assert.equal((await handler(new Request(origin + '/functions/v1/firemask-device/report', {
    method: 'POST', headers: {'x-firemask-signature': 'a'.repeat(64)}, body: 'x'.repeat(2049),
  }))).status, 413);
  assert.equal((await status(handler, new Date(Date.now() - 61000).toISOString())).status, 401);
  assert.equal(databaseCalls, calls);
  result = await status(); assert.equal(result.status, 200);
  const deviceStatus = await result.json(); assert.equal(deviceStatus.value_unverified, true); assert.equal(deviceStatus.latest_report.device_id, 'DEV-3DP-01');
  for (const text of [secret, admin, 'signed_payload', 'canonical_sha256', '"report"']) assert.ok(!JSON.stringify(deviceStatus).includes(text));
  ok('bounded request and status HMAC checks; status contains no credential or signed payload');

  const snapshotTime = new Date().toISOString();
  const snapshotRequest = signature => new Request(origin + '/functions/v1/firemask-device/snapshot', {
    headers: {'x-firemask-time': snapshotTime, 'x-firemask-signature': signature},
  });
  const snapshotSignature = sign('firemask-device-snapshot-v1\nDEV-3DP-01\n' + snapshotTime);
  assert.equal((await handler(snapshotRequest(sign(canonicalDeviceStatus(snapshotTime))))).status, 401);
  const snapshot = await (await handler(snapshotRequest(snapshotSignature))).json();
  assert.equal(snapshot.status, 'ok'); assert.equal(snapshot.retained_reports, await count('firemask_reports'));
  assert.ok(snapshot.reports.length <= 40); assert.equal(snapshot.report_interval_ms, 30000);
  for (const row of snapshot.reports) {assert.equal(row.signature_verified, true); assert.equal(row.value_unverified, true);}
  const modernKey = 'sb_secret_isolated_fixture_key';
  const modern = createDeviceHandler({projectUrl: origin, serviceKey: modernKey, deviceSecret: secret,
    fetcher: async (url, options) => {
      assert.equal(options.headers.apikey, modernKey); assert.equal(options.headers.authorization, undefined);
      const body = JSON.parse(options.body); return Response.json(await rpc(body.p_report, body.p_canonical));
    }});
  assert.equal((await post(makeReport('modern-key'), undefined, modern)).status, 202);
  ok('bounded signed dashboard snapshot separates auth domains; modern admin key uses apikey only');

  const outage = createDeviceHandler({projectUrl: origin, serviceKey: admin, deviceSecret: secret, fetcher: async () => {throw new Error('fixture outage');}});
  assert.equal((await post(makeReport('outage'), undefined, outage)).status, 503);
  const wrongAck = createDeviceHandler({projectUrl: origin, serviceKey: admin, deviceSecret: secret,
    fetcher: async () => Response.json({status: 202, body: {...first, stream_id: 'wrong'}})});
  assert.equal((await post(makeReport('wrong-ack'), undefined, wrongAck)).status, 503);
  const redirect = createDeviceHandler({projectUrl: origin, serviceKey: admin, deviceSecret: secret,
    fetcher: async () => new Response(null, {status: 302, headers: {location: 'https://elsewhere.invalid/'}})});
  assert.equal((await post(makeReport('redirect'), undefined, redirect)).status, 503);
  const uncertainReport = makeReport('lost-response');
  const uncertain = createDeviceHandler({projectUrl: origin, serviceKey: admin, deviceSecret: secret,
    fetcher: async (...args) => {await fetcher(...args); throw new Error('fixture response lost after commit');}});
  assert.equal((await post(uncertainReport, undefined, uncertain)).status, 503);
  assert.equal((await post(uncertainReport)).status, 409);
  ok('outage, redirects and mismatched acknowledgements stay retryable');

  await db.exec('RESET ROLE;');
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`SET ROLE ${role};`);
    for (const sql of ['SELECT * FROM public.firemask_reports', 'SELECT public.firemask_prune_reports()',
      "SELECT public.firemask_admit_report('{}'::jsonb,''::text)"])
      await assert.rejects(db.query(sql), error => error.code === '42501');
    await db.exec('RESET ROLE;');
  }
  await db.exec('SET ROLE service_role;');
  await assert.rejects(db.query('DELETE FROM public.firemask_reports'), error => error.code === '42501');
  await db.exec('RESET ROLE;');
  ok('anonymous/user roles cannot read or invoke RPC; service role has no direct delete');

  const pruned = makeReport('retention', 500);
  assert.equal((await post(pruned)).status, 202);
  await db.exec("UPDATE public.firemask_reports SET server_received_at=clock_timestamp()-interval '8 days' WHERE stream_id='retention';");
  const cleanup = (await db.query('SELECT public.firemask_prune_reports() AS result')).rows[0].result;
  assert.equal(cleanup.status, 200); assert.equal(cleanup.body.deleted_reports, 1);
  assert.equal((await db.query("SELECT last_seq FROM public.firemask_streams WHERE stream_id='retention'")).rows[0].last_seq, 500);
  assert.equal((await post(pruned)).status, 422); assert.equal((await post(makeReport('retention', 499))).status, 422);
  assert.equal((await post(makeReport('retention', 501))).status, 202);
  ok('seven-day pruning preserves checkpoints and cannot revive old packets');

  await db.close(); db = new PGlite(directory);
  assert.equal((await post(candidate)).status, 409);
  assert.equal((await post(makeReport('retention', 499))).status, 422);
  ok('actual database close/reopen preserves exact replay and retention high-water protection');
  console.log(JSON.stringify({passed: checks, failed: 0, engine: 'embedded PostgreSQL/PGlite',
    multiConnectionContentionVerified: false, liveSupabaseDeploymentVerified: false, physicalEsp32ReceiptVerified: false}));
} catch (error) {
  console.log(JSON.stringify({failed: true, message: error.message, code: error.code})); process.exitCode = 1;
} finally {await db.close(); rmSync(directory, {recursive: true, force: true});}
