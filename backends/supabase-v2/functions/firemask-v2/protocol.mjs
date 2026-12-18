// Web-standard module: shared by Edge Function, owner server and offline sender.
export const VERSION = 'firemask-v2';
export const PROFILE_ID = 'factory-intended-v1';
export const BODY_LIMIT = 16384;
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
export const SOURCE_MODES = ['device_live', 'gateway_live', 'synthetic_fixture', 'recorded_capture'];
export const STATES = ['valid', 'warming_up', 'initial_startup', 'unavailable', 'unsupported', 'invalid', 'stale', 'unknown'];
export const CAPABILITIES = [
  ['environment', 'Composite environmental sensing'], ['temperature', 'Temperature acquisition'],
  ['speaker', 'Audible indicator'], ['indicator', 'Warning lights'], ['battery', 'Battery'],
  ['microphone', 'Communications microphone'], ['charging', 'Wireless charging'],
  ['headlamp', 'Escape headlamp'], ['laser', 'Laser positioning light'],
  ['alarm_button', 'Alarm / network button'], ['light_button', 'Light / laser button'],
  ['filter', 'Replaceable filter'], ['network', 'IoT connection'],
].map(([id, label]) => ({id, label}));
// Bounds are input sanity limits, NOT calibrated safety thresholds.
export const CHANNELS = {
  tvoc_ppb: {label: 'TVOC', unit: 'ppb', min: 0, max: 65535, integer: true, sensor: 'ENS160 (intended)', capability: 'environment'},
  eco2_ppm: {label: 'Equivalent CO₂', unit: 'ppm', min: 0, max: 65535, integer: true, sensor: 'ENS160 estimate (intended)', capability: 'environment'},
  aqi_uba: {label: 'Air-quality index', unit: 'index_1_5', min: 1, max: 5, integer: true, sensor: 'ENS160 (intended)', capability: 'environment'},
  optical_red_counts: {label: 'Red optical counts', unit: 'count', min: 0, max: 262143, integer: true, sensor: 'MAX30105 (intended)', capability: 'environment'},
  optical_ir_counts: {label: 'IR optical counts', unit: 'count', min: 0, max: 262143, integer: true, sensor: 'MAX30105 (intended)', capability: 'environment'},
  optical_green_counts: {label: 'Green optical counts', unit: 'count', min: 0, max: 262143, integer: true, sensor: 'MAX30105 (intended)', capability: 'environment'},
  ambient_temperature_c: {label: 'Ambient temperature', unit: 'Cel', min: -100, max: 200, integer: false, sensor: 'Ambient sensor; identity pending', capability: 'temperature'},
  sensor_die_temperature_c: {label: 'Sensor die temperature', unit: 'Cel', min: -100, max: 200, integer: false, sensor: 'Die temperature; not ambient', capability: 'temperature'},
  battery_voltage_v: {label: 'Battery voltage', unit: 'V', min: 0, max: 100, integer: false, sensor: 'Power measurement; identity pending', capability: 'battery'},
  battery_percent: {label: 'Battery charge', unit: 'percent', min: 0, max: 100, integer: false, sensor: 'Gauge / documented estimate required', capability: 'battery'},
};
export const EVENT_STATES = {
  manual_alarm: ['pressed', 'released'], alarm_button: ['pressed', 'released'], light_button: ['pressed', 'released'],
  speaker: ['on', 'off', 'fault', 'unknown'], indicator: ['off', 'normal', 'warning', 'fault', 'unknown'],
  headlamp: ['on', 'off', 'fault', 'unknown'], laser: ['on', 'off', 'fault', 'unknown'],
  charging: ['charging', 'not_charging', 'full', 'fault', 'unknown'], filter_replaced: ['recorded'],
};
const enc = new TextEncoder();
export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
export const id = value => typeof value === 'string' && ID_PATTERN.test(value);
export const text = (value, max = 120) => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
export const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const uint = value => Number.isSafeInteger(value) && value >= 0;
const maybeText = (value, max = 80) => value === null || text(value, max);
const maybeTime = (value, now) => value === null || (iso(value) && Date.parse(value) <= now + 5000);
export const secretValid = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const hex = bytes => [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, '0')).join('');
export async function sha256Hex(value) { return hex(await crypto.subtle.digest('SHA-256', typeof value === 'string' ? enc.encode(value) : value)); }
// The cloud simulator persists JSONB. Sort its keys before signing so a retry
// remains byte-identical across database round trips and worker restarts.
export function stablePacketJson(value) {
  const ordered=value=>Array.isArray(value)?value.map(ordered):object(value)?
    Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])])):value;
  return JSON.stringify(ordered(value));
}
export async function canonicalRequest({method, target, keyId, timestamp = '', body = ''}) {
  return ['firemask-v2-request', method.toUpperCase(), target, keyId, timestamp, await sha256Hex(body)].join('\n');
}
export async function signRequest(secret, request) {
  if (!secretValid(secret)) throw new Error('invalid_signing_secret');
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(await canonicalRequest(request))));
}
export async function verifyRequest(secret, request, signature) {
  if (!secretValid(secret) || typeof signature !== 'string' || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['verify']);
  const bytes = Uint8Array.from(signature.match(/../g), pair => parseInt(pair, 16));
  return crypto.subtle.verify('HMAC', key, bytes, enc.encode(await canonicalRequest(request)));
}

export function validateReport(r, now = Date.now()) {
  const fail = reason => ({ok: false, reason});
  if (!exact(r, ['schema_version', 'device_id', 'profile_id', 'issuer_id', 'stream_id', 'seq', 'source_mode', 'sample_time', 'firmware_version', 'adapter', 'observations', 'events', 'position', 'health'])) return fail('invalid_fields');
  if (r.schema_version !== VERSION || r.profile_id !== PROFILE_ID || ![r.device_id, r.issuer_id, r.stream_id].every(id) || !uint(r.seq) || r.seq < 1 || !SOURCE_MODES.includes(r.source_mode)) return fail('invalid_identity');
  if (!maybeTime(r.sample_time, now) || !maybeText(r.firmware_version)) return fail('invalid_sample_metadata');
  if (!exact(r.adapter, ['name', 'version', 'origin_authenticated', 'clock_source']) || !id(r.adapter.name) || !id(r.adapter.version) || typeof r.adapter.origin_authenticated !== 'boolean' || !['device', 'gateway', 'unknown'].includes(r.adapter.clock_source)) return fail('invalid_adapter');
  if (r.source_mode === 'device_live' && (!r.adapter.origin_authenticated || r.adapter.clock_source !== 'device')) return fail('device_origin_required');
  if (r.source_mode !== 'device_live' && r.adapter.origin_authenticated) return fail('unsupported_origin_auth_claim');
  if (r.adapter.clock_source === 'unknown' && r.sample_time !== null) return fail('unknown_clock_has_time');
  if (!Array.isArray(r.observations) || r.observations.length > 10) return fail('invalid_observations');
  const seen = new Set();
  for (const o of r.observations) {
    if (!exact(o, ['channel', 'value', 'unit', 'state', 'sample_time']) || !Object.hasOwn(CHANNELS, o.channel) || seen.has(o.channel)) return fail('unknown_or_duplicate_channel');
    seen.add(o.channel); const rule = CHANNELS[o.channel];
    if (o.unit !== rule.unit || !STATES.includes(o.state) || !maybeTime(o.sample_time, now) || (o.sample_time !== null && o.sample_time !== r.sample_time)) return fail('invalid_channel_metadata');
    if (o.state === 'valid') {
      if (typeof o.value !== 'number' || !Number.isFinite(o.value) || o.value < rule.min || o.value > rule.max || (rule.integer && !Number.isInteger(o.value)) || o.sample_time === null) return fail('invalid_channel_value');
    } else if (o.value !== null) return fail('invalid_state_requires_null');
  }
  if (!Array.isArray(r.events) || r.events.length > 16) return fail('invalid_events');
  const eventIds = new Set();
  for (const e of r.events) {
    if (!exact(e, ['event_id', 'kind', 'state', 'occurred_at']) || !id(e.event_id) || eventIds.has(e.event_id) || !Object.hasOwn(EVENT_STATES, e.kind) || !EVENT_STATES[e.kind].includes(e.state) || !maybeTime(e.occurred_at, now) || (e.occurred_at !== null && e.occurred_at !== r.sample_time)) return fail('invalid_event');
    eventIds.add(e.event_id);
  }
  if (r.position !== null) {
    const p = r.position;
    if(!object(p))return fail('invalid_position');
    const optional=['horizontal_uncertainty_m','reference_id'].filter(k=>Object.hasOwn(p,k));
    if (!exact(p, ['fix_valid', 'fix_time', 'latitude', 'longitude', 'altitude_m', 'altitude_datum', 'vertical_uncertainty_m',...optional]) || ![true, false, null].includes(p.fix_valid) || !maybeTime(p.fix_time, now)) return fail('invalid_position');
    if (Object.hasOwn(p,'horizontal_uncertainty_m') && p.horizontal_uncertainty_m!==null &&
      (!Number.isFinite(p.horizontal_uncertainty_m)||p.horizontal_uncertainty_m<0||p.horizontal_uncertainty_m>20000)) return fail('invalid_horizontal_uncertainty');
    if (Object.hasOwn(p,'reference_id') && p.reference_id!==null && !id(p.reference_id)) return fail('invalid_reference_id');
    if (p.fix_valid === true) {
      if (p.fix_time === null || !Number.isFinite(p.latitude) || p.latitude < -90 || p.latitude > 90 || !Number.isFinite(p.longitude) || p.longitude < -180 || p.longitude > 180) return fail('invalid_position_fix');
      if (p.altitude_m !== null && (!Number.isFinite(p.altitude_m) || Math.abs(p.altitude_m) > 20000 || !['ellipsoid_m', 'mean_sea_level_m', 'entry_relative_m'].includes(p.altitude_datum))) return fail('invalid_altitude');
      if (p.altitude_m === null && p.altitude_datum !== null) return fail('datum_without_altitude');
      if (p.vertical_uncertainty_m !== null && (!Number.isFinite(p.vertical_uncertainty_m) || p.vertical_uncertainty_m < 0 || p.vertical_uncertainty_m > 20000)) return fail('invalid_uncertainty');
    } else if (['latitude', 'longitude', 'altitude_m', 'altitude_datum', 'vertical_uncertainty_m'].some(k => p[k] !== null) ||
      optional.some(k=>p[k]!==null)) return fail('invalid_fix_requires_null');
  }
  if (!exact(r.health, ['uptime_ms', 'queued_reports', 'dropped_reports', 'connection_type']) || ['uptime_ms', 'queued_reports', 'dropped_reports'].some(k => r.health[k] !== null && !uint(r.health[k])) || ![null, 'wifi', 'cellular', 'usb_gateway', 'ble_gateway', 'vendor_api', 'simulation'].includes(r.health.connection_type)) return fail('invalid_health');
  return {ok: true};
}

export function validateAdmin(action, p, now = Date.now()) {
  const base = object(p) && id(p.operation_id) && text(p.actor, 120);
  if (!base) return false;
  if (action === 'devices') {
    return exact(p, ['operation_id', 'actor', 'device_id', 'label', 'profile_id', 'source_mode', 'issuer_id', 'credential_id', 'ingest_enabled', 'capability_state', 'hardware_revision', 'firmware_version', 'enabled_channels', 'position_enabled']) &&
      id(p.device_id) && text(p.label, 100) && p.profile_id === PROFILE_ID && SOURCE_MODES.includes(p.source_mode) &&
      (p.issuer_id === null || id(p.issuer_id)) && (p.credential_id === null || id(p.credential_id)) && typeof p.ingest_enabled === 'boolean' &&
      ['intended', 'documented', 'connected', 'validated'].includes(p.capability_state) && maybeText(p.hardware_revision) && maybeText(p.firmware_version) &&
      Array.isArray(p.enabled_channels) && p.enabled_channels.length <= 10 && new Set(p.enabled_channels).size === p.enabled_channels.length && p.enabled_channels.every(k => Object.hasOwn(CHANNELS, k)) && typeof p.position_enabled === 'boolean' &&
      (!p.ingest_enabled || (p.issuer_id !== null && p.credential_id !== null && p.capability_state !== 'intended')) &&
      !(p.source_mode === 'synthetic_fixture' && p.capability_state === 'validated');
  }
  if (action === 'maintenance') return exact(p, ['operation_id', 'actor', 'device_id', 'kind', 'installed_at', 'expires_at', 'expiry_basis']) &&
    id(p.device_id) && ['filter_replacement', 'inspection', 'battery_check'].includes(p.kind) && maybeTime(p.installed_at, now) && (p.expires_at === null || iso(p.expires_at)) &&
    ['manufacturer_label', 'manual_schedule', 'unknown'].includes(p.expiry_basis) && (p.expires_at === null || p.installed_at === null || Date.parse(p.expires_at) >= Date.parse(p.installed_at));
  if (action === 'faults/ack') return exact(p, ['operation_id', 'actor', 'device_id', 'fault_id']) && id(p.device_id) && typeof p.fault_id === 'string' && /^[1-9][0-9]{0,17}$/.test(p.fault_id);
  return false;
}

export function fixtureReport({deviceId = 'DEMO-FACTORY-01', issuerId = 'demo-issuer', streamId = 'demo-stream', seq = 1, now = Date.now()} = {}) {
  const at = new Date(now).toISOString();
  return {schema_version: VERSION, device_id: deviceId, profile_id: PROFILE_ID, issuer_id: issuerId, stream_id: streamId, seq,
    source_mode: 'synthetic_fixture', sample_time: at, firmware_version: 'simulation-1',
    adapter: {name: 'fixture-generator', version: '1', origin_authenticated: false, clock_source: 'gateway'},
    observations: [{channel: 'tvoc_ppb', value: 120, unit: 'ppb', state: 'valid', sample_time: at},
      {channel: 'ambient_temperature_c', value: null, unit: 'Cel', state: 'unavailable', sample_time: at},
      {channel: 'battery_percent', value: 82, unit: 'percent', state: 'valid', sample_time: at}],
    events: [], position: null, health: {uptime_ms: 1000, queued_reports: 0, dropped_reports: 0, connection_type: 'simulation'}};
}

function connection(device, report, now) {
  if (!device.ingest_enabled && device.capability_state === 'intended') return {state: 'planned', age_seconds: null};
  if (!report) return {state: 'no_data', age_seconds: null};
  const sample = report.report?.sample_time, receipt = report.server_received_at;
  const age = iso(sample) && Number.isFinite(Date.parse(receipt)) ? Math.max(now - Date.parse(sample), now - Date.parse(receipt)) : null;
  const age_seconds = age === null ? null : Math.max(0, Math.floor(age / 1000));
  if (device.source_mode === 'synthetic_fixture') return {state: 'simulated', age_seconds};
  if (device.source_mode === 'recorded_capture') return {state: 'recorded', age_seconds};
  return {state: age === null || age < 0 ? 'unknown' : age <= 75000 ? 'recent' : age <= 180000 ? 'stale' : 'offline', age_seconds};
}

export function projectSnapshot(raw, now = Date.now()) {
  if (!object(raw) || !Array.isArray(raw.devices) || raw.devices.length > 20) throw new Error('invalid_snapshot');
  return {schema_version: VERSION, server_time: new Date(now).toISOString(), simulation_separate: true,
    devices: raw.devices.map(d => {
      if (!id(d.device_id) || !SOURCE_MODES.includes(d.source_mode) || !Array.isArray(d.channels) || !Array.isArray(d.events) || !Array.isArray(d.faults) || !Array.isArray(d.maintenance)) throw new Error('invalid_snapshot_device');
      const rows = new Map(d.channels.map(x => [x.channel, x]));
      return {device_id: d.device_id, label: d.label, profile_id: d.profile_id, source_mode: d.source_mode,
        ingest_enabled: d.ingest_enabled, capability_state: d.capability_state, hardware_revision: d.hardware_revision,
        firmware_version: d.latest_report?.report?.firmware_version ?? d.firmware_version,
        last_received_at: d.latest_report?.server_received_at ?? null, connection: connection(d, d.latest_report, now),
        health: d.latest_report?.report?.health ?? null, position: d.latest_report?.report?.position ?? null,
        channels: Object.entries(CHANNELS).map(([channel, rule]) => {
          const row = rows.get(channel), age = row?.sample_time ? Math.max(0, Math.floor((now - Date.parse(row.sample_time)) / 1000)) : null;
          let state = row?.state ?? (d.enabled_channels.includes(channel) ? 'unknown' : 'unsupported');
          if (state === 'valid' && (age === null || age > 180)) state = 'stale';
          return {channel, label: rule.label, value: state === 'valid' ? row?.value ?? null : null, unit: rule.unit,
            state, sample_time: row?.sample_time ?? null, age_seconds: age, sensor: rule.sensor};
        }),
        capabilities: CAPABILITIES.map(c => ({...c, state: d.capability_state})),
        faults: d.faults, events: d.events, maintenance: d.maintenance};
    })};
}
