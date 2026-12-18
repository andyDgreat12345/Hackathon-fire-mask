import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import vm from 'node:vm';

const dir = mkdtempSync(path.join(tmpdir(), 'firemask-dashboard-'));
let checks = 0;
const ok = label => {checks++; console.log('PASS ' + label);};
try {
  const options = {bundle: true, platform: 'node', format: 'esm', logLevel: 'silent'};
  await build({...options, entryPoints: ['lib/supabase-dashboard.ts', 'lib/dashboard-freshness.ts'], outdir: dir});
  const dashboard = await import(pathToFileURL(path.join(dir, 'supabase-dashboard.js')));
  const {computeDashboardFreshness} = await import(pathToFileURL(path.join(dir, 'dashboard-freshness.js')));
  const now = Date.parse('2026-10-16T15:00:00.000Z'), at = age => new Date(now - age).toISOString();
  const secret = '42'.repeat(32);
  const environment = {FIREMASK_SUPABASE_URL: dashboard.SUPABASE_DASHBOARD_BASE, FIREMASK_DEVICE_SECRET: secret};
  const row = (seq = 1, age = 0, extra = {}) => ({device_id: 'DEV-3DP-01', stream_id: 'snapshot-test', seq, source_mode: 'live_esp32', raw_sample: null, wire_value: null, sensor_state: 'not_found', sensor_status: null, sensor_part_id: null, firmware_version: 'firemask-wifi-0.1.0', host_received_at: at(age), server_received_at: at(age), uptime_ms: 1000, dropped_reports: 0, signature_verified: true, value_unverified: true, ...extra});
  const packet = (rows = [row()], extra = {}) => ({status: 'ok', device_id: 'DEV-3DP-01', latest_report: rows[0] ?? null, reports: rows, retained_reports: rows.length, report_interval_ms: 30000, server_now: at(0), value_unverified: true, freshness: {status: 'live_recent', ageSeconds: 0}, ...extra});
  const json = value => Response.json(value);
  let calls = 0;
  const snapshot = await dashboard.fetchSupabaseSnapshot(environment, now, {fetcher: async (url, init) => {
    calls++;
    assert.equal(url, dashboard.SUPABASE_SNAPSHOT_ENDPOINT);
    assert.equal(init.method, 'GET'); assert.equal(init.redirect, 'manual'); assert.equal(init.cache, 'no-store'); assert.equal(init.credentials, 'omit');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('x-firemask-time'), at(0));
    assert.equal(headers.get('x-firemask-signature'), createHmac('sha256', secret).update('firemask-device-snapshot-v1\nDEV-3DP-01\n' + at(0)).digest('hex'));
    assert.deepEqual([...headers.keys()].sort(), ['accept', 'x-firemask-signature', 'x-firemask-time']);
    return json(packet());
  }});
  assert.equal(calls, 1); assert.equal(snapshot.reports[0].rawSample, null); assert.equal(snapshot.reports[0].wireValue, null);
  ok('fixed endpoint signs exact ASCII-key snapshot HMAC without bearer/admin credentials');

  const actualZero = dashboard.parseSupabaseSnapshot(packet([row(2, 0, {raw_sample: '00000', wire_value: 0, sensor_state: 'normal', sensor_part_id: 0x160, sensor_status: 0x82})]));
  assert.equal(actualZero.reports[0].rawSample, '00000'); assert.equal(actualZero.reports[0].wireValue, 0);
  assert.equal(snapshot.reports[0].signatureVerified, true);
  ok('null stays absent, actual zero/raw token and Postgres booleans remain exact');

  for (const value of [packet([row()], {retained_reports: -1}), packet([row()], {latest_report: null}), packet([row(), row()]), packet([row(1), row(2, -1000)]), packet([row(1, 0, {value_unverified: false})]), packet([row(1, 0, {wire_value: 0})])]) assert.throws(() => dashboard.parseSupabaseSnapshot(value));
  ok('malformed count, latest mismatch, duplicates, ordering and invented values reject');

  const legacy = {device: null, lastHostReceipt: {hostReceivedAt: at(0), serverReceivedAt: at(0), sourceMode: 'synthetic_fixture'}, lastLiveReceipt: at(90_000), lastLiveServerReceipt: at(90_000), latestDeviceReport: null, live: {status: 'stale', ageSeconds: 90}, events: [{id: 'event:1', seq: 1, eventId: 'fixture:1', sourceMode: 'synthetic_fixture', rawSample: '00000', wireValue: 0, valueUnverified: true, sensorState: null, hostReceivedAt: at(0), serverReceivedAt: at(0)}], totals: {accepted: 3, duplicates: 2, rejected: 1}, perSource: [{source_mode: 'synthetic_fixture', count: 3, unverified: 3}], generatedAt: at(0)};
  const merged = dashboard.mergeSupabaseDashboard(legacy, dashboard.parseSupabaseSnapshot(packet([row(3, 60_000)], {retained_reports: 9})), now);
  assert.equal(merged.events.length, 2); assert.equal(new Set(merged.events.map(r => r.id)).size, 2);
  assert.equal(merged.events.find(r => r.sourceMode === 'live_esp32').rawSample, null);
  assert.equal(merged.storage.retainedReportsTotal, 12); assert.equal(merged.storage.remoteRetainedReports, 9);
  assert.equal(merged.storage.remoteDuplicateCount, null); assert.equal(merged.storage.remoteRejectedCount, null);
  assert.deepEqual(merged.totals, legacy.totals); assert.equal(merged.live.status, 'live_recent');
  ok('history merges real rows with collision-free IDs and retained counts without inventing remote counters');

  const remoteOnly = dashboard.mergeSupabaseDashboard(null, snapshot, now);
  assert.equal(computeDashboardFreshness(remoteOnly, now + 75_000).status, 'live_recent');
  assert.equal(computeDashboardFreshness(remoteOnly, now + 75_001).status, 'stale');
  assert.equal(computeDashboardFreshness(remoteOnly, now + 180_000).status, 'stale');
  assert.equal(computeDashboardFreshness(remoteOnly, now + 180_001).status, 'offline');
  assert.equal(computeDashboardFreshness({...legacy, lastLiveReceipt: at(0), lastLiveServerReceipt: at(0)}, now + 30_001).status, 'stale');
  assert.equal(computeDashboardFreshness({...legacy, lastLiveReceipt: at(0), lastLiveServerReceipt: at(0)}, now + 120_001).status, 'offline');
  assert.equal(remoteOnly.storage.legacyAvailable, false); assert.equal(remoteOnly.device, null);
  ok('remote 75/180s boundaries and default legacy 30/120s boundaries remain distinct');

  const backlog = dashboard.parseSupabaseSnapshot(packet([row(4, 240_000, {server_received_at: at(0)}), row(3, 20_000)]));
  const live = dashboard.mergeSupabaseDashboard(null, backlog, now);
  assert.equal(live.lastLiveReceipt, at(20_000)); assert.equal(live.live.status, 'live_recent');
  const future = dashboard.mergeSupabaseDashboard(null, dashboard.parseSupabaseSnapshot(packet([row(4, -1000), row(3, 20_000)])), now);
  assert.equal(future.lastLiveReceipt, at(20_000));
  assert.equal(dashboard.mergeSupabaseDashboard(null, dashboard.parseSupabaseSnapshot(packet([row(4, 240_000, {server_received_at: at(0)})])), now).live.status, 'offline');
  ok('new server backlog receipts and future host clocks cannot make a connection recent or hide newer valid data');

  const invalidResponses = [
    new Response(null, {status: 302, headers: {location: 'https://example.com/'}}),
    new Response('{}'.repeat(40_000), {headers: {'content-type': 'application/json'}}),
    new Response('{}', {headers: {'content-type': 'application/json', 'content-length': '65537'}}),
    new Response('{}', {headers: {'content-type': 'application/json', 'x-oversized': 'x'.repeat(8200)}}),
    new Response(new Uint8Array([0xff]), {headers: {'content-type': 'application/json'}}),
    new Response('{}', {headers: {'content-type': 'text/html'}}),
  ];
  for (const response of invalidResponses) await assert.rejects(dashboard.fetchSupabaseSnapshot(environment, now, {fetcher: async () => response}));
  await assert.rejects(dashboard.fetchSupabaseSnapshot(environment, now, {fetcher: async () => new Promise(() => {}), timeoutMs: 10}), /timeout/);
  ok('redirects, oversized headers/bodies, invalid UTF-8/content types and timeout reject');

  let attempted = false;
  await assert.rejects(dashboard.loadActiveDashboardData({...environment, FIREMASK_SUPABASE_URL: environment.FIREMASK_SUPABASE_URL + '.evil.example'}, now, {fetcher: async () => {attempted = true; return json(packet());}}), /database_unavailable/);
  assert.equal(attempted, false);
  await assert.rejects(dashboard.fetchSupabaseSnapshot({...environment, FIREMASK_DEVICE_SECRET: 'invalid'}, now, {fetcher: async () => {attempted = true; return json(packet());}}));
  assert.equal(attempted, false);
  await assert.rejects(dashboard.loadActiveDashboardData({...environment, DB: {prepare() {throw new Error('legacy unavailable');}}}, now, {fetcher: async () => {throw new Error('remote unavailable');}}), /remote unavailable/);
  ok('invalid URL never sends credentials and a remote error never returns successful legacy fallback');

  globalThis.__dashboardTestEnv = {...environment};
  globalThis.__dashboardTestHeaders = new Headers();
  await build({...options, entryPoints: {status: 'app/api/status/route.ts', history: 'app/api/history/route.ts'}, outdir: path.join(dir, 'routes'), plugins: [{name: 'local-identity-mocks', setup(builder) {
    builder.onResolve({filter: /^(cloudflare:workers|next\/headers|next\/navigation)$/}, args => ({path: args.path, namespace: 'identity-mocks'}));
    builder.onLoad({filter: /.*/, namespace: 'identity-mocks'}, args => ({contents: args.path === 'cloudflare:workers' ? 'export const env=globalThis.__dashboardTestEnv;' : args.path === 'next/headers' ? 'export async function headers(){return globalThis.__dashboardTestHeaders;}' : 'export function redirect(){throw new Error("redirect");}'}));
  }}]});
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {requests++; return json(packet());};
  try {
    const status = await import(pathToFileURL(path.join(dir, 'routes/status.js')));
    const history = await import(pathToFileURL(path.join(dir, 'routes/history.js')));
    assert.equal((await status.GET()).status, 401); assert.equal((await history.GET()).status, 401); assert.equal(requests, 0);
    globalThis.__dashboardTestHeaders = new Headers({'oai-authenticated-user-id': 'test-user', 'oai-authenticated-user-email': 'test@example.invalid'});
    const response = await status.GET(); assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    const returned = await response.json(); assert.equal(returned.storage.remoteRetainedReports, 1); assert.ok(!JSON.stringify(returned).includes(secret));
    globalThis.fetch = async () => {throw new Error('remote unavailable');};
    assert.equal((await status.GET()).status, 503); assert.equal((await history.GET()).status, 503);
  } finally {globalThis.fetch = originalFetch; delete globalThis.__dashboardTestEnv; delete globalThis.__dashboardTestHeaders;}
  ok('real route identity gates run before HTTP; successful output has no credential and remote outage returns503');

  // Exercise the actual client component's effects and refresh callback with
  // deterministic React hooks, clocks and failed HTTP; no browser/network.
  let hookIndex = 0, slots = [], effects = [];
  const hooks = {
    useState(initial) {const i = hookIndex++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => {slots[i] = typeof value === 'function' ? value(slots[i]) : value;}];},
    useRef(initial) {const i = hookIndex++; if (!(i in slots)) slots[i] = {current: initial}; return slots[i];},
    useCallback(callback) {const i = hookIndex++; if (!(i in slots)) slots[i] = callback; return slots[i];},
    useEffect(effect, deps) {const i = hookIndex++, previous = slots[i]; if (!previous || deps.some((value, n) => !Object.is(value, previous.deps[n]))) {previous?.cleanup?.(); slots[i] = {deps}; effects.push(() => {slots[i].cleanup = effect();});}},
  };
  const client = await build({entryPoints: ['app/dashboard.tsx'], bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', plugins: [{name: 'local-client-hooks', setup(builder) {
    builder.onResolve({filter: /^react(?:\/jsx-runtime)?$/}, args => ({path: args.path, namespace: 'client-hooks'}));
    builder.onLoad({filter: /.*/, namespace: 'client-hooks'}, args => ({contents: args.path === 'react' ? 'export const useState=(...a)=>globalThis.__hooks.useState(...a); export const useRef=(...a)=>globalThis.__hooks.useRef(...a); export const useEffect=(...a)=>globalThis.__hooks.useEffect(...a); export const useCallback=(...a)=>globalThis.__hooks.useCallback(...a);' : 'export const Fragment="Fragment"; export const jsx=(type,props,key)=>({type,props,key}); export const jsxs=jsx;'}));
  }}]});
  let current = now, elapsed = 0;
  const intervals = [];
  const context = {module: {exports: {}}, exports: {}, __hooks: hooks, Date: class extends Date {static now() {return current;}}, performance: {now: () => elapsed}, setInterval: (fn, ms) => {const timer = {fn, ms}; intervals.push(timer); return timer;}, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {}, AbortController, document: {visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {}}, fetch: async () => {throw new Error('offline');}};
  vm.runInNewContext(client.outputFiles[0].text, context);
  const render = () => {hookIndex = 0; const tree = context.module.exports.Dashboard({initialData: remoteOnly, initialError: false}); const pending = effects; effects = []; pending.forEach(effect => effect()); return tree;};
  const nodes = tree => [tree, ...(Array.isArray(tree) ? tree.flatMap(nodes) : tree && typeof tree === 'object' ? nodes(tree.props?.children) : [])].filter(Boolean);
  const text = tree => nodes(tree).filter(value => typeof value === 'string').join(' ');
  let tree = render(); assert.match(text(tree), /LIVE RECENT/); assert.match(text(tree), /NO SAMPLE/); assert.match(text(tree), /Unknown/);
  await nodes(tree).find(node => node?.props?.onRefresh).props.onRefresh();
  elapsed = 76_000; current += 76_000; intervals.find(timer => timer.ms === 1000).fn(); tree = render();
  assert.match(text(tree), /STALE/); assert.match(text(tree), /Refresh failed/); assert.match(text(tree), /NO SAMPLE/);
  elapsed = 181_000; current += 105_000; intervals.find(timer => timer.ms === 1000).fn(); tree = render();
  assert.match(text(tree), /OFFLINE/); assert.equal(slots[0], remoteOnly);
  ok('actual client keeps last response and null sample while its1s clock downgrades remote live→stale→offline after refresh failure');
  console.log(`Supabase dashboard checks: ${checks} passed, 0 failed`);
} finally {rmSync(dir, {recursive: true, force: true});}
