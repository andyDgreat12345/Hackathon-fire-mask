"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Activity, ArrowDownToLine, ArrowUpRight, Bell, Check, ChevronDown, ChevronRight, Circle, Clock3, Cpu, FileClock, Flame, FlaskConical, Gauge, LayoutDashboard, ListChecks, LockKeyhole, MapPin, PackageCheck, Radio, RefreshCw, ShieldCheck, SlidersHorizontal, Thermometer, Wrench, Wind, WifiOff } from "lucide-react";
import "./factory-dashboard.css";

type Channel = { channel: string; label: string; value: number | string | boolean | null; unit: string; state: string; sample_time: string | null; age_seconds: number | null; sensor?: string | null };
type Capability = { id: string; label: string; state: string };
type Fault = { id: string; kind: string; title: string; state: string; opened_at: string; acknowledged_at: string | null };
type DeviceEvent = { id: string; kind: string; state: string; occurred_at: string };
type Maintenance = { id: string; kind: string; installed_at: string | null; expires_at: string | null; expiry_basis: string | null };
export type FactoryDevice = {
  device_id: string; label: string; profile_id: string; source_mode: string; ingest_enabled: boolean;
  capability_state: string; hardware_revision: string | null; firmware_version: string | null;
  last_received_at?: string | null;
  connection: { state: string; age_seconds: number | null };
  channels: Channel[]; capabilities: Capability[]; faults: Fault[]; events: DeviceEvent[]; maintenance: Maintenance[];
};
export type FactorySnapshot = { schema_version: string; server_time: string; devices: FactoryDevice[] };
type Tab = "overview" | "devices" | "history" | "maintenance";
type HistoryRow = { id?: string; device_id?: string; channel?: string; value?: unknown; unit?: string; state?: string; source_mode?: string; sample_time?: string; received_at?: string; seq?: number; [key: string]: unknown };

const NAV: { id: Tab; label: string; icon: typeof Activity }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "devices", label: "Devices", icon: Cpu },
  { id: "history", label: "History", icon: FileClock },
  { id: "maintenance", label: "Maintenance", icon: Wrench },
];
const CONNECTION: Record<string, string> = { planned: "Awaiting device", no_data: "No device reports", recent: "Recent report", stale: "Report overdue", offline: "Offline", simulated: "Simulated data", recorded: "Recorded data" };
const STATES: Record<string, string> = { intended: "Planned", documented: "Documented", connected: "Connected", validated: "Validated", valid: "Reported", ok: "Reported", normal: "Reported", unavailable: "Unavailable", unsupported: "Not supported", not_reported: "Not reported", no_data: "No sample", no_sample: "No sample", warming_up: "Warming up", initial_startup: "Starting up", invalid_output: "Invalid output", read_error: "Read error", planned: "Awaiting device", simulated: "Simulated", stale: "Stale sample", missing: "Not reported", acknowledged: "Acknowledged", open: "Open", resolved: "Resolved" };

function words(value: string | null | undefined): string { return value ? value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()) : "Not reported"; }
function stateLabel(value: string | null | undefined) { return value ? STATES[value] ?? words(value) : "Not reported"; }
function isDemo(device: FactoryDevice) { return device.source_mode === "synthetic_fixture"; }
function isPlanned(device: FactoryDevice) { return device.connection.state === "planned" || device.capability_state === "intended" && !device.ingest_enabled && !isDemo(device); }
function sourceName(device: FactoryDevice) { return isDemo(device) ? "SIMULATED" : device.source_mode === "recorded_capture" ? "RECORDED" : isPlanned(device) ? "FACTORY DEVICE" : "DEVICE REPORTED"; }
function dateTime(value: string | null | undefined, short = false) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Not recorded";
  const utc = new Date(value).toISOString();
  return `${short ? utc.slice(5, 10) : utc.slice(0, 10)} ${utc.slice(11, 16)} UTC`;
}
function dateOnly(value: string | null | undefined) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "Not recorded";
}
function ageText(seconds: number | null | undefined) { if (seconds == null || !Number.isFinite(seconds)) return "No report yet"; if (seconds < 60) return `${Math.floor(Math.max(0, seconds))}s ago`; if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`; if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`; return `${Math.floor(seconds / 86400)}d ago`; }
function valueText(value: unknown): string { if (value === null || value === undefined) return "—"; if (typeof value === "number") return Number.isFinite(value) ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(value) : "—"; if (typeof value === "boolean") return value ? "On" : "Off"; return typeof value === "string" ? value : "Recorded"; }
function getChannel(device: FactoryDevice, ...keys: string[]) { return device.channels.find((item) => keys.some((key) => item.channel.toLowerCase() === key || item.channel.toLowerCase().endsWith(`.${key}`))); }
function usableValue(channel: Channel | undefined) { return channel && channel.value !== null && channel.state === "valid"; }

function Tag({ children, demo = false, connected = false }: { children: ReactNode; demo?: boolean; connected?: boolean }) { return <span className={`fm-tag${demo ? " fm-tag-demo" : ""}${connected ? " fm-tag-connected" : ""}`}>{children}</span>; }
function Empty({ title, children, icon: Icon = Radio }: { title: string; children?: ReactNode; icon?: typeof Radio }) { return <div className="fm-empty"><Icon aria-hidden="true" /><strong>{title}</strong>{children && <p>{children}</p>}</div>; }

function SensorCard({ label, channel, device, note, icon: Icon = Wind }: { label: string; channel?: Channel; device: FactoryDevice; note: string; icon?: typeof Wind }) {
  const available = usableValue(channel);
  return <article className="fm-sensor-card"><div className="fm-sensor-label"><span>{label}</span><Icon aria-hidden="true" /></div><div className={`fm-sensor-value${!available ? " fm-no-value" : ""}`}>{available ? valueText(channel?.value) : "—"}{available && channel?.unit ? <span>{channel.unit}</span> : null}</div><p className="fm-sensor-note">{note}</p><div className="fm-sensor-foot"><strong>{isDemo(device) ? "SIMULATED" : channel?.sensor || "Sensor not confirmed"}</strong><span>{channel ? stateLabel(channel.state) : "Not reported"}</span></div></article>;
}

export function FactoryDashboard({ initialData = null, initialError = false, canWrite = false, displayName, signOutPath }: { initialData?: FactorySnapshot | null; initialError?: boolean; canWrite?: boolean; displayName?: string; signOutPath?: string }) {
  const [data, setData] = useState<FactorySnapshot | null>(initialData);
  const [error, setError] = useState(initialError);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [tab, setTab] = useState<Tab>("overview");
  const [notice, setNotice] = useState("");
  const [mutationError, setMutationError] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const refreshLock = useRef(false);
  const requestIds = useRef(new Map<string, string>());
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const device = data?.devices.find((row) => row.device_id === selectedId) ?? data?.devices.find((row) => row.connection.state === "planned") ?? data?.devices[0];

  const refresh = useCallback(async () => {
    if (refreshLock.current) return;
    refreshLock.current = true;
    setRefreshing(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch("/api/factory/snapshot", { cache: "no-store", credentials: "same-origin", signal: controller.signal });
      if (!response.ok) throw new Error("Snapshot unavailable");
      const next = await response.json() as FactorySnapshot;
      if (!Array.isArray(next.devices) || !next.server_time || !next.devices.every((item) => typeof item.device_id === "string" && item.connection && Array.isArray(item.channels) && Array.isArray(item.capabilities) && Array.isArray(item.faults) && Array.isArray(item.events) && Array.isArray(item.maintenance))) throw new Error("Invalid snapshot");
      setData(next); setError(false); setElapsed(0);
    } catch { setError(true); }
    finally { clearTimeout(timeout); refreshLock.current = false; setRefreshing(false); }
  }, []);

  useEffect(() => { void refresh(); const timer = setInterval(() => void refresh(), 30000); return () => clearInterval(timer); }, [refresh]);
  useEffect(() => { const start = performance.now(); const timer = setInterval(() => setElapsed(Math.floor((performance.now() - start) / 1000)), 1000); return () => clearInterval(timer); }, [data]);
  useEffect(() => { setNotice(""); setMutationError(""); setHistory(null); setHistoryError(false); setHistorySearch(""); }, [device?.device_id]);

  const loadHistory = useCallback(async (deviceId: string, signal?: AbortSignal) => {
    setHistoryLoading(true); setHistoryError(false);
    try {
      const response = await fetch(`/api/factory/history?device_id=${encodeURIComponent(deviceId)}&limit=50`, { credentials: "same-origin", cache: "no-store", signal });
      if (!response.ok) throw new Error("History unavailable");
      const payload = await response.json() as { observations?: HistoryRow[] };
      const rows = payload.observations;
      if (!Array.isArray(rows)) throw new Error("Invalid history");
      if (!signal?.aborted) setHistory(rows);
    } catch { if (!signal?.aborted) setHistoryError(true); }
    finally { if (!signal?.aborted) setHistoryLoading(false); }
  }, []);
  useEffect(() => { if (tab !== "history" || !device) return; const controller = new AbortController(); void loadHistory(device.device_id, controller.signal); return () => controller.abort(); }, [tab, device?.device_id, loadHistory]);

  async function mutate(path: string, body: Record<string, unknown>, label: string): Promise<boolean> {
    if (!canWrite || busyAction) return false;
    const requestKey = JSON.stringify([path, body]);
    let operationId = requestIds.current.get(requestKey);
    if (!operationId) { operationId = crypto.randomUUID(); requestIds.current.set(requestKey, operationId); }
    setBusyAction(label); setMutationError(""); setNotice("");
    const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, operation_id: operationId }), signal: controller.signal });
      if (!response.ok) throw new Error("Save failed");
      requestIds.current.delete(requestKey); setNotice(label === "maintenance" ? "Maintenance record saved." : "Fault acknowledged. Its device condition has not been changed.");
      await refresh(); return true;
    } catch { setMutationError("The change could not be confirmed. Retry the same action to check or complete it without creating a second record."); return false; }
    finally { clearTimeout(timeout); setBusyAction(null); }
  }

  function chooseDevice(id: string) { setSelectedId(id); setNotice(""); setMutationError(""); }
  async function submitMaintenance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!device) return;
    const form = event.currentTarget; const fields = new FormData(form);
    const installedAt = String(fields.get("installed_at") || ""); const expiresAt = String(fields.get("expires_at") || "");
    if (expiresAt && installedAt && expiresAt < installedAt) { setMutationError("The expiry date must be on or after the recorded date."); return; }
    const saved = await mutate("/api/factory/maintenance", { device_id: device.device_id, kind: String(fields.get("kind")), installed_at: installedAt ? `${installedAt}T00:00:00.000Z` : null, expires_at: expiresAt ? `${expiresAt}T00:00:00.000Z` : null, expiry_basis: String(fields.get("expiry_basis") || "unknown") }, "maintenance");
    if (saved) form.reset();
  }

  function exportHistory() {
    if (!history || !device) return;
    const blob = new Blob([JSON.stringify({ device_id: device.device_id, source_mode: device.source_mode, exported_at: new Date().toISOString(), records: history }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = `firemask-${device.device_id}-history.json`; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const navLabel = NAV.find((item) => item.id === tab)?.label ?? "Overview";
  const demo = device ? isDemo(device) : false;
  const planned = device ? isPlanned(device) : true;
  const openFaults = device?.faults.filter((fault) => fault.state === "open") ?? [];
  const received = Boolean(device?.last_received_at);
  const readiness = device ? [
    { label: "Device record prepared", detail: "The factory unit has its own workspace.", done: true },
    { label: "Hardware details confirmed", detail: device.hardware_revision ? `Revision ${device.hardware_revision}` : "Confirm the delivered build and its components.", done: Boolean(device.hardware_revision) },
    { label: "First device report received", detail: received && !demo ? "A device report is stored for review." : "Connect the unit and compare its first reading.", done: received && !demo },
    { label: "Integration checks completed", detail: "Verify readings, reconnect behavior and missing data.", done: device.capability_state === "validated" },
  ] : [];
  const confirmed = readiness.filter((item) => item.done).length;
  const tvoc = device ? getChannel(device, "tvoc_ppb", "tvoc") : undefined;
  const eco2 = device ? getChannel(device, "eco2_ppm", "eco2") : undefined;
  const aqi = device ? getChannel(device, "aqi_uba", "aqi") : undefined;
  const optical = device ? getChannel(device, "optical_ir_counts") : undefined;
  const battery = device ? getChannel(device, "battery_percent", "battery_pct", "battery_voltage_v") : undefined;
  const extraChannels = device?.channels.filter((channel) => ![tvoc, eco2, aqi, optical, battery].includes(channel)) ?? [];

  return <div className="fm-app">
    <aside className="fm-sidebar" aria-label="Workspace navigation"><div className="fm-brand"><span className="fm-brand-mark"><Flame aria-hidden="true" size={23} /></span><span>firemask<small>DEVICE WORKSPACE</small></span></div><div><p className="fm-workspace-label">Operations</p><nav className="fm-nav">{NAV.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => setTab(id)} aria-current={tab === id ? "page" : undefined} title={label}><Icon aria-hidden="true" /><span>{label}</span></button>)}<a className="fm-demo-link" href="/shenzhen"><MapPin aria-hidden="true" /><span>Shenzhen demo</span></a></nav></div><div className="fm-sidebar-bottom"><div className="fm-team-mark"><span>FG</span><span>Fire Guardians</span></div>{displayName && <p className="fm-identity">{displayName}</p>}<p>Product development<br />Private workspace</p></div></aside>
    <div className="fm-main"><header className="fm-topbar"><div className="fm-breadcrumb"><span>Firemask Cloud</span><ChevronRight size={12} aria-hidden="true" /><strong>{navLabel}</strong></div><div className="fm-top-actions"><span className="fm-private"><LockKeyhole aria-hidden="true" />Private workspace</span>{signOutPath && <a className="fm-signout" href={signOutPath} target="_top">Sign out</a>}</div></header>
    <main className="fm-content">
      {!data && !error ? <div className="fm-loading" role="status"><RefreshCw className="fm-spin" aria-hidden="true" />Loading your workspace…</div> : !data || !device ? <div className="fm-error-page"><WifiOff aria-hidden="true" /><h1>Workspace unavailable</h1><p>{error ? "Could not load the device records." : "No devices have been registered in this workspace yet."}</p><button className="fm-button" onClick={() => void refresh()} disabled={refreshing}><RefreshCw size={14} aria-hidden="true" />Try again</button></div> : <>
      <div className="fm-heading"><div><p className="fm-eyebrow">FIRE GUARDIANS / CLOUD WORKSPACE</p><h1>{tab === "overview" ? "Device overview" : tab === "devices" ? "Devices & capabilities" : tab === "history" ? "Observation history" : "Care & maintenance"}</h1><p>{tab === "overview" ? "Follow the device, its readings, and what needs attention." : tab === "devices" ? "Keep the intended build and the connected hardware clearly identified." : tab === "history" ? "Review stored readings with their source and collection time." : "Keep a record of filter changes, inspections, and service dates."}</p></div><div className="fm-heading-controls"><label className="fm-select-wrap"><span className="fm-hidden">Select device</span><select value={device.device_id} onChange={(event) => chooseDevice(event.target.value)}>{data.devices.map((item) => <option key={item.device_id} value={item.device_id}>{item.label}{isDemo(item) ? " · SIMULATED" : ""}</option>)}</select><ChevronDown aria-hidden="true" /></label><button className="fm-button" onClick={() => { void refresh(); if (tab === "history") void loadHistory(device.device_id); }} disabled={refreshing || historyLoading}><RefreshCw className={refreshing ? "fm-spin" : ""} aria-hidden="true" /><span>Refresh</span></button></div></div>
      {error && <div className="fm-banner fm-banner-error" role="alert"><WifiOff aria-hidden="true" /><p><strong>Refresh unavailable.</strong> Showing the last stored response; its age continues to increase.</p></div>}
      {demo ? <div className="fm-banner fm-banner-demo"><FlaskConical aria-hidden="true" /><p><strong>SIMULATED DEMONSTRATION</strong> · Sample readings and events for exploring the dashboard.</p></div> : device.source_mode === "recorded_capture" ? <div className="fm-banner"><Clock3 aria-hidden="true" /><p><strong>Recorded data.</strong> This device view contains historical captures, not current readings.</p></div> : planned ? <div className="fm-banner"><PackageCheck aria-hidden="true" /><p><strong>Awaiting the factory mask.</strong> Measurements will appear after the first device report.</p></div> : <div className="fm-banner"><Activity aria-hidden="true" /><p><strong>Device-reported readings.</strong> Sensor quality and connection status are shown separately. Readings do not establish protective performance.</p></div>}
      <div aria-live="polite">{notice && <div className="fm-banner fm-banner-notice"><Check aria-hidden="true" /><p>{notice}</p></div>}</div>{mutationError && <div className="fm-banner fm-banner-error" role="alert"><Bell aria-hidden="true" /><p>{mutationError}</p></div>}

      {tab === "overview" && <>
        <section className="fm-hero"><div className="fm-hero-copy"><div className="fm-hero-labels"><Tag demo={demo}>{sourceName(device)}</Tag><Tag><span className="fm-status-dot" />{CONNECTION[device.connection.state] ?? stateLabel(device.connection.state)}</Tag></div><h2>{device.label}</h2><p>{planned ? "The next Firemask prototype brings environmental sensing, local alerts and connected monitoring into one device." : demo ? "Explore the monitoring workflow with a separate set of labelled sample readings." : "A single view of the device’s reported condition, measurements and maintenance history."}</p><dl className="fm-hero-metadata"><div><dt>Device</dt><dd className="fm-mono">{device.device_id}</dd></div><div><dt>Hardware</dt><dd>{device.hardware_revision || "Awaiting confirmation"}</dd></div><div><dt>Firmware</dt><dd>{device.firmware_version || "Not reported"}</dd></div></dl></div><div className="fm-hero-image"><img src="/factory-mask.png" alt="Firemask design render showing the red mask housing and face support" /><span className="fm-render-caption">Design render · reference</span></div></section>
        <dl className="fm-summary-row"><div className="fm-summary-item"><dt><Radio aria-hidden="true" />Connection</dt><dd>{error ? "Update unavailable" : CONNECTION[device.connection.state] ?? stateLabel(device.connection.state)}</dd><small>{demo ? "Demonstration device only" : "Device reporting status"}</small></div><div className="fm-summary-item"><dt><Clock3 aria-hidden="true" />Latest report</dt><dd>{device.connection.age_seconds == null ? "Not received" : ageText(device.connection.age_seconds + elapsed)}</dd><small>{demo ? "Simulated source" : "Original report age"}</small></div><div className="fm-summary-item"><dt><Bell aria-hidden="true" />Open faults</dt><dd>{openFaults.length}</dd><small>{planned ? "No device condition evaluated" : "Reported faults requiring review"}</small></div><div className="fm-summary-item"><dt><Gauge aria-hidden="true" />Battery</dt><dd>{usableValue(battery) ? `${valueText(battery?.value)} ${battery?.unit || ""}` : "Not reported"}</dd><small>{usableValue(battery) ? demo ? "Simulated reading" : "As reported by the device" : "No battery reading available"}</small></div></dl>
        <div className="fm-section-header"><div><h2>Environmental readings</h2><p>Missing and invalid samples remain visibly unavailable.</p></div><span>{demo ? "SIMULATED" : "DEVICE MEASUREMENTS"}</span></div><section className="fm-sensors" aria-label="Environmental readings"><SensorCard label="Volatile compounds" channel={tvoc} device={device} note="TVOC · air-quality indicator" /><SensorCard label="Equivalent CO₂" channel={eco2} device={device} note="eCO₂ · estimated from gas response" icon={Wind} /><SensorCard label="Air-quality index" channel={aqi} device={device} note="AQI · UBA scale, 1–5" icon={Gauge} /><SensorCard label="Optical signal" channel={optical} device={device} note="Infrared raw counts · not concentration" icon={Activity} /></section>
        <div className="fm-two-col"><section className="fm-panel"><div className="fm-section-header"><div><h2>Faults & local events</h2><p>Review reported changes without changing the device.</p></div><Bell size={16} color="#859178" aria-hidden="true" /></div>{device.faults.length === 0 && device.events.length === 0 ? <Empty title="No events reported" icon={Bell}>Device events and faults will appear here when received.</Empty> : <div className="fm-event-list">{device.faults.slice(0, 4).map((fault) => <div className="fm-event" key={fault.id}><span className={`fm-event-icon${fault.state === "open" ? " fm-event-icon-warning" : ""}`}><Bell aria-hidden="true" /></span><div><h3>{fault.title || words(fault.kind)}</h3><p>{stateLabel(fault.state)}{demo ? " · Simulated event" : ""}</p></div><div className="fm-event-actions"><time dateTime={fault.opened_at}>{dateTime(fault.opened_at, true)}</time>{canWrite && fault.state === "open" && <button className="fm-button" disabled={Boolean(busyAction)} onClick={() => void mutate("/api/factory/faults/ack", { device_id: device.device_id, fault_id: fault.id }, fault.id)}>Acknowledge</button>}</div></div>)}{device.events.slice(0, 3).map((event) => <div className="fm-event" key={event.id}><span className="fm-event-icon"><Activity aria-hidden="true" /></span><div><h3>{words(event.kind)}</h3><p>{stateLabel(event.state)}{demo ? " · Simulated event" : ""}</p></div><div className="fm-event-actions"><time dateTime={event.occurred_at}>{dateTime(event.occurred_at, true)}</time></div></div>)}</div>}</section><section className="fm-panel"><div className="fm-section-header"><div><h2>{demo ? "Demonstration source" : "Integration readiness"}</h2><p>{demo ? "A separate place to explore the workflow." : `${confirmed} of ${readiness.length} checks recorded`}</p></div>{demo ? <FlaskConical size={16} color="#a17835" aria-hidden="true" /> : <ListChecks size={16} color="#859178" aria-hidden="true" />}</div>{demo ? <><p className="fm-history-note">This device is kept separate from the factory unit. Its sample values help test missing-data states, fault review and the maintenance workflow.</p><div className="fm-local-states"><dl className="fm-local-state"><dt>Source</dt><dd>Simulated</dd></dl><dl className="fm-local-state"><dt>Physical validation</dt><dd>Not applicable</dd></dl><dl className="fm-local-state"><dt>Device</dt><dd>{device.device_id}</dd></dl></div><button className="fm-button" onClick={() => { const factory = data.devices.find((item) => !isDemo(item)); if (factory) chooseDevice(factory.device_id); }} disabled={!data.devices.some((item) => !isDemo(item))}>View factory device<ArrowUpRight aria-hidden="true" /></button></> : <><div className="fm-progress" aria-label={`${confirmed} of ${readiness.length} integration checks recorded`}><span style={{ width: `${confirmed / readiness.length * 100}%` }} /></div><ol className="fm-readiness-list">{readiness.map((item) => <li key={item.label}><span className={`fm-check-circle${item.done ? " fm-check-complete" : ""}`}>{item.done ? <Check aria-hidden="true" /> : <Circle size={7} aria-hidden="true" />}</span><div><h3>{item.label}</h3><p>{item.detail}</p></div></li>)}</ol></>}</section></div>
        {extraChannels.length > 0 && <section><div className="fm-section-header"><div><h2>Additional device channels</h2><p>Only values reported by this device are shown.</p></div><button className="fm-button-subtle fm-button" onClick={() => setTab("devices")}>View capabilities<ArrowUpRight aria-hidden="true" /></button></div><div className="fm-table-wrap"><table className="fm-table"><thead><tr><th>Channel</th><th>Value</th><th>Condition</th><th>Source sensor</th></tr></thead><tbody>{extraChannels.map((channel) => <tr key={channel.channel}><td>{channel.label || words(channel.channel)}</td><td>{usableValue(channel) ? `${valueText(channel.value)} ${channel.unit || ""}` : "Not available"}</td><td>{stateLabel(channel.state)}{demo ? " · Simulated" : ""}</td><td>{channel.sensor || "Not confirmed"}</td></tr>)}</tbody></table></div></section>}
      </>}

      {tab === "devices" && <><div className="fm-device-list">{data.devices.map((item) => <button key={item.device_id} className="fm-device-option" onClick={() => chooseDevice(item.device_id)} aria-pressed={device.device_id === item.device_id}><Tag demo={isDemo(item)}>{sourceName(item)}</Tag><h3>{item.label}</h3><p>{CONNECTION[item.connection.state] ?? stateLabel(item.connection.state)} · {item.device_id}</p></button>)}</div><section className="fm-panel"><div className="fm-section-header"><div><h2>{device.label}</h2><p>Hardware and software identifiers for this device record.</p></div><Cpu size={18} color="#879377" aria-hidden="true" /></div><dl className="fm-record-meta"><div><dt>Device identifier</dt><dd className="fm-mono">{device.device_id}</dd></div><div><dt>Build status</dt><dd>{stateLabel(device.capability_state)}</dd></div><div><dt>Hardware revision</dt><dd>{device.hardware_revision || "Awaiting confirmation"}</dd></div><div><dt>Firmware version</dt><dd>{device.firmware_version || "Not reported"}</dd></div></dl></section><div className="fm-section-header fm-card-top-gap"><div><h2>Capabilities</h2><p>Planned features are kept distinct from connected and validated functions.</p></div><span>{device.capabilities.length} REGISTERED</span></div><section className="fm-capabilities">{device.capabilities.map((capability) => <article key={capability.id} className="fm-capability"><div className="fm-capability-header"><h3>{capability.label}</h3><Tag>{stateLabel(capability.state)}</Tag></div><p>{capability.state === "intended" ? "Included in the intended build. Physical integration is pending." : capability.state === "documented" ? "Documented for this device; integration checks are still separate." : capability.state === "connected" ? "A connection has been recorded. Performance validation remains separate." : capability.state === "validated" ? "A validation record has been assigned to this capability." : "See the device’s readings and integration records for its current condition."}</p></article>)}</section>{device.capabilities.length === 0 && <Empty title="No capabilities recorded yet" icon={Cpu}>The device’s component list will appear when available.</Empty>}</>}

      {tab === "history" && <><div className="fm-filters"><label><SlidersHorizontal size={14} aria-hidden="true" /><span className="fm-hidden">Filter history</span><input aria-label="Filter history" placeholder="Filter by channel or state…" value={historySearch} onChange={(event) => setHistorySearch(event.target.value)} /></label><button className="fm-button" onClick={exportHistory} disabled={!history || history.length === 0}><ArrowDownToLine aria-hidden="true" />Export records</button></div>{historyError && <div className="fm-banner fm-banner-error" role="alert"><WifiOff aria-hidden="true" /><p>History could not be loaded. Refresh to try again.</p></div>}<div className="fm-table-wrap"><table className="fm-table"><thead><tr><th>Sample time</th><th>Channel</th><th>Value</th><th>Condition</th><th>Source</th></tr></thead><tbody>{historyLoading && history === null ? <tr><td className="fm-table-empty" colSpan={5}>Loading stored observations…</td></tr> : !history || history.length === 0 ? <tr><td className="fm-table-empty" colSpan={5}>{historyError ? "History unavailable." : "No observations have been stored for this device."}</td></tr> : history.filter((row) => JSON.stringify(row).toLowerCase().includes(historySearch.toLowerCase())).map((row, index) => <tr key={row.id ?? `${row.seq ?? "row"}-${index}`}><td>{dateTime(row.sample_time ?? row.received_at, true)}</td><td>{words(row.channel)}</td><td>{valueText(row.value)} {row.unit || ""}</td><td>{stateLabel(row.state)}</td><td><Tag demo={row.source_mode === "synthetic_fixture" || demo}>{row.source_mode === "synthetic_fixture" || demo ? "SIMULATED" : row.source_mode === "recorded_capture" ? "RECORDED" : "DEVICE REPORTED"}</Tag></td></tr>)}</tbody></table></div><p className="fm-history-note">Up to 50 stored observations. Export preserves the supplied record fields. A stored reading does not imply a current connection.</p>{history && history.length > 0 && history.filter((row) => JSON.stringify(row).toLowerCase().includes(historySearch.toLowerCase())).length === 0 && <Empty title="No matching observations" icon={FileClock}>Try a different channel or condition.</Empty>}</>}

      {tab === "maintenance" && <><section className="fm-panel"><div className="fm-section-header"><div><h2>Record maintenance</h2><p>{demo ? "Records here belong only to the simulated demonstration device." : "Record work performed on this device. Expiry dates are reminders, not measured filter condition."}</p></div><Wrench size={17} color="#859178" aria-hidden="true" /></div>{canWrite ? <form className="fm-form" key={device.device_id} onSubmit={submitMaintenance}><label>Record type<select name="kind" defaultValue="filter_replacement" required><option value="filter_replacement">Filter replacement</option><option value="inspection">Inspection</option><option value="battery_check">Battery check</option></select></label><label>Date performed<input name="installed_at" type="date" required /></label><label>Expiry / next due date<input name="expires_at" type="date" /></label><label>Date basis<select name="expiry_basis" defaultValue="unknown"><option value="unknown">Unspecified</option><option value="manufacturer_label">Manufacturer label</option><option value="manual_schedule">Service schedule</option></select></label><div className="fm-form-actions fm-form-wide"><button type="submit" className="fm-button fm-button-primary" disabled={Boolean(busyAction)}>{busyAction === "maintenance" ? <RefreshCw className="fm-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}{busyAction === "maintenance" ? "Saving…" : demo ? "Save demo record" : "Save record"}</button><p>The record is saved for {device.label}.<br />This does not change settings on the device.</p></div></form> : <Empty title="Read-only access" icon={LockKeyhole}>An authorized project operator can add maintenance records.</Empty>}</section><section className="fm-maintenance-list"><div className="fm-section-header"><div><h2>Maintenance history</h2><p>Recorded work and the basis for any expiry reminder.</p></div><span>{device.maintenance.length} RECORDS</span></div><div className="fm-table-wrap"><table className="fm-table"><thead><tr><th>Type</th><th>Performed</th><th>Expiry / next due</th><th>Date basis</th></tr></thead><tbody>{device.maintenance.length === 0 ? <tr><td colSpan={4} className="fm-table-empty">No maintenance records for this device.</td></tr> : device.maintenance.map((record) => <tr key={record.id}><td>{words(record.kind)}</td><td>{dateOnly(record.installed_at?.slice(0, 10))}</td><td>{dateOnly(record.expires_at?.slice(0, 10))}</td><td>{words(record.expiry_basis)}</td></tr>)}</tbody></table></div></section></>}
      <footer className="fm-footer"><p>Firemask development workspace. Device readings, simulated data and design intentions are kept distinct. No fire-risk or breathing-safety prediction is made.</p><a href="/legacy">Building pilot</a><span>Snapshot {dateTime(data.server_time, true)} · {elapsed}s since refresh</span></footer>
      </>}
    </main></div>
  </div>;
}
