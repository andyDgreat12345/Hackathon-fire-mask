#!/usr/bin/env node
import {readFileSync, writeFileSync, openSync, fstatSync, closeSync, constants} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {fixtureReport, id, CHANNELS, BODY_LIMIT} from '../backends/supabase-v2/functions/firemask-v2/protocol.mjs';
import {checkedBase, readCredential} from './lib/transport.mjs';
import {withSpool} from './lib/spool.mjs';
import {flushSpool, readSnapshot, validateMode} from './lib/client.mjs';
import {mapFactoryJson} from './lib/factory-adapter.mjs';

const HELP = `Firemask integration kit (Node 22+; no dependencies)
  make-fixture --out FILE [--case unknown|valid|sensor-fault|no-fix] [--device-id ID] [--issuer-id ID] [--stream-id ID] [--seq N]
  send-fixture --file FILE --spool-dir DIR
  map-capture --file RAW_JSON --mapping VERIFIED_JSON --out FILE --stream-id ID --seq N
  send-capture --file FILE --spool-dir DIR
  send-report --file FILE --spool-dir DIR --source-mode gateway_live|device_live --confirm-live-data
  flush --spool-dir DIR [--confirm-live-data]
  check-snapshot [--device-id ID] [--out FILE]
Common network options: --timeout-ms 5000 --attempts 3 --deadline-ms 20000
Connection: FIREMASK_BASE_URL, FIREMASK_INGEST_KEY_ID, FIREMASK_INGEST_SECRET or FIREMASK_INGEST_SECRET_FILE.
Snapshot: FIREMASK_DASHBOARD_KEY_ID, FIREMASK_DASHBOARD_SECRET or FIREMASK_DASHBOARD_SECRET_FILE.
Optional trusted local-test certificate: FIREMASK_CA_FILE. HTTPS remains mandatory.
No secrets in command arguments. Existing output files are not overwritten.\n`;
const fieldNames = new Set(['out','case','device-id','issuer-id','stream-id','seq','file','spool-dir','mapping','source-mode','timeout-ms','attempts','deadline-ms']);
export function parseArgs(args) {
  const command = args[0] ?? 'help', opts = {};
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--confirm-live-data') { opts.confirmLive = true; continue; }
    const key = args[i].replace(/^--/,'');
    if (!args[i].startsWith('--') || !fieldNames.has(key) || Object.hasOwn(opts,key) || !args[i+1] || args[i+1].startsWith('--')) throw new Error('invalid_cli_argument');
    opts[key] = args[++i];
  }
  return {command, opts};
}
function required(opts, key) { if (!opts[key]) throw new Error('missing_required_argument'); return opts[key]; }
function readJson(file, limit = BODY_LIMIT) {
  let fd;
  try { fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); const stat = fstatSync(fd); if (!stat.isFile() || stat.size > limit) throw new Error('input_too_large_or_not_regular'); return JSON.parse(readFileSync(fd,'utf8')); }
  finally { if (fd !== undefined) closeSync(fd); }
}
function writeJson(file, value) { writeFileSync(file, JSON.stringify(value,null,2)+'\n', {flag:'wx',mode:0o600}); }
function positive(value, fallback, max) { const n = value === undefined ? fallback : Number(value); if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new Error('invalid_numeric_option'); return n; }
function connection(env, opts, kind = 'INGEST') {
  const keyId = env[`FIREMASK_${kind}_KEY_ID`]; if (!id(keyId)) throw new Error('missing_or_invalid_key_id');
  return {base: checkedBase(env.FIREMASK_BASE_URL), keyId, secret: readCredential({envValue:env[`FIREMASK_${kind}_SECRET`],file:env[`FIREMASK_${kind}_SECRET_FILE`]}),
    timeoutMs:positive(opts['timeout-ms'],5000,30000), maxAttempts:positive(opts.attempts,3,5), deadlineMs:positive(opts['deadline-ms'],20000,60000),
    ...(env.FIREMASK_CA_FILE ? {ca:readFileSync(env.FIREMASK_CA_FILE)} : {})};
}
function liveGate(source, opts) { if (['gateway_live','device_live'].includes(source) && !opts.confirmLive) throw new Error('live_data_requires_explicit_confirmation'); }
export async function main(argv = process.argv.slice(2), env = process.env) {
  const {command,opts} = parseArgs(argv);
  if (command === 'help' || command === '--help') { process.stdout.write(HELP); return; }
  if (command === 'make-fixture') {
    const report = fixtureReport({deviceId:opts['device-id'] ?? 'DEMO-FACTORY-01',issuerId:opts['issuer-id'] ?? 'demo-issuer',streamId:opts['stream-id'] ?? `fixture-${randomUUID()}`,seq:positive(opts.seq,1,Number.MAX_SAFE_INTEGER)});
    const kind = opts.case ?? 'unknown';
    if (!['unknown','valid','sensor-fault','no-fix'].includes(kind)) throw new Error('unknown_fixture_case');
    if (kind === 'unknown') report.observations = report.observations.map(o => ({...o,value:null,state:'unknown'}));
    if (kind === 'sensor-fault') { report.observations[0].value = null; report.observations[0].state = 'invalid'; }
    if (kind === 'no-fix') report.position = {fix_valid:false,fix_time:report.sample_time,latitude:null,longitude:null,altitude_m:null,altitude_datum:null,vertical_uncertainty_m:null};
    validateMode(report); writeJson(required(opts,'out'),report);
    return {created:true,source_mode:'synthetic_fixture',device_id:report.device_id,stream_id:report.stream_id,seq:report.seq};
  }
  if (command === 'map-capture') {
    const report = mapFactoryJson(readJson(required(opts,'file')),readJson(required(opts,'mapping')), {streamId:required(opts,'stream-id'),seq:positive(required(opts,'seq'),1,Number.MAX_SAFE_INTEGER)});
    writeJson(required(opts,'out'),report); return {created:true,source_mode:'recorded_capture',device_id:report.device_id};
  }
  if (command === 'check-snapshot') {
    if (opts['device-id'] && !id(opts['device-id'])) throw new Error('invalid_device_id');
    const snapshot = await readSnapshot(connection(env,opts,'DASHBOARD'),opts['device-id']);
    if (opts.out) writeJson(opts.out,snapshot);
    return {snapshot_verified:true,device_count:snapshot.devices.length,devices:snapshot.devices.map(d => ({device_id:d.device_id,source_mode:d.source_mode,connection_state:d.connection?.state ?? null,last_received_at:d.last_received_at ?? null}))};
  }
  if (['send-fixture','send-capture','send-report','flush'].includes(command)) {
    const config = connection(env,opts), dir = required(opts,'spool-dir');
    return withSpool(dir, async store => {
      if (command !== 'flush') {
        const report = readJson(required(opts,'file'));
        const source = command === 'send-fixture' ? 'synthetic_fixture' : command === 'send-capture' ? 'recorded_capture' : required(opts,'source-mode');
        if (command === 'send-report' && !['gateway_live','device_live'].includes(source)) throw new Error('live_command_requires_live_mode');
        liveGate(source,opts); validateMode(report,source);
        store.bind({version:1,base:config.base,key_id:config.keyId,device_id:report.device_id,issuer_id:report.issuer_id,stream_id:report.stream_id,source_mode:source});
        store.enqueue(report);
      }
      const binding = store.manifest();
      if (binding.base !== config.base || binding.key_id !== config.keyId) throw new Error('spool_endpoint_or_key_mismatch');
      liveGate(binding.source_mode,opts);
      for (const {report} of store.pending()) if (['device_id','issuer_id','stream_id','source_mode'].some(key => report[key] !== binding[key])) throw new Error('spool_identity_mismatch');
      return flushSpool(store,{...config,sourceMode:binding.source_mode});
    });
  }
  throw new Error('unknown_command');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(result => { if (result) { console.log(JSON.stringify(result)); if (result.pending > 0) process.exitCode = 2; } }).catch(error => {
    console.error(JSON.stringify({error:/^[a-z][a-z0-9_]+$/.test(error.message) ? error.message : 'operation_failed_no_secrets_logged'})); process.exitCode = 1;
  });
}
