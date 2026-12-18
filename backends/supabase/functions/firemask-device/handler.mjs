import {
  canonicalDeviceReport, canonicalDeviceStatus, readDeviceReportBody,
  sensorConsistency, validateDeviceReport, validateHostClock, verifySignature,
  computeLiveStatus, PINNED_DEVICE_ID, DEVICE_STATUS_CLOCK_SKEW_MS,
} from './protocol.mjs';

const reply = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store'}});
const reject = (status, reason) => reply(status, {status: 'rejected', reason});
const iso = text => typeof text === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(text) &&
  Number.isFinite(Date.parse(text)) && new Date(text).toISOString() === text;
const statusFields = ['device_id', 'stream_id', 'seq', 'source_mode', 'raw_sample', 'wire_value',
  'sensor_state', 'sensor_status', 'sensor_part_id', 'firmware_version', 'host_received_at',
  'server_received_at', 'uptime_ms', 'dropped_reports', 'value_unverified', 'signature_verified'];

function cleanRow(row) {
  const packet = Object.fromEntries(['device_id', 'stream_id', 'seq', 'source_mode', 'raw_sample', 'sensor_state',
    'sensor_status', 'sensor_part_id', 'firmware_version', 'host_received_at', 'uptime_ms', 'dropped_reports'].map(key => [key, row[key]]));
  if (!validateDeviceReport(packet) || sensorConsistency(packet) || !iso(packet.host_received_at) ||
    !Number.isFinite(Date.parse(row.server_received_at)) || row.signature_verified !== true || row.value_unverified !== true ||
    row.wire_value !== (row.raw_sample === null ? null : Number(row.raw_sample))) throw new Error('invalid_status_readback');
  const result = Object.fromEntries(statusFields.map(key => [key, row[key] ?? null]));
  result.server_received_at = new Date(result.server_received_at).toISOString();
  return result;
}

function cloudFreshness(row, time) {
  const base = computeLiveStatus(row?.host_received_at ?? null, time, row?.server_received_at ?? null);
  if (base.ageSeconds === null) return base;
  const age = Math.max(time - Date.parse(row.host_received_at), time - Date.parse(row.server_received_at));
  return {status: age <= 75000 ? 'live_recent' : age <= 180000 ? 'stale' : 'offline', ageSeconds: base.ageSeconds};
}

async function boundedJson(response, max = 8192) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('no_upstream_body');
  const chunks = []; let length = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > max) {await reader.cancel(); throw new Error('upstream_body_limit');}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.byteLength;}
  return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
}

export function createDeviceHandler({projectUrl, serviceKey, deviceSecret, fetcher = fetch, now = Date.now}) {
  // Credentials are restricted to the exact official project origin. A future
  // custom domain needs an explicit reviewed change, not an arbitrary URL.
  const validProject = /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(projectUrl);
  const configured = validProject && serviceKey.length >= 20 && /^[0-9a-fA-F]{64}$/.test(deviceSecret);
  // Modern secret keys are not JWTs. Send them only as apikey; legacy fallback
  // additionally needs its JWT Authorization header.
  const dbHeaders = {'apikey': serviceKey, 'content-type': 'application/json'};
  if (!serviceKey.startsWith('sb_secret_')) dbHeaders.authorization = `Bearer ${serviceKey}`;
  const upstream = (path, options = {}) => fetcher(projectUrl + path, {
    ...options, headers: {...dbHeaders, ...options.headers}, redirect: 'manual', signal: AbortSignal.timeout(5000),
  });
  return async request => {
    try {
      const path = new URL(request.url).pathname.replace(/\/$/, '');
      const route = path.split('/').at(-1);
      if (!['report', 'status', 'snapshot'].includes(route)) return reject(404, 'not_found');
      if (request.method !== (route === 'report' ? 'POST' : 'GET')) return reject(405, 'method_not_allowed');
      if (!configured) return reply(503, {status: 'error', reason: 'receiver_not_configured'});
      const signature = request.headers.get('x-firemask-signature') ?? '';
      if (!/^[0-9a-fA-F]{64}$/.test(signature)) return reject(401, 'bad_signature');
      const time = now();
      if (route !== 'report') {
        const timestamp = request.headers.get('x-firemask-time') ?? '';
        if (!iso(timestamp) || Math.abs(Date.parse(timestamp) - time) > DEVICE_STATUS_CLOCK_SKEW_MS)
          return reject(401, 'invalid_status_time');
        const canonical = route === 'snapshot' ? `firemask-device-snapshot-v1\n${PINNED_DEVICE_ID}\n${timestamp}` : canonicalDeviceStatus(timestamp);
        if (!await verifySignature(deviceSecret, canonical, signature)) return reject(401, 'bad_signature');
        const response = await upstream('/rest/v1/firemask_reports?select=' + statusFields.join(',') +
          '&device_id=eq.' + PINNED_DEVICE_ID + '&order=server_received_at.desc,id.desc&limit=' + (route === 'snapshot' ? 40 : 1),
          route === 'snapshot' ? {headers: {'prefer': 'count=exact'}} : {});
        if (!response.ok) throw new Error('status_read_failed');
        const rows = await boundedJson(response, route === 'snapshot' ? 65536 : 8192);
        if (!Array.isArray(rows) || rows.length > (route === 'snapshot' ? 40 : 1)) throw new Error('invalid_status_readback');
        const reports = rows.map(cleanRow), latest = reports[0] ?? null;
        let retained = null;
        if (route === 'snapshot') {
          const total = response.headers.get('content-range')?.match(/\/(\d+)$/)?.[1];
          retained = total === undefined ? NaN : Number(total);
          if (!Number.isSafeInteger(retained) || retained < reports.length) throw new Error('invalid_retained_count');
        }
        return reply(200, {status: 'ok', device_id: PINNED_DEVICE_ID, latest_report: latest,
          ...(route === 'snapshot' ? {reports, retained_reports: retained} : {}),
          freshness: cloudFreshness(latest, time), report_interval_ms: 30000,
          value_unverified: true, server_now: new Date(time).toISOString()});
      }
      const parsed = await readDeviceReportBody(request);
      if (!parsed.ok) return reply(parsed.result.status, parsed.result.body);
      const report = validateDeviceReport(parsed.body);
      if (!report) return reject(400, 'invalid_device_report');
      const canonical = canonicalDeviceReport(report);
      if (!await verifySignature(deviceSecret, canonical, signature)) return reject(401, 'bad_signature');
      const clock = validateHostClock(report.host_received_at, time);
      const reason = !clock.ok ? clock.reason : sensorConsistency(report);
      if (reason) return reject(422, reason);
      const response = await upstream('/rest/v1/rpc/firemask_admit_report', {
        method: 'POST', body: JSON.stringify({p_report: report, p_canonical: canonical}),
      });
      if (!response.ok) throw new Error('admission_failed');
      const result = await boundedJson(response);
      if (![202, 409, 422].includes(result?.status) || !result.body || typeof result.body !== 'object') throw new Error('bad_admission_response');
      if (result.status === 422) return reject(422, 'out_of_order_or_stream_conflict');
      const body = result.body;
      if (body.status !== (result.status === 202 ? 'accepted' : 'duplicate') || body.device_id !== report.device_id ||
        body.stream_id !== report.stream_id || body.seq !== report.seq || !iso(body.server_received_at)) throw new Error('bad_ack_identity');
      // Return a small explicit acknowledgement, never arbitrary database data.
      return reply(result.status, {status: body.status, device_id: body.device_id, stream_id: body.stream_id,
        seq: body.seq, server_received_at: body.server_received_at, value_unverified: true});
    } catch {
      // Unknown/uncertain outcomes are retryable and cannot flush the device queue.
      return reply(503, {status: 'error', reason: 'database_error_retryable'});
    }
  };
}
