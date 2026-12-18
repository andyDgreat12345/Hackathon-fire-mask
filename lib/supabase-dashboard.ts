// Server entry points call this module only after the ChatGPT identity gate.
// Runtime credentials are arguments and are never included in returned data.
import { loadDashboardData, type DashboardData, type DashboardDeviceReport, type DashboardEvent } from "./dashboard-data";
import { computeDashboardFreshness, newestEligibleReceipt, type DashboardLiveReceipt } from "./dashboard-freshness";
import { sensorConsistency, validateDeviceReport } from "./device-report";
import { signCanonical } from "./wire";

export const SUPABASE_DASHBOARD_BASE = "https://rwjegnjgjmbrbczzcirj.supabase.co";
export const SUPABASE_SNAPSHOT_ENDPOINT = "https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-device/snapshot";
const MAX_RESPONSE_BYTES = 65_536;
const MAX_HEADER_BYTES = 8_192;
const SNAPSHOT_TIMEOUT_MS = 8_000;

export type DashboardEnvironment = {
  DB?: D1Database;
  FIREMASK_SUPABASE_URL?: string;
  FIREMASK_DEVICE_SECRET?: string;
};
type FetchDeps = {fetcher?: typeof fetch; timeoutMs?: number};
type Snapshot = {reports: DashboardDeviceReport[]; latest: DashboardDeviceReport | null; retained: number; serverNow: string};
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const iso = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

export function supabaseDashboardEnabled(value: unknown): boolean { return value === SUPABASE_DASHBOARD_BASE; }

function reportFromRow(row: unknown): DashboardDeviceReport {
  if (!record(row)) throw new Error("invalid_snapshot_report");
  const packet = Object.fromEntries(["device_id", "stream_id", "seq", "source_mode", "raw_sample", "sensor_state", "sensor_status", "sensor_part_id", "firmware_version", "host_received_at", "uptime_ms", "dropped_reports"].map(key => [key, row[key]]));
  const report = validateDeviceReport(packet);
  if (!report || sensorConsistency(report) || !iso(report.host_received_at) || !iso(row.server_received_at) || row.value_unverified !== true || row.signature_verified !== true || row.wire_value !== (report.raw_sample === null ? null : Number(report.raw_sample))) throw new Error("invalid_snapshot_report");
  return {
    id: `supabase:${report.stream_id}:${report.seq}`, deviceId: report.device_id, streamId: report.stream_id,
    seq: report.seq, sourceMode: "live_esp32", rawSample: report.raw_sample, wireValue: row.wire_value as number | null,
    valueUnverified: true, sensorState: report.sensor_state, sensorStatus: report.sensor_status, sensorPartId: report.sensor_part_id,
    firmwareVersion: report.firmware_version, hostReceivedAt: report.host_received_at, serverReceivedAt: row.server_received_at,
    uptimeMs: report.uptime_ms, droppedReports: report.dropped_reports, signatureVerified: true,
  };
}

export function parseSupabaseSnapshot(candidate: unknown): Snapshot {
  if (!record(candidate) || candidate.status !== "ok" || candidate.device_id !== "DEV-3DP-01" || candidate.value_unverified !== true || candidate.report_interval_ms !== 30000 || !iso(candidate.server_now) || !Array.isArray(candidate.reports) || candidate.reports.length > 40 || typeof candidate.retained_reports !== "number" || !Number.isSafeInteger(candidate.retained_reports) || candidate.retained_reports < candidate.reports.length) throw new Error("invalid_snapshot");
  const reports = candidate.reports.map(reportFromRow);
  if (new Set(reports.map(report => report.id)).size !== reports.length) throw new Error("duplicate_snapshot_report");
  const latest = candidate.latest_report === null ? null : reportFromRow(candidate.latest_report);
  if ((reports.length === 0) !== (latest === null) || (latest && JSON.stringify(latest) !== JSON.stringify(reports[0]))) throw new Error("inconsistent_snapshot_latest");
  if (reports.some((report, index) => index > 0 && report.serverReceivedAt > reports[index - 1].serverReceivedAt)) throw new Error("unordered_snapshot");
  return {reports, latest, retained: candidate.retained_reports, serverNow: candidate.server_now};
}

async function boundedJson(response: Response): Promise<unknown> {
  let headerBytes = 0;
  response.headers.forEach((value, key) => { headerBytes += new TextEncoder().encode(key + value).byteLength; });
  const length = response.headers.get("content-length");
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (headerBytes > MAX_HEADER_BYTES || contentType !== "application/json" || (length !== null && (!/^\d{1,10}$/.test(length) || Number(length) > MAX_RESPONSE_BYTES))) throw new Error("invalid_snapshot_headers");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("missing_snapshot_body");
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) { await reader.cancel(); throw new Error("snapshot_body_limit"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(body));
}

export async function fetchSupabaseSnapshot(environment: DashboardEnvironment, now: number, deps: FetchDeps = {}): Promise<Snapshot> {
  if (typeof window !== "undefined") throw new Error("server_only_snapshot");
  if (!supabaseDashboardEnabled(environment.FIREMASK_SUPABASE_URL) || !/^[0-9a-fA-F]{64}$/.test(environment.FIREMASK_DEVICE_SECRET ?? "")) throw new Error("snapshot_not_configured");
  const timestamp = new Date(now).toISOString();
  const signature = await signCanonical(environment.FIREMASK_DEVICE_SECRET!, `firemask-device-snapshot-v1\nDEV-3DP-01\n${timestamp}`);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error("snapshot_timeout")); }, Math.min(deps.timeoutMs ?? SNAPSHOT_TIMEOUT_MS, SNAPSHOT_TIMEOUT_MS)); });
  try {
    return await Promise.race([(async () => {
      const response = await (deps.fetcher ?? fetch)(SUPABASE_SNAPSHOT_ENDPOINT, {
        method: "GET", redirect: "manual", cache: "no-store", credentials: "omit", signal: controller.signal,
        headers: {accept: "application/json", "x-firemask-time": timestamp, "x-firemask-signature": signature},
      });
      if (!response.ok || response.redirected || (response.url && response.url !== SUPABASE_SNAPSHOT_ENDPOINT)) throw new Error("snapshot_unavailable");
      return parseSupabaseSnapshot(await boundedJson(response));
    })(), deadline]);
  } finally { clearTimeout(timer); controller.abort(); }
}

function emptyDashboard(now: number): DashboardData {
  return {device: null, lastHostReceipt: null, lastLiveReceipt: null, lastLiveServerReceipt: null, latestDeviceReport: null,
    live: {status: "no_live_data", ageSeconds: null}, events: [], totals: {accepted: 0, duplicates: 0, rejected: 0}, perSource: [], generatedAt: new Date(now).toISOString()};
}

export function mergeSupabaseDashboard(legacy: DashboardData | null, snapshot: Snapshot, now: number): DashboardData {
  const base = legacy ?? emptyDashboard(now);
  const events: DashboardEvent[] = snapshot.reports.map(report => ({
    id: report.id, seq: report.seq, eventId: null, sourceMode: report.sourceMode, rawSample: report.rawSample,
    wireValue: report.wireValue, valueUnverified: true, sensorState: report.sensorState,
    hostReceivedAt: report.hostReceivedAt, serverReceivedAt: report.serverReceivedAt,
  }));
  const remoteReceipt = newestEligibleReceipt(snapshot.reports.map(report => ({hostReceivedAt: report.hostReceivedAt, serverReceivedAt: report.serverReceivedAt, backend: "supabase"})), now);
  const candidates: DashboardLiveReceipt[] = remoteReceipt ? [remoteReceipt] : [];
  if (base.lastLiveReceipt && base.lastLiveServerReceipt) candidates.push({hostReceivedAt: base.lastLiveReceipt, serverReceivedAt: base.lastLiveServerReceipt, backend: "d1"});
  const latestReceipt = newestEligibleReceipt(candidates, now);
  const latestReport = !base.latestDeviceReport || (snapshot.latest && snapshot.latest.serverReceivedAt >= base.latestDeviceReport.serverReceivedAt) ? snapshot.latest : base.latestDeviceReport;
  const last = snapshot.latest && (!base.lastHostReceipt || snapshot.latest.serverReceivedAt >= base.lastHostReceipt.serverReceivedAt) ? {hostReceivedAt: snapshot.latest.hostReceivedAt, serverReceivedAt: snapshot.latest.serverReceivedAt, sourceMode: "live_esp32"} : base.lastHostReceipt;
  const perSource = base.perSource.map(row => ({...row}));
  const direct = perSource.find(row => row.source_mode === "live_esp32");
  if (direct) { direct.count = Number(direct.count) + snapshot.retained; direct.unverified = Number(direct.unverified) + snapshot.retained; }
  else perSource.push({source_mode: "live_esp32", count: snapshot.retained, unverified: snapshot.retained});
  const data: DashboardData = {
    ...base,
    events: [...base.events, ...events].sort((a, b) => b.serverReceivedAt.localeCompare(a.serverReceivedAt) || b.seq - a.seq || b.id.localeCompare(a.id)).slice(0, 40),
    lastHostReceipt: last, latestDeviceReport: latestReport,
    lastLiveReceipt: latestReceipt?.hostReceivedAt ?? null, lastLiveServerReceipt: latestReceipt?.serverReceivedAt ?? null,
    liveCandidates: candidates, perSource, generatedAt: new Date(now).toISOString(), totalsScope: "legacy_d1_only",
    storage: {backend: "supabase", remoteRetainedReports: snapshot.retained, retainedReportsTotal: snapshot.retained + (legacy?.totals.accepted ?? 0), legacyAvailable: legacy !== null, legacyCounters: legacy?.totals ?? null, remoteDuplicateCount: null, remoteRejectedCount: null, reportIntervalMs: 30000},
  };
  data.live = computeDashboardFreshness(data, now);
  return data;
}

export async function loadActiveDashboardData(environment: DashboardEnvironment, now: number, deps: FetchDeps = {}): Promise<DashboardData> {
  if (!supabaseDashboardEnabled(environment.FIREMASK_SUPABASE_URL)) {
    if (!environment.DB) throw new Error("database_unavailable");
    return loadDashboardData(environment.DB, now);
  }
  // A remote failure is an error, never a successful legacy-only refresh.
  const [snapshot, legacy] = await Promise.all([
    fetchSupabaseSnapshot(environment, now, deps),
    environment.DB ? loadDashboardData(environment.DB, now).catch(() => null) : Promise.resolve(null),
  ]);
  return mergeSupabaseDashboard(legacy, snapshot, now);
}
