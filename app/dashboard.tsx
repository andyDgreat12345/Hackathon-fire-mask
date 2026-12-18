"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DashboardData, DeviceSensorState } from "../lib/dashboard-data";
import { computeLiveStatus, SOURCE_LABELS, SOURCE_MODES, type SourceMode } from "../lib/wire";
import { computeDashboardFreshness } from "../lib/dashboard-freshness";
import { Refresh } from "./refresh";

const STATUS_COPY = {
  no_live_data: { title: "NO LIVE DATA", tone: "bg-slate-200 text-slate-800" },
  live_recent: { title: "LIVE RECENT (UNVERIFIED)", tone: "bg-amber-200 text-amber-950" },
  stale: { title: "STALE", tone: "bg-orange-200 text-orange-950" },
  offline: { title: "OFFLINE", tone: "bg-rose-200 text-rose-950" },
};

const SENSOR_COPY: Record<DeviceSensorState, { title: string; detail: string }> = {
  normal: { title: "NORMAL · UNVERIFIED", detail: "Device reports normal sensor operation. Accuracy and concentration remain unverified." },
  warming_up: { title: "WARMING UP", detail: "The sensor reports warm-up. Any available raw sample remains unverified." },
  initial_startup: { title: "INITIAL STARTUP", detail: "The sensor reports its initial startup period. Any available raw sample remains unverified." },
  invalid_output: { title: "INVALID OUTPUT", detail: "The sensor reports invalid output. No usable sample is established." },
  read_error: { title: "READ ERROR", detail: "The device could not read the sensor." },
  not_found: { title: "SENSOR NOT FOUND", detail: "The device did not find the sensor." },
  no_new_data: { title: "NO NEW DATA", detail: "The sensor did not provide a new sample for this report." },
};

function sourceLabel(mode: string): string {
  return SOURCE_LABELS[mode as SourceMode] ?? `UNKNOWN SOURCE (${mode})`;
}

function formatAge(ageSeconds: number | null): string {
  if (ageSeconds === null) return "never";
  if (ageSeconds < 60) return `${ageSeconds}s ago`;
  const minutes = Math.floor(ageSeconds / 60);
  if (minutes < 60) return `${minutes}m ${ageSeconds % 60}s ago`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m ago`;
}

export function Dashboard({
  initialData,
  initialError,
}: {
  initialData: DashboardData | null;
  initialError: boolean;
}) {
  const [data, setData] = useState(initialData);
  const [refreshFailed, setRefreshFailed] = useState(initialError);
  const [refreshing, setRefreshing] = useState(false);
  const inFlight = useRef(false);
  const [now, setNow] = useState(() => initialData ? Date.parse(initialData.generatedAt) : 0);

  useEffect(() => {
    // Keep the clock running independently of refresh requests. The monotonic
    // elapsed time also prevents a local clock adjustment from making old
    // data recent again while the last successful response is retained.
    const base = Math.max(Date.now(), data ? Date.parse(data.generatedAt) : 0);
    const started = performance.now();
    const tick = () => setNow(Math.max(Date.now(), base + performance.now() - started));
    tick();
    const timer = setInterval(tick, 1_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [data]);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch("/api/status", {
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("refresh_failed");
      const nextData: DashboardData = await response.json();
      if (!nextData.generatedAt || !Array.isArray(nextData.events)) throw new Error("invalid_response");
      setData(nextData);
      setRefreshFailed(false);
    } catch {
      setRefreshFailed(true);
    } finally {
      clearTimeout(timeout);
      inFlight.current = false;
      setRefreshing(false);
    }
  }, []);

  const live = computeDashboardFreshness(data ?? {lastLiveReceipt: null, lastLiveServerReceipt: null}, now);
  const status = STATUS_COPY[live.status];
  const report = data?.latestDeviceReport;
  const sensor = report ? SENSOR_COPY[report.sensorState] : null;
  const reportAge = report ? computeLiveStatus(report.hostReceivedAt, now, report.serverReceivedAt).ageSeconds : null;

  return (
    <>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Refresh onRefresh={refresh} refreshing={refreshing} />
        <p className="text-xs text-slate-500">Freshness updates every second.</p>
      </div>

      {refreshFailed ? (
        <section role="status" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-semibold">{data ? "Refresh failed · showing the last response" : "Pilot data unavailable"}</p>
          <p className="mt-1">{data ? "Receipt ages continue to increase. Automatic refresh will retry." : "The data store could not be read. Automatic refresh will retry."}</p>
        </section>
      ) : null}

      <section className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Assigned device</p>
          {data?.device ? (
            <>
              <p className="mt-2 text-lg font-semibold text-slate-900">{data.device.label} · {data.device.deviceId}</p>
              <p className="text-sm text-slate-600">{data.device.building} / {data.device.room}</p>
            </>
          ) : data?.latestDeviceReport ? (
            <><p className="mt-2 text-lg font-semibold text-slate-900">{data.latestDeviceReport.deviceId}</p><p className="text-sm text-slate-600">No building or room assignment available.</p></>
          ) : (
            <p className="mt-2 text-sm text-slate-600">Waiting for the first authenticated report from DEV-3DP-01.</p>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Live connection freshness (unverified)</p>
          <p className={`mt-2 inline-block rounded-full px-3 py-1 text-sm font-semibold ${status.tone}`}>{status.title}</p>
          <p className="mt-2 text-sm text-slate-600">Age of original live report and server receipt: {formatAge(live.ageSeconds)}</p>
          <p className="mt-1 text-xs text-slate-500">Live ESP32 and live USB reports count toward connection freshness. Sensor state and sample availability are shown separately. Fixture, replay and old backlog cannot make a connection recent.</p>
          {data?.storage ? <p className="mt-2 text-xs text-slate-500">ESP32 reports every 30s: recent through 75s, offline after 180s. Legacy D1 reports retain 30s / 120s windows.</p> : null}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Last receipt (any source)</p>
          <p className="mt-2 text-sm text-slate-800">{data?.lastHostReceipt ? sourceLabel(data.lastHostReceipt.sourceMode) : "none"}</p>
          <p className="mt-1 break-all text-xs text-slate-600">Host/report: {data?.lastHostReceipt?.hostReceivedAt ?? "none"}</p>
          <p className="mt-1 break-all text-xs text-slate-600">Server: {data?.lastHostReceipt?.serverReceivedAt ?? "none"}</p>
          <p className="mt-2 break-all text-xs text-slate-500">Latest eligible live report: {data?.lastLiveReceipt ?? "none"}<br />Live server receipt: {data?.lastLiveServerReceipt ?? "none"}</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">{data?.storage ? "Retained reports" : "Ingest counters"}</p>
          <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div><dt className="text-xs text-slate-500">{data?.storage ? "Stored rows" : "Accepted"}</dt><dd className="text-xl font-semibold text-slate-900">{data?.storage?.retainedReportsTotal ?? data?.totals.accepted ?? 0}</dd></div>
            <div><dt className="text-xs text-slate-500">Duplicates</dt><dd className="text-xl font-semibold text-slate-900">{data?.storage ? "Unknown" : data?.totals.duplicates ?? 0}</dd></div>
            <div><dt className="text-xs text-slate-500">Rejected</dt><dd className="text-xl font-semibold text-slate-900">{data?.storage ? "Unknown" : data?.totals.rejected ?? 0}</dd></div>
          </dl>
          {data?.storage ? <p className="mt-2 text-xs text-slate-500">Supabase retains {data.storage.remoteRetainedReports} real reports. Remote duplicate/reject counters are unavailable. {data.storage.legacyCounters ? `Legacy D1: ${data.storage.legacyCounters.accepted} stored, ${data.storage.legacyCounters.duplicates} duplicate, ${data.storage.legacyCounters.rejected} rejected.` : "Legacy D1 history is unavailable."}</p> : null}
        </div>
      </section>

      <section className="mt-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
        <h2 className="text-sm font-semibold">Latest direct ESP32 sensor report · UNVERIFIED</h2>
        {report && sensor ? (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="rounded-full bg-amber-200 px-3 py-1 text-sm font-semibold">{sensor.title}</p>
              {report.rawSample === null ? <p className="rounded-full bg-orange-200 px-3 py-1 text-sm font-semibold">NO SAMPLE</p> : null}
            </div>
            <p className="mt-2 text-sm">{sensor.detail}</p>
            <p className="mt-2 text-sm">Raw sample: <span className="font-mono font-semibold">{report.rawSample ?? "No sample"}</span> · report age: {formatAge(reportAge)}</p>
            <p className="mt-1 text-xs">Source: {sourceLabel(report.sourceMode)} · Firmware: {report.firmwareVersion} · Seq: {report.seq}</p>
            <p className="mt-1 text-xs">Sensor status: {report.sensorStatus ?? "unavailable"} · Part ID: {report.sensorPartId ?? "unavailable"} · Uptime: {Math.floor(report.uptimeMs / 1000)}s · Dropped reports: {report.droppedReports}</p>
            <p className="mt-1 text-xs">Delivery signature: {report.signatureVerified ? "verified" : "unverified"}. Sensor reading remains UNVERIFIED.</p>
            <p className="mt-2 break-all text-xs">Host/report: {report.hostReceivedAt}<br />Server: {report.serverReceivedAt}</p>
          </>
        ) : (
          <p className="mt-2 text-sm">No direct ESP32 sensor report received. USB wire samples have no device-reported sensor state.</p>
        )}
      </section>

      <section className="mt-6">
        <h2 className="text-lg font-semibold text-slate-900">TVOC wire and sensor-report history</h2>
        <p className="text-sm text-slate-500">Raw integer tokens are preserved exactly. Missing samples stay missing. All values and device-reported sensor states are UNVERIFIED.</p>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-3 py-2">Seq</th><th className="px-3 py-2">Raw · unverified</th><th className="px-3 py-2">Sensor state</th><th className="px-3 py-2">Source</th><th className="px-3 py-2">Receipts</th></tr>
            </thead>
            <tbody>
              {(data?.events ?? []).length === 0 ? (
                <tr><td className="px-3 py-4 text-slate-500" colSpan={5}>No events or device reports stored yet.</td></tr>
              ) : data?.events.map((event) => (
                <tr key={event.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-mono text-xs text-slate-600">{event.seq}</td>
                  <td className={`px-3 py-2 font-mono ${event.rawSample === null ? "font-semibold text-orange-800" : "text-slate-900"}`}>{event.rawSample ?? "No sample"}</td>
                  <td className="px-3 py-2 text-xs text-slate-600">{event.sensorState ? SENSOR_COPY[event.sensorState].title : "Not reported (wire frame)"}</td>
                  <td className="px-3 py-2 text-xs text-slate-600">{sourceLabel(event.sourceMode)}</td>
                  <td className="px-3 py-2 text-xs text-slate-600">Host/report: {event.hostReceivedAt}<br />Server: {event.serverReceivedAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
          {SOURCE_MODES.map((mode) => (
            <div key={mode} className="rounded-lg border border-slate-200 bg-white p-3">
              <p className="font-semibold text-slate-800">{sourceLabel(mode)}</p>
              <p className="mt-1">stored: {String(data?.perSource.find((row) => row.source_mode === mode)?.count ?? 0)}</p>
            </div>
          ))}
        </div>
      </section>

      <footer className="mt-8 border-t border-slate-200 pt-4 text-xs text-slate-500">
        <p>Data generated {data?.generatedAt ?? "unavailable"}. Source labels are fixed. This pilot stores no real location or occupant data.</p>
      </footer>
    </>
  );
}
