import { computeLiveStatus, type LiveStatus } from "./wire";
import { readStats } from "./ingest";
import type { DashboardLiveReceipt } from "./dashboard-freshness";

export type DeviceSensorState =
  | "normal"
  | "warming_up"
  | "initial_startup"
  | "invalid_output"
  | "read_error"
  | "not_found"
  | "no_new_data";

export type DashboardEvent = {
  id: string;
  seq: number;
  eventId: string | null;
  sourceMode: string;
  rawSample: string | null;
  wireValue: number | null;
  valueUnverified: true;
  sensorState: DeviceSensorState | null;
  hostReceivedAt: string;
  serverReceivedAt: string;
};

export type DashboardDeviceReport = {
  id: string;
  deviceId: string;
  streamId: string;
  seq: number;
  sourceMode: "live_esp32";
  rawSample: string | null;
  wireValue: number | null;
  valueUnverified: true;
  sensorState: DeviceSensorState;
  sensorStatus: number | null;
  sensorPartId: number | null;
  firmwareVersion: string;
  hostReceivedAt: string;
  serverReceivedAt: string;
  uptimeMs: number;
  droppedReports: number;
  signatureVerified: boolean;
};

export type DashboardData = {
  device: { deviceId: string; label: string; building: string; room: string } | null;
  lastHostReceipt: {
    hostReceivedAt: string;
    serverReceivedAt: string;
    sourceMode: string;
  } | null;
  lastLiveReceipt: string | null;
  lastLiveServerReceipt: string | null;
  latestDeviceReport: DashboardDeviceReport | null;
  live: { status: LiveStatus; ageSeconds: number | null };
  events: DashboardEvent[];
  totals: { accepted: number; duplicates: number; rejected: number };
  perSource: Array<Record<string, unknown>>;
  generatedAt: string;
  totalsScope?: "legacy_d1_only";
  liveCandidates?: DashboardLiveReceipt[];
  storage?: {
    backend: "supabase";
    remoteRetainedReports: number;
    retainedReportsTotal: number;
    legacyAvailable: boolean;
    legacyCounters: { accepted: number; duplicates: number; rejected: number } | null;
    remoteDuplicateCount: null;
    remoteRejectedCount: null;
    reportIntervalMs: 30000;
  };
};

type HistoryRow = {
  id: string;
  seq: number;
  event_id: string | null;
  source_mode: string;
  raw_sample: string | null;
  wire_value: number | null;
  sensor_state: DeviceSensorState | null;
  host_received_at: string;
  server_received_at: string;
};

type DeviceReportRow = {
  id: number;
  device_id: string;
  stream_id: string;
  seq: number;
  raw_sample: string | null;
  wire_value: number | null;
  sensor_state: DeviceSensorState;
  sensor_status: number | null;
  sensor_part_id: number | null;
  firmware_version: string;
  host_received_at: string;
  server_received_at: string;
  uptime_ms: number;
  dropped_reports: number;
  signature_verified: number;
};

const RECEIPTS = `
  SELECT 'event:' || id AS id, id AS row_id, host_received_at, server_received_at, source_mode FROM events
  UNION ALL
  SELECT 'device:' || id AS id, id AS row_id, host_received_at, server_received_at, source_mode FROM device_reports
`;

export async function loadDashboardData(db: D1Database, now: number): Promise<DashboardData> {
  const timestamp = new Date(now).toISOString();
  const [device, last, live, rows, report, stats] = await Promise.all([
    db.prepare("SELECT device_id,label,building,room FROM devices WHERE device_id=?")
      .bind("DEV-3DP-01")
      .first<{ device_id: string; label: string; building: string; room: string }>(),
    db.prepare(`SELECT host_received_at,server_received_at,source_mode FROM (${RECEIPTS})
      ORDER BY server_received_at DESC,row_id DESC,id DESC LIMIT 1`)
      .first<{ host_received_at: string; server_received_at: string; source_mode: string }>(),
    // Both clocks must be recent. A newly received backlog keeps the age of
    // its original report; future clocks cannot hide an earlier valid report.
    db.prepare(`SELECT host_received_at,server_received_at FROM (${RECEIPTS})
      WHERE source_mode IN ('live_usb','live_esp32')
        AND host_received_at<=? AND server_received_at<=?
      ORDER BY MIN(host_received_at,server_received_at) DESC,server_received_at DESC,row_id DESC,id DESC LIMIT 1`)
      .bind(timestamp, timestamp)
      .first<{ host_received_at: string; server_received_at: string }>(),
    db.prepare(`SELECT * FROM (
      SELECT 'event:' || id AS id,id AS row_id,seq,event_id,source_mode,raw_sample,wire_value,
        NULL AS sensor_state,host_received_at,server_received_at FROM events
      UNION ALL
      SELECT 'device:' || id AS id,id AS row_id,seq,NULL AS event_id,source_mode,raw_sample,wire_value,
        sensor_state,host_received_at,server_received_at FROM device_reports
      ) ORDER BY server_received_at DESC,row_id DESC,id DESC LIMIT 40`).all<HistoryRow>(),
    db.prepare(`SELECT id,device_id,stream_id,seq,raw_sample,wire_value,sensor_state,sensor_status,
      sensor_part_id,firmware_version,host_received_at,server_received_at,uptime_ms,
      dropped_reports,signature_verified FROM device_reports
      ORDER BY server_received_at DESC,id DESC LIMIT 1`).first<DeviceReportRow>(),
    readStats(db),
  ]);

  return {
    device: device ? { deviceId: device.device_id, label: device.label, building: device.building, room: device.room } : null,
    lastHostReceipt: last ? {
      hostReceivedAt: last.host_received_at,
      serverReceivedAt: last.server_received_at,
      sourceMode: last.source_mode,
    } : null,
    lastLiveReceipt: live?.host_received_at ?? null,
    lastLiveServerReceipt: live?.server_received_at ?? null,
    latestDeviceReport: report ? {
      id: `device:${report.id}`,
      deviceId: report.device_id,
      streamId: report.stream_id,
      seq: report.seq,
      sourceMode: "live_esp32",
      rawSample: report.raw_sample,
      wireValue: report.wire_value,
      valueUnverified: true,
      sensorState: report.sensor_state,
      sensorStatus: report.sensor_status,
      sensorPartId: report.sensor_part_id,
      firmwareVersion: report.firmware_version,
      hostReceivedAt: report.host_received_at,
      serverReceivedAt: report.server_received_at,
      uptimeMs: report.uptime_ms,
      droppedReports: report.dropped_reports,
      signatureVerified: report.signature_verified === 1,
    } : null,
    live: computeLiveStatus(live?.host_received_at ?? null, now, live?.server_received_at ?? null),
    events: (rows.results ?? []).map((row) => ({
      id: row.id,
      seq: row.seq,
      eventId: row.event_id,
      sourceMode: row.source_mode,
      rawSample: row.raw_sample,
      wireValue: row.wire_value,
      valueUnverified: true,
      sensorState: row.sensor_state,
      hostReceivedAt: row.host_received_at,
      serverReceivedAt: row.server_received_at,
    })),
    ...stats,
    generatedAt: timestamp,
  };
}
