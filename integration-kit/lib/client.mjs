import {signRequest, validateReport} from '../../backends/supabase-v2/functions/firemask-v2/protocol.mjs';
import {checkedBase, requestJson} from './transport.mjs';
import {digest} from './spool.mjs';

const iso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
export function exactAcknowledgement(result, report, body) {
  const expected = result.status === 202 ? 'accepted' : result.status === 409 ? 'duplicate' : null;
  const a = result.body;
  return !!expected && a?.status === expected && a.device_id === report.device_id && a.stream_id === report.stream_id &&
    a.seq === report.seq && a.source_mode === report.source_mode && a.report_sha256 === digest(body) && iso(a.server_received_at);
}
export function validateMode(report, allowedMode = 'synthetic_fixture') {
  if (!['synthetic_fixture', 'recorded_capture', 'gateway_live', 'device_live'].includes(allowedMode) || report.source_mode !== allowedMode) throw new Error('source_mode_not_allowed');
  const validation = validateReport(report);
  if (!validation.ok) throw new Error('report_schema_invalid');
}
export async function sendItem(item, config) {
  const base = checkedBase(config.base), body = item.body, report = item.report;
  validateMode(report, config.sourceMode ?? 'synthetic_fixture');
  if (digest(body) !== item.report_sha256) throw new Error('spool_integrity_failed');
  const signature = await signRequest(config.secret, {method: 'POST', target: '/reports', keyId: config.keyId, body});
  let response;
  try {
    response = await (config.transport ?? requestJson)(`${base}/reports`, {
      method: 'POST', headers: {'content-type': 'application/json', 'x-firemask-key-id': config.keyId, 'x-firemask-signature': signature},
      body, timeoutMs: config.timeoutMs ?? 5000, ...(config.ca ? {ca: config.ca} : {}),
    });
  } catch (error) { return {outcome: error.message === 'redirect_rejected' || error.message === 'tls_verification_failed' ? 'blocked' : 'retry', reason: error.message === 'redirect_rejected' ? 'redirect_rejected' : error.message === 'tls_verification_failed' ? 'tls_verification_failed' : 'transport_uncertain'}; }
  if (exactAcknowledgement(response, report, body)) return {outcome: response.status === 202 ? 'accepted' : 'duplicate', acknowledgement: response.body, http_status: response.status};
  if ([400,401,403,404,405,413,422].includes(response.status)) return {outcome: 'blocked', reason: 'server_rejected_report', http_status: response.status};
  return {outcome: 'retry', reason: [202,409].includes(response.status) ? 'acknowledgement_mismatch' : 'server_retryable', http_status: response.status};
}
export async function flushSpool(store, config) {
  const maxAttempts = config.maxAttempts ?? 3, deadlineMs = config.deadlineMs ?? 20000;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5 || !Number.isInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 60000) throw new Error('invalid_retry_bounds');
  const now = config.now ?? Date.now, delay = config.sleep ?? (ms => new Promise(r => setTimeout(r, ms))), end = now() + deadlineMs;
  const summary = {accepted: 0, duplicate: 0, attempts: 0, pending: 0, stopped: null};
  for (const item of store.pending()) {
    let acknowledged = false;
    for (let attempt = 0; attempt < maxAttempts && now() < end; attempt++) {
      summary.attempts++;
      const result = await sendItem(item, {...config, timeoutMs: Math.max(1, Math.min(config.timeoutMs ?? 5000, end - now()))});
      if (result.outcome === 'accepted' || result.outcome === 'duplicate') {
        store.acknowledge(item, result.acknowledgement); summary[result.outcome]++; acknowledged = true; break;
      }
      summary.stopped = result.reason;
      if (result.outcome === 'blocked') break;
      if (attempt + 1 < maxAttempts && now() < end) await delay(Math.min(200 * 2 ** attempt, Math.max(0, end - now())));
    }
    if (!acknowledged) { summary.stopped ??= 'deadline_or_attempt_limit'; break; }
    summary.stopped = null;
  }
  summary.pending = store.pending().length;
  return summary;
}
export async function readSnapshot(config, deviceId) {
  const base = checkedBase(config.base), target = '/snapshot';
  const timestamp = new Date().toISOString();
  const signature = await signRequest(config.secret, {method: 'GET', target, keyId: config.keyId, timestamp, body: ''});
  const result = await (config.transport ?? requestJson)(base + target, {method: 'GET', headers: {
    'x-firemask-key-id': config.keyId, 'x-firemask-time': timestamp, 'x-firemask-signature': signature,
  }, timeoutMs: config.timeoutMs ?? 5000, ...(config.ca ? {ca: config.ca} : {})});
  if (result.status !== 200 || result.body?.schema_version !== 'firemask-v2' || !Array.isArray(result.body.devices)) throw new Error('snapshot_not_confirmed');
  if (!deviceId) return result.body;
  const devices = result.body.devices.filter(d => d.device_id === deviceId);
  if (devices.length !== 1) throw new Error('snapshot_device_not_found');
  return {...result.body, devices};
}
