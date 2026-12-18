import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';

const dir = mkdtempSync(path.join(tmpdir(), 'firemask-device-d1-'));
let mf, checks = 0;
try {
  await build({entryPoints: ['lib/device-report.ts', 'lib/ingest.ts', 'lib/dashboard-data.ts', 'lib/wire.ts'], bundle: true, platform: 'node', format: 'esm', outdir: path.join(dir, 'code'), logLevel: 'silent'});
  const {handleDeviceReport, canonicalDeviceReport, handleDeviceStatus, canonicalDeviceStatus, readDeviceReportBody} = await import(pathToFileURL(path.join(dir, 'code/device-report.js')));
  const {handleIngest} = await import(pathToFileURL(path.join(dir, 'code/ingest.js')));
  const {loadDashboardData} = await import(pathToFileURL(path.join(dir, 'code/dashboard-data.js')));
  const {canonicalSigningString, signCanonical} = await import(pathToFileURL(path.join(dir, 'code/wire.js')));
  const options = {modules: true, script: 'export default {fetch(){return new Response("local direct-device D1 fixture")}}', d1Databases: {DB: 'firemask-device-d1-fixture'}, d1Persist: path.join(dir, 'persist')};
  mf = new Miniflare(options);
  let db = await mf.getD1Database('DB');
  for (const file of readdirSync('drizzle').filter(name => name.endsWith('.sql')).sort())
    for (const sql of readFileSync(path.join('drizzle', file), 'utf8').split('--> statement-breakpoint'))
      if (sql.trim()) await db.prepare(sql).run();
  const now = Date.now(), secret = 'isolated-device-d1-test-secret', at = offset => new Date(now + offset).toISOString();
  const report = (stream = 'device-test', seq = 1, fields = {}) => ({device_id: 'DEV-3DP-01', stream_id: stream, seq, source_mode: 'live_esp32', raw_sample: null, sensor_state: 'not_found', sensor_status: null, sensor_part_id: null, firmware_version: 'firemask-wifi-0.1.0', host_received_at: at(0), uptime_ms: 1000, dropped_reports: 0, ...fields});
  const signature = (e, key = secret) => signCanonical(key, canonicalDeviceReport(e));
  const post = async (e, key = secret, clock = now) => handleDeviceReport(db, await signature(e, key), e, clock, {deviceSecret: secret});
  const status = async (timestamp = at(0), key = secret, clock = now) => handleDeviceStatus(db, await signCanonical(key, canonicalDeviceStatus(timestamp)), timestamp, clock, {deviceSecret: secret});
  const count = async table => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;
  const ok = label => { checks++; console.log(`PASS ${label}`); };

  assert.equal((await post(report(), 'wrong')).status, 401);
  assert.equal(await count('devices'), 0); assert.equal(await count('device_reports'), 0); assert.equal(await count('ingest_stats'), 0);
  ok('bad HMAC creates no device, sensor row, or counter metadata');

  const initial = report('initial', 2);
  let r = await post(initial); assert.equal(r.status, 202); assert.equal(r.body.raw_sample, null); assert.equal(r.body.wire_value, null);
  let row = await db.prepare('SELECT * FROM device_reports').first();
  assert.equal(row.raw_sample, null); assert.equal(row.wire_value, null); assert.equal(row.sensor_state, 'not_found'); assert.equal(row.sensor_status, null); assert.equal(row.sensor_part_id, null); assert.equal(row.signature_verified, 1); assert.equal(row.value_unverified, 1);
  assert.equal(row.signed_payload, canonicalDeviceReport(initial));
  ok('missing sensor heartbeat stores exact signed metadata and NULL rather than zero');

  assert.equal((await post(initial)).status, 409);
  for (const change of [{dropped_reports: 1}, {uptime_ms: 1001}, {sensor_part_id: 0x160}, {host_received_at: at(-1)}, {sensor_state: 'read_error'}]) assert.equal((await post({...initial, ...change})).status, 422);
  assert.equal((await post(report('initial', 1))).status, 422); assert.equal(await count('device_reports'), 1);
  ok('only complete persisted identical reports acknowledge duplicate; changed metadata and lower sequence reject');

  const concurrent = await Promise.all([post(report('same', 1)), post(report('same', 1))]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), [202, 409]);
  await Promise.all([post(report('ordered', 20)), post(report('ordered', 19))]);
  assert.equal((await db.prepare("SELECT MAX(seq) AS n FROM device_reports WHERE stream_id='ordered'").first()).n, 20);
  assert.equal((await post(report('ordered', 18))).status, 422);
  ok('actual concurrent D1 insertion accepts once and persistent MAX cannot roll backward');

  const normal = {raw_sample: '00000', sensor_state: 'normal', sensor_status: 0x82, sensor_part_id: 0x160};
  assert.equal((await post(report('zero', 1, normal))).status, 202);
  row = await db.prepare("SELECT raw_sample,wire_value,value_unverified FROM device_reports WHERE stream_id='zero'").first();
  assert.deepEqual(row, {raw_sample: '00000', wire_value: 0, value_unverified: 1});
  for (const fields of [{...normal, sensor_status: 0}, {...normal, sensor_status: 0xc2}, {...normal, sensor_status: 0x86}, {...normal, sensor_status: 0x80}, {...normal, sensor_part_id: null}, {...normal, raw_sample: null}, {...normal, sensor_state: 'read_error'}]) assert.equal((await post(report('invalid-normal', 1, fields))).status, 422);
  for (const [state, sensorStatus] of [['warming_up', 0x86], ['initial_startup', 0x8a], ['invalid_output', 0x8e], ['read_error', null], ['no_new_data', 0x80]]) assert.equal((await post(report(state, 1, {sensor_state: state, sensor_status: sensorStatus, sensor_part_id: 0x160}))).status, 202);
  assert.equal((await post(report('bad-warmup', 1, {sensor_state: 'warming_up', sensor_status: 0x82}))).status, 422);
  ok('zero is retained only as an actual normal report; status, part ID, new-data and null-state consistency enforced');

  for (const fields of [{extra: 1}, {raw_sample: 0}, {raw_sample: '65536'}, {raw_sample: '１２'}, {stream_id: 'bad\nstream'}, {stream_id: 'x'.repeat(81)}, {seq: Number.MAX_SAFE_INTEGER + 1}, {seq: 0}, {seq: 1.2}, {sensor_status: 256}, {sensor_part_id: 65536}, {uptime_ms: 0x100000000}, {dropped_reports: -1}, {source_mode: 'live_usb'}, {firmware_version: 'invented'}, {device_id: 'another-device'}]) assert.equal((await post(report('schema', 1, fields))).status, 400);
  for (const newline of ['\n', '\r', '\u2028', '\u2029']) {
    assert.equal((await post(report('schema', 1, {stream_id: 'stream' + newline}))).status, 400);
    assert.equal((await post(report('schema', 1, {raw_sample: '1' + newline}))).status, 400);
  }
  const missing = report(); delete missing.sensor_status; assert.equal((await post(missing)).status, 400);
  assert.equal((await post(report('future', 1, {host_received_at: at(5001)}))).status, 422);
  assert.equal((await post(report('malformed-time', 1, {host_received_at: '2026-02-30T00:00:00.000Z'}))).status, 422);
  assert.equal((await post(report('no-ms', 1, {host_received_at: at(0).replace('.000Z', 'Z').replace(/\.\d{3}Z$/, 'Z')}))).status, 422);
  ok('exact schema, bounded ASCII, integers, canonical UTC milliseconds and future clocks reject');

  const old = report('old-backlog', 1, {host_received_at: at(-180000)});
  assert.equal((await post(old, secret, now + 1)).status, 202);
  r = await status(at(1), secret, now + 1); assert.equal(r.status, 200); assert.equal(r.body.latest_report.raw_sample, null); assert.equal(r.body.freshness.status, 'offline');
  assert.equal((await post(report('fresh-null'), secret, now + 2)).status, 202);
  r = await status(at(2), secret, now + 2); assert.equal(r.body.freshness.status, 'live_recent'); assert.equal(r.body.latest_report.sensor_state, 'not_found'); assert.equal(r.body.latest_report.raw_sample, null);
  assert.equal((await status(at(120003), secret, now + 120003)).body.freshness.status, 'offline');
  const statusJson = JSON.stringify(r.body); assert.ok(!statusJson.includes('signed_payload')); assert.ok(!statusJson.includes('building')); assert.ok(!statusJson.includes('label')); assert.ok(!statusJson.includes('user')); assert.ok(!statusJson.includes(secret));
  ok('device-only status can show a fresh connection with missing sensor; old backlog, age and output scope remain truthful');

  assert.equal((await status(at(0), 'wrong')).status, 401);
  assert.equal((await status(at(-60001))).status, 401); assert.equal((await status(at(60001))).status, 401);
  assert.equal((await status(at(-60000))).status, 200); assert.equal((await status(at(60000))).status, 200);
  assert.equal((await status('2026-02-30T00:00:00.000Z')).status, 401);
  assert.equal((await status(at(0).replace(/\.\d{3}Z$/, 'Z'))).status, 401);
  assert.equal((await handleDeviceStatus(db, '', at(0), now, {deviceSecret: ''})).status, 503);
  ok('headless status requires HMAC and strict timestamp within sixty seconds both ways');

  const legacy = {device_id: 'DEV-3DP-01', stream_id: 'gateway', seq: 1, event_id: 'gateway:1', source_mode: 'live_esp32', raw_sample: '42', host_received_at: at(0), device_time_text: null};
  assert.equal((await handleIngest(db, await signCanonical(secret, canonicalSigningString(legacy)), legacy, now, {deviceSecret: secret})).status, 400);
  ok('legacy USB gateway path refuses direct-ESP32 source claims');

  const badDb = {batch: async () => { throw new Error('outage'); }, prepare: () => { throw new Error('outage'); }};
  const outage = report('outage');
  assert.equal((await handleDeviceReport(badDb, await signature(outage), outage, now, {deviceSecret: secret})).status, 503);
  assert.equal((await handleDeviceReport(badDb, await signature(outage, 'wrong'), outage, now, {deviceSecret: secret})).status, 401);
  assert.equal((await handleDeviceStatus(badDb, await signCanonical(secret, canonicalDeviceStatus(at(0))), at(0), now, {deviceSecret: secret})).status, 503);
  const uncertain = report('uncertain');
  const uncertainDb = {prepare: sql => db.prepare(sql), batch: async statements => { await db.batch(statements); throw new Error('receipt lost'); }};
  assert.equal((await handleDeviceReport(uncertainDb, await signature(uncertain), uncertain, now, {deviceSecret: secret})).status, 503);
  assert.equal((await post(uncertain)).status, 409);
  ok('outages are retryable and uncertain committed writes are acknowledged only after reading the exact persisted report');

  let request = new Request('https://fixture.test/api/device/report', {method: 'POST', body: JSON.stringify(initial)});
  assert.equal((await readDeviceReportBody(request)).ok, true);
  request = new Request('https://fixture.test/api/device/report', {method: 'POST', body: 'x'.repeat(2049)});
  assert.equal((await readDeviceReportBody(request)).result.status, 413);
  request = new Request('https://fixture.test/api/device/report', {method: 'POST', body: new Uint8Array([0xff])});
  assert.equal((await readDeviceReportBody(request)).result.status, 400);
  ok('HTTP body byte bound and fatal UTF-8 parsing reject oversized and invalid requests');

  const before = await count('device_reports');
  await mf.dispose(); mf = new Miniflare(options); db = await mf.getD1Database('DB');
  assert.equal(await count('device_reports'), before); assert.equal((await post(initial)).status, 409); assert.equal((await post(report('initial', 1))).status, 422);
  ok('D1 persists null measurements, exact replay acknowledgement and ordering across worker restart');

  const data = await loadDashboardData(db, now + 2);
  assert.ok(data.events.some(event => event.sourceMode === 'live_esp32' && event.rawSample === null && event.wireValue === null));
  assert.equal(data.totals.accepted, await count('events') + await count('device_reports'));
  assert.ok(data.perSource.some(source => source.source_mode === 'live_esp32'));
  ok('dashboard unions direct reports without invented values and counts accepted persisted rows');
  console.log(`Direct device D1 checks: ${checks} passed, 0 failed`);
} finally {
  if (mf) await mf.dispose();
  rmSync(dir, {recursive: true, force: true});
}
