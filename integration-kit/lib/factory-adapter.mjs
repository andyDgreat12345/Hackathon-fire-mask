import {CHANNELS, STATES, PROFILE_ID, VERSION, iso, id, validateReport} from '../../backends/supabase-v2/functions/firemask-v2/protocol.mjs';

function atPath(raw, path) {
  if (path === null) return undefined;
  if (!Array.isArray(path) || path.length < 1 || path.length > 8 || path.some(p => typeof p !== 'string' || !/^[A-Za-z0-9_:-]{1,80}$/.test(p) || ['__proto__','prototype','constructor'].includes(p))) throw new Error('mapping_path_invalid');
  let value = raw; for (const key of path) { if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined; value = value[key]; } return value;
}
// This is a field-mapping plug point for a documented JSON packet. It is NOT a
// serial/BLE/MQTT parser, and the unverified factory template intentionally fails.
export function mapFactoryJson(raw, mapping, {streamId, seq, sourceMode = 'recorded_capture'} = {}) {
  if (mapping?.schema_version !== 'firemask-factory-json-map-v1' || mapping.verified !== true ||
      typeof mapping.reviewed_by !== 'string' || !mapping.reviewed_by.trim() || typeof mapping.mapping_reference !== 'string' || !mapping.mapping_reference.trim()) throw new Error('factory_mapping_not_verified');
  if (!['recorded_capture','gateway_live'].includes(sourceMode) || !id(mapping.device_id) || !id(mapping.issuer_id) || !id(streamId)) throw new Error('mapping_identity_invalid');
  if (!Array.isArray(mapping.channels) || !mapping.channels.length || mapping.channels.length > 10) throw new Error('mapping_channels_invalid');
  const rawTime = atPath(raw, mapping.timestamp_path), sampleTime = iso(rawTime) ? rawTime : null;
  const observations = mapping.channels.map(m => {
    const definition = CHANNELS[m.channel];
    if (!definition || m.unit !== definition.unit || !Number.isFinite(m.scale) || !Number.isFinite(m.offset) || !m.states || typeof m.states !== 'object') throw new Error('mapping_channel_invalid');
    const rawValue = atPath(raw, m.value_path), rawState = atPath(raw, m.state_path);
    let state = rawState !== undefined && Object.hasOwn(m.states, String(rawState)) ? m.states[String(rawState)] : 'unknown';
    if (!STATES.includes(state)) throw new Error('mapping_state_invalid');
    const candidate = typeof rawValue === 'number' && Number.isFinite(rawValue) ? rawValue * m.scale + m.offset : null;
    if (state === 'valid' && (candidate === null || sampleTime === null)) state = 'invalid';
    return {channel: m.channel, value: state === 'valid' ? candidate : null, unit: m.unit, state, sample_time: sampleTime};
  });
  const firmware = atPath(raw, mapping.firmware_path);
  const report = {schema_version: VERSION, device_id: mapping.device_id, profile_id: PROFILE_ID,
    issuer_id: mapping.issuer_id, stream_id: streamId, seq, source_mode: sourceMode, sample_time: sampleTime,
    firmware_version: typeof firmware === 'string' ? firmware : null,
    adapter: {name: 'factory-json-map', version: '1', origin_authenticated: false, clock_source: sampleTime === null ? 'unknown' : 'device'},
    observations, events: [], position: null, health: {uptime_ms: null, queued_reports: null, dropped_reports: null, connection_type: null}};
  if (!validateReport(report).ok) throw new Error('mapped_report_invalid');
  return report;
}
