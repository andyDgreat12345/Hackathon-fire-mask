// Generated from the shared Firemask protocol. Run backends/supabase/build-protocol.mjs to update.

// lib/wire.ts
var NON_ASCII_DIGIT = /[^0-9]/;
function parseWireFrame(rawLine) {
  if (rawLine.length === 0) {
    return { ok: false, raw: rawLine, reason: "empty_frame" };
  }
  if (rawLine.length > 5) {
    return { ok: false, raw: rawLine, reason: "frame_too_long" };
  }
  if (NON_ASCII_DIGIT.test(rawLine)) {
    if (/^[+-]/.test(rawLine)) {
      return { ok: false, raw: rawLine, reason: "signed_value" };
    }
    if (/^\d*\.\d+$/.test(rawLine)) {
      return { ok: false, raw: rawLine, reason: "float_value" };
    }
    return { ok: false, raw: rawLine, reason: "non_numeric_or_non_ascii" };
  }
  const value = Number(rawLine);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    return { ok: false, raw: rawLine, reason: "out_of_range" };
  }
  return { ok: true, raw: rawLine, value };
}
async function signCanonical(secret, canonical) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(canonical)
  );
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function constantTimeEqual(left, right) {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}
async function verifySignature(secret, canonical, presented) {
  if (!presented || presented.length > 128) return false;
  const expected = await signCanonical(secret, canonical);
  return constantTimeEqual(expected, presented);
}
var LIVE_FRESH_MS = 3e4;
var LIVE_OFFLINE_MS = 12e4;
function computeLiveStatus(hostReceivedAt, nowMs, serverReceivedAt = null) {
  if (!hostReceivedAt || !serverReceivedAt) return { status: "no_live_data", ageSeconds: null };
  const host = Date.parse(hostReceivedAt), server = Date.parse(serverReceivedAt);
  if (!Number.isFinite(host) || !Number.isFinite(server) || host > nowMs || server > nowMs)
    return { status: "no_live_data", ageSeconds: null };
  const ageMs = Math.max(nowMs - host, nowMs - server), ageSeconds = Math.floor(ageMs / 1e3);
  return { status: ageMs <= LIVE_FRESH_MS ? "live_recent" : ageMs <= LIVE_OFFLINE_MS ? "stale" : "offline", ageSeconds };
}

// lib/ingest.ts
var PINNED_DEVICE_ID = "DEV-3DP-01";
var HOST_CLOCK_SKEW_MS = 5e3;
function validateHostClock(text, now) {
  const ms = Date.parse(text);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(text) || !Number.isFinite(ms) || new Date(ms).toISOString() !== text)
    return { ok: false, reason: "invalid_host_time" };
  if (ms > now + HOST_CLOCK_SKEW_MS) return { ok: false, reason: "host_clock_in_future" };
  return { ok: true, hostMs: ms };
}

// lib/device-report.ts
var DEVICE_REPORT_MAX_BYTES = 2048;
var DEVICE_FIRMWARE_VERSION = "firemask-wifi-0.1.0";
var SENSOR_STATES = ["normal", "warming_up", "initial_startup", "invalid_output", "read_error", "not_found", "no_new_data"];
var FIELDS = ["device_id", "stream_id", "seq", "source_mode", "raw_sample", "sensor_state", "sensor_status", "sensor_part_id", "firmware_version", "host_received_at", "uptime_ms", "dropped_reports"];
var uint = (value, max) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max;
function validateDeviceReport(candidate) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const e = candidate;
  const keys = Object.keys(e);
  if (keys.length !== FIELDS.length || keys.some((key) => !FIELDS.includes(key))) return null;
  if (e.device_id !== PINNED_DEVICE_ID || e.source_mode !== "live_esp32" || e.firmware_version !== DEVICE_FIRMWARE_VERSION) return null;
  if (typeof e.stream_id !== "string" || e.stream_id.length < 1 || e.stream_id.length > 80 || /[^A-Za-z0-9._:-]/.test(e.stream_id)) return null;
  if (typeof e.seq !== "number" || !Number.isSafeInteger(e.seq) || e.seq < 1) return null;
  if (e.raw_sample !== null && (typeof e.raw_sample !== "string" || !parseWireFrame(e.raw_sample).ok)) return null;
  if (typeof e.sensor_state !== "string" || !SENSOR_STATES.includes(e.sensor_state)) return null;
  if (e.sensor_status !== null && !uint(e.sensor_status, 255)) return null;
  if (e.sensor_part_id !== null && !uint(e.sensor_part_id, 65535)) return null;
  if (typeof e.host_received_at !== "string" || e.host_received_at.length > 64) return null;
  if (!uint(e.uptime_ms, 4294967295) || !uint(e.dropped_reports, 4294967295)) return null;
  return e;
}
function canonicalDeviceReport(e) {
  return [
    "firemask-device-report-v1",
    e.device_id,
    e.stream_id,
    String(e.seq),
    e.source_mode,
    e.raw_sample === null ? "null" : e.raw_sample,
    e.host_received_at,
    e.sensor_state,
    e.sensor_status === null ? "null" : String(e.sensor_status),
    e.sensor_part_id === null ? "null" : String(e.sensor_part_id),
    e.firmware_version,
    String(e.uptime_ms),
    String(e.dropped_reports)
  ].join("\n");
}
function sensorConsistency(e) {
  if (e.sensor_state === "normal") {
    if (e.raw_sample === null || e.sensor_part_id !== 352 || e.sensor_status === null || !(e.sensor_status & 128) || e.sensor_status & 64 || e.sensor_status & 12 || !(e.sensor_status & 2)) return "inconsistent_sensor_report";
  } else {
    if (e.raw_sample !== null) return "sample_without_normal_sensor";
    const expected = { warming_up: 1, initial_startup: 2, invalid_output: 3 }[e.sensor_state];
    if (expected !== void 0 && (e.sensor_status === null || (e.sensor_status >> 2 & 3) !== expected)) return "inconsistent_sensor_report";
    if (e.sensor_state === "no_new_data" && (e.sensor_status === null || e.sensor_status & 2)) return "inconsistent_sensor_report";
  }
  return null;
}
async function readDeviceReportBody(request) {
  try {
    const reader = request.body?.getReader();
    if (!reader) return { ok: false, result: { status: 400, body: { status: "rejected", reason: "invalid_json" } } };
    const chunks = [];
    let size = 0;
    for (; ; ) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.length;
      if (size > DEVICE_REPORT_MAX_BYTES) {
        await reader.cancel();
        return { ok: false, result: { status: 413, body: { status: "rejected", reason: "payload_too_large" } } };
      }
      chunks.push(item.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return { ok: true, body: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  } catch {
    return { ok: false, result: { status: 400, body: { status: "rejected", reason: "invalid_json" } } };
  }
}
var DEVICE_STATUS_CLOCK_SKEW_MS = 6e4;
function canonicalDeviceStatus(timestamp) {
  return `firemask-device-status-v1
${PINNED_DEVICE_ID}
${timestamp}`;
}
export {
  DEVICE_FIRMWARE_VERSION,
  DEVICE_REPORT_MAX_BYTES,
  DEVICE_STATUS_CLOCK_SKEW_MS,
  PINNED_DEVICE_ID,
  canonicalDeviceReport,
  canonicalDeviceStatus,
  computeLiveStatus,
  readDeviceReportBody,
  sensorConsistency,
  validateDeviceReport,
  validateHostClock,
  verifySignature
};
