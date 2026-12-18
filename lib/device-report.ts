import { PINNED_DEVICE_ID, validateHostClock, type IngestDeps, type IngestResponse } from './ingest';
import { computeLiveStatus, parseWireFrame, verifySignature } from './wire';

export const DEVICE_REPORT_MAX_BYTES = 2048;
export const DEVICE_FIRMWARE_VERSION = 'firemask-wifi-0.1.0';
export const SENSOR_STATES = ['normal', 'warming_up', 'initial_startup', 'invalid_output', 'read_error', 'not_found', 'no_new_data'] as const;
export type SensorState = (typeof SENSOR_STATES)[number];
export type DeviceReport = {
  device_id: 'DEV-3DP-01';
  stream_id: string;
  seq: number;
  source_mode: 'live_esp32';
  raw_sample: string | null;
  sensor_state: SensorState;
  sensor_status: number | null;
  sensor_part_id: number | null;
  firmware_version: typeof DEVICE_FIRMWARE_VERSION;
  host_received_at: string;
  uptime_ms: number;
  dropped_reports: number;
};
const FIELDS = ['device_id', 'stream_id', 'seq', 'source_mode', 'raw_sample', 'sensor_state', 'sensor_status', 'sensor_part_id', 'firmware_version', 'host_received_at', 'uptime_ms', 'dropped_reports'];
const uint = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;

export function validateDeviceReport(candidate: unknown): DeviceReport | null {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
  const e = candidate as Record<string, unknown>;
  const keys = Object.keys(e);
  if (keys.length !== FIELDS.length || keys.some(key => !FIELDS.includes(key))) return null;
  if (e.device_id !== PINNED_DEVICE_ID || e.source_mode !== 'live_esp32' || e.firmware_version !== DEVICE_FIRMWARE_VERSION) return null;
  if (typeof e.stream_id !== 'string' || e.stream_id.length < 1 || e.stream_id.length > 80 || /[^A-Za-z0-9._:-]/.test(e.stream_id)) return null;
  if (typeof e.seq !== 'number' || !Number.isSafeInteger(e.seq) || e.seq < 1) return null;
  if (e.raw_sample !== null && (typeof e.raw_sample !== 'string' || !parseWireFrame(e.raw_sample).ok)) return null;
  if (typeof e.sensor_state !== 'string' || !(SENSOR_STATES as readonly string[]).includes(e.sensor_state)) return null;
  if (e.sensor_status !== null && !uint(e.sensor_status, 255)) return null;
  if (e.sensor_part_id !== null && !uint(e.sensor_part_id, 65535)) return null;
  if (typeof e.host_received_at !== 'string' || e.host_received_at.length > 64) return null;
  if (!uint(e.uptime_ms, 0xffffffff) || !uint(e.dropped_reports, 0xffffffff)) return null;
  return e as DeviceReport;
}

export function canonicalDeviceReport(e: DeviceReport): string {
  return ['firemask-device-report-v1', e.device_id, e.stream_id, String(e.seq), e.source_mode,
    e.raw_sample === null ? 'null' : e.raw_sample, e.host_received_at, e.sensor_state,
    e.sensor_status === null ? 'null' : String(e.sensor_status),
    e.sensor_part_id === null ? 'null' : String(e.sensor_part_id), e.firmware_version,
    String(e.uptime_ms), String(e.dropped_reports)].join('\n');
}

export function sensorConsistency(e: DeviceReport): string | null {
  if (e.sensor_state === 'normal') {
    if (e.raw_sample === null || e.sensor_part_id !== 0x0160 || e.sensor_status === null ||
      !(e.sensor_status & 0x80) || (e.sensor_status & 0x40) || (e.sensor_status & 0x0c) || !(e.sensor_status & 0x02)) return 'inconsistent_sensor_report';
  } else {
    if (e.raw_sample !== null) return 'sample_without_normal_sensor';
    const expected = { warming_up: 1, initial_startup: 2, invalid_output: 3 }[e.sensor_state as 'warming_up' | 'initial_startup' | 'invalid_output'];
    if (expected !== undefined && (e.sensor_status === null || ((e.sensor_status >> 2) & 3) !== expected)) return 'inconsistent_sensor_report';
    if (e.sensor_state === 'no_new_data' && (e.sensor_status === null || (e.sensor_status & 0x02))) return 'inconsistent_sensor_report';
  }
  return null;
}

async function countReport(db: D1Database, e: DeviceReport, duplicate: boolean, reason: string, receipt: string) {
  const column = duplicate ? 'duplicates' : 'rejected';
  await db.prepare(`INSERT INTO ingest_stats(device_id,stream_id,accepted,duplicates,rejected,last_rejected_reason,updated_at)
    VALUES(?,?,0,?,?,?,?) ON CONFLICT(device_id,stream_id) DO UPDATE SET ${column}=ingest_stats.${column}+1,last_rejected_reason=excluded.last_rejected_reason,updated_at=excluded.updated_at`)
    .bind(e.device_id, e.stream_id, duplicate ? 1 : 0, duplicate ? 0 : 1, reason, receipt).run();
}

export async function handleDeviceReport(db: D1Database, signature: string, candidate: unknown, now = Date.now(), deps: IngestDeps = {deviceSecret: ''}): Promise<IngestResponse> {
  const reject = (status: number, reason: string): IngestResponse => ({status, body: {status: 'rejected', reason}});
  if (JSON.stringify(candidate ?? null).length > DEVICE_REPORT_MAX_BYTES) return reject(413, 'payload_too_large');
  const e = validateDeviceReport(candidate);
  if (!e) return reject(400, 'invalid_device_report');
  if (!deps.deviceSecret) return reject(503, 'device_credential_not_configured');
  const canonical = canonicalDeviceReport(e);
  if (!await verifySignature(deps.deviceSecret, canonical, signature)) return reject(401, 'bad_signature');
  const clock = validateHostClock(e.host_received_at, now);
  const reason = !clock.ok ? clock.reason : sensorConsistency(e);
  const receipt = new Date(now).toISOString();
  if (reason) {
    try { await countReport(db, e, false, reason, receipt); } catch { /* Rejection is independent of counters. */ }
    return reject(422, reason);
  }
  const parsed = e.raw_sample === null ? null : parseWireFrame(e.raw_sample);
  const value = parsed?.ok ? parsed.value : null;
  try {
    // The MAX predicate is part of the INSERT in an atomic D1 batch. A
    // concurrent POST cannot pass an earlier read and roll sequence backward.
    const inserted = await db.batch([
      db.prepare(`INSERT INTO devices(device_id,label,building,room) VALUES(?,?,?,?) ON CONFLICT(device_id) DO NOTHING`)
        .bind(e.device_id, 'Firemask 3D-printed prototype', 'Demo Building', 'Demo Room'),
      db.prepare(`INSERT OR IGNORE INTO device_reports(device_id,stream_id,seq,source_mode,raw_sample,wire_value,value_unverified,sensor_state,sensor_status,sensor_part_id,firmware_version,host_received_at,server_received_at,uptime_ms,dropped_reports,signed_payload,signature_verified)
        SELECT ?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,1
        WHERE ? > COALESCE((SELECT MAX(seq) FROM device_reports WHERE device_id=? AND stream_id=?),0)`)
        .bind(e.device_id, e.stream_id, e.seq, e.source_mode, e.raw_sample, value, e.sensor_state, e.sensor_status, e.sensor_part_id,
          e.firmware_version, e.host_received_at, receipt, e.uptime_ms, e.dropped_reports, canonical, e.seq, e.device_id, e.stream_id),
    ]);
    if (inserted[1]?.meta?.changes === 1) return {status: 202, body: {status: 'accepted', device_id: e.device_id, stream_id: e.stream_id, seq: e.seq, source_mode: e.source_mode, raw_sample: e.raw_sample, wire_value: value, value_unverified: true, server_received_at: receipt}};
    const existing = await db.prepare('SELECT signed_payload,server_received_at FROM device_reports WHERE device_id=? AND stream_id=? AND seq=?')
      .bind(e.device_id, e.stream_id, e.seq).first<{signed_payload: string; server_received_at: string}>();
    const duplicate = existing?.signed_payload === canonical;
    const conflict = duplicate ? 'already_accepted' : 'out_of_order_or_stream_conflict';
    // Counter outages cannot turn a committed report into a failed ack.
    try { await countReport(db, e, duplicate, conflict, receipt); } catch { /* Best effort metadata. */ }
    return duplicate ? {status: 409, body: {status: 'duplicate', reason: conflict, device_id: e.device_id, stream_id: e.stream_id, seq: e.seq, server_received_at: existing!.server_received_at}} : reject(422, conflict);
  } catch {
    return {status: 503, body: {status: 'error', reason: 'database_error_retryable'}};
  }
}

export async function readDeviceReportBody(request: Request): Promise<{ok: true; body: unknown} | {ok: false; result: IngestResponse}> {
  try {
    const reader = request.body?.getReader();
    if (!reader) return {ok: false, result: {status: 400, body: {status: 'rejected', reason: 'invalid_json'}}};
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.length;
      if (size > DEVICE_REPORT_MAX_BYTES) {
        await reader.cancel();
        return {ok: false, result: {status: 413, body: {status: 'rejected', reason: 'payload_too_large'}}};
      }
      chunks.push(item.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return {ok: true, body: JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes))};
  } catch {
    return {ok: false, result: {status: 400, body: {status: 'rejected', reason: 'invalid_json'}}};
  }
}

export const DEVICE_STATUS_CLOCK_SKEW_MS = 60_000;
export function canonicalDeviceStatus(timestamp: string): string {
  return `firemask-device-status-v1\n${PINNED_DEVICE_ID}\n${timestamp}`;
}

export async function handleDeviceStatus(db: D1Database, signature: string, timestamp: string, now = Date.now(), deps: IngestDeps = {deviceSecret: ''}): Promise<IngestResponse> {
  if (!deps.deviceSecret) return {status: 503, body: {status: 'error', reason: 'device_credential_not_configured'}};
  const time = Date.parse(timestamp);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(timestamp) || !Number.isFinite(time) || new Date(time).toISOString() !== timestamp || Math.abs(time - now) > DEVICE_STATUS_CLOCK_SKEW_MS)
    return {status: 401, body: {status: 'rejected', reason: 'invalid_status_time'}};
  if (!await verifySignature(deps.deviceSecret, canonicalDeviceStatus(timestamp), signature)) return {status: 401, body: {status: 'rejected', reason: 'bad_signature'}};
  try {
    const latest = await db.prepare(`SELECT device_id,stream_id,seq,source_mode,raw_sample,wire_value,sensor_state,sensor_status,sensor_part_id,firmware_version,host_received_at,server_received_at,uptime_ms,dropped_reports FROM device_reports WHERE device_id=? ORDER BY server_received_at DESC,id DESC LIMIT 1`)
      .bind(PINNED_DEVICE_ID).first<DeviceReport & {wire_value: number | null; server_received_at: string}>();
    return {status: 200, body: {status: 'ok', device_id: PINNED_DEVICE_ID, latest_report: latest ?? null,
      freshness: computeLiveStatus(latest?.host_received_at ?? null, now, latest?.server_received_at ?? null), value_unverified: true, server_now: new Date(now).toISOString()}};
  } catch {
    return {status: 503, body: {status: 'error', reason: 'database_error_retryable'}};
  }
}
