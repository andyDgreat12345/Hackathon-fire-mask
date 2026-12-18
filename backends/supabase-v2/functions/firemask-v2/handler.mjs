import {VERSION, BODY_LIMIT, id, iso, secretValid, sha256Hex, verifyRequest, validateReport, validateAdmin, projectSnapshot} from './protocol.mjs';

const reply = (status, body) => Response.json(body, {status, headers: {'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}});
const reject = (status, reason) => reply(status, {status: 'rejected', reason});
export async function readBoundedText(body, max = BODY_LIMIT) {
  if (!body) return '';
  const reader = body.getReader(), chunks = []; let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > max) {await reader.cancel(); throw new Error('body_too_large');}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.byteLength;}
  return new TextDecoder('utf-8', {fatal: true}).decode(bytes);
}
function relativeTarget(url) {
  let path = url.pathname;
  for (const prefix of ['/functions/v1/firemask-v2', '/firemask-v2']) {
    if (path.startsWith(prefix + '/')) {path = path.slice(prefix.length); break;}
  }
  return path + url.search;
}

export function createHandler({projectUrl, serviceKey, fetcher = fetch, now = Date.now, afterAccepted=()=>{}, afterControl=()=>{}}) {
  const configured = /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(projectUrl ?? '') &&
    typeof serviceKey === 'string' && serviceKey.length >= 20;
  const dbHeaders = {apikey: serviceKey, 'content-type': 'application/json'};
  if (!serviceKey?.startsWith('sb_secret_')) dbHeaders.authorization = `Bearer ${serviceKey}`;
  const rpc = async (name, payload) => {
    const response = await fetcher(`${projectUrl}/rest/v1/rpc/${name}`, {method: 'POST', headers: dbHeaders,
      body: JSON.stringify(payload), redirect: 'manual', signal: AbortSignal.timeout(7000)});
    if (!response.ok || response.redirected || !response.headers.get('content-type')?.includes('application/json')) throw new Error('database_unavailable');
    return JSON.parse(await readBoundedText(response.body, 512000));
  };
  return async request => {
    try {
      const url = new URL(request.url), target = relativeTarget(url), method = request.method.toUpperCase();
      const path = target.split('?')[0];
      const action = path.startsWith('/admin/') ? path.slice(7) : null;
      const priority = path === '/sos';
      const reportRoute = path === '/reports' || priority;
      const readRoute = ['/snapshot', '/history', '/evacuation/cases','/pipeline/snapshot','/learning/snapshot','/learning/export','/lab/snapshot','/lab/report'].includes(path);
      const adminRoute = ['devices', 'maintenance', 'faults/ack', 'evacuation/ack','pipeline/control','pipeline/case-action','learning/review','lab/control','lab/ack'].includes(action);
      if (!reportRoute && !readRoute && !adminRoute) return reject(404, 'not_found');
      if (method !== (readRoute ? 'GET' : 'POST')) return reject(405, 'method_not_allowed');
      if ((!['/history','/learning/export','/lab/snapshot','/lab/report'].includes(path) && url.search) || (path === '/history' && ([...url.searchParams.keys()].some(k => !['device_id', 'limit'].includes(k)) || url.searchParams.getAll('device_id').length !== 1 || url.searchParams.getAll('limit').length > 1))) return reject(400, 'invalid_query');
      if(path.startsWith('/lab/')&&([...url.searchParams.keys()].some(k=>k!=='run_id')||url.searchParams.getAll('run_id').length>1||
        (path==='/lab/report'||url.searchParams.has('run_id'))&&!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(url.searchParams.get('run_id')??'')))return reject(400,'invalid_run_id');
      if(path==='/learning/export'&&([...url.searchParams.keys()].some(k=>!['after','limit','as_of'].includes(k))||['after','limit','as_of'].some(k=>url.searchParams.getAll(k).length>1)))return reject(400,'invalid_query');
      if (!configured) return reply(503, {status: 'error', reason: 'receiver_not_configured'});
      const keyId = request.headers.get('x-firemask-key-id') ?? '', signature = request.headers.get('x-firemask-signature') ?? '', timestamp = request.headers.get('x-firemask-time') ?? '';
      if (!id(keyId) || !/^[0-9a-f]{64}$/.test(signature)) return reject(401, 'invalid_credential');
      if (reportRoute) {
        if (timestamp !== '' || keyId.startsWith('dashboard-')) return reject(401, 'invalid_credential');
      } else if (keyId !== (readRoute ? 'dashboard-read' : 'dashboard-admin') || !iso(timestamp) || Math.abs(now() - Date.parse(timestamp)) > 60000) {
        return reject(401, 'invalid_credential');
      }
      if (method === 'POST' && request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reject(415, 'json_required');
      let body;
      try {body = await readBoundedText(request.body);} catch (error) {return reject(error.message === 'body_too_large' ? 413 : 400, 'invalid_body');}
      if (method === 'GET' && body !== '') return reject(400, 'get_body_forbidden');
      const credential = await rpc('fm_v2_credential', {p_key_id: keyId});
      if (!secretValid(credential?.secret)) return reject(401, 'invalid_credential');
      if (!await verifyRequest(credential.secret, {method, target, keyId, timestamp, body}, signature)) return reject(401, 'bad_signature');
      if (reportRoute) {
        let packet; try {packet = JSON.parse(body);} catch {return reject(400, 'invalid_json');}
        const valid = validateReport(packet, now());
        if (!valid.ok) return reject(422, valid.reason);
        if (['issuer_id', 'device_id', 'profile_id', 'source_mode'].some(k => packet[k] !== credential[k])) return reject(403, 'credential_binding_mismatch');
        const digest = await sha256Hex(body);
        const sosCount = packet.events.filter(e => e.kind === 'manual_alarm' && e.state === 'pressed').length;
        const simulatedSOS = packet.source_mode === 'synthetic_fixture' && sosCount > 0;
        if (priority && (!simulatedSOS || sosCount !== 1 || packet.events.length !== 1 || packet.observations.length)) return reject(422, 'simulation_sos_only');
        const result = await rpc('fm_pipeline_receive', {p_body: body, p_credential_id: keyId, p_priority: priority});
        if (![202, 409, 403, 422, 429].includes(result?.status) || !result.body) throw new Error('invalid_admission_result');
        if (![202, 409].includes(result.status)) return reject(result.status, result.body.reason || 'report_rejected');
        const b = result.body;
        if (b.status !== (result.status === 202 ? 'accepted' : 'duplicate') || b.device_id !== packet.device_id || b.stream_id !== packet.stream_id || b.seq !== packet.seq || b.source_mode !== packet.source_mode || b.report_sha256 !== digest || !iso(b.server_received_at)) throw new Error('invalid_acknowledgement');
        // Scheduling failure must not turn a committed receipt into a failed upload.
        // The durable queue and scheduled worker recover independently.
        try { afterAccepted(); } catch { /* queue remains durable */ }
        return reply(result.status, {status: b.status, device_id: b.device_id, stream_id: b.stream_id, seq: b.seq,
          source_mode: b.source_mode, report_sha256: b.report_sha256, server_received_at: b.server_received_at});
      }
      if (path === '/evacuation/cases') {
        const cases = await rpc('fm_v2_exercise_cases', {});
        if (!Array.isArray(cases)) throw new Error('invalid_exercise_cases');
        return reply(200, {cases});
      }
      if(path==='/pipeline/snapshot') return reply(200,await rpc('fm_pipeline_snapshot',{}));
      if(path==='/lab/snapshot')return reply(200,await rpc('fm_pipeline_lab_snapshot',{p_run:url.searchParams.get('run_id')}));
      if(path==='/lab/report')return reply(200,await rpc('fm_pipeline_lab_report',{p_run:url.searchParams.get('run_id')}));
      if(path==='/learning/snapshot') return reply(200,await rpc('fm_pipeline_learning_snapshot',{}));
      if(path==='/learning/export'){
        const after=url.searchParams.get('after')??'0',limit=url.searchParams.get('limit')??'100',asOf=url.searchParams.get('as_of');
        if(!/^\d{1,18}$/.test(after)||limit!=='100'||asOf!==null&&!/^\d{1,18}$/.test(asOf))return reject(400,'invalid_export_cursor');
        return reply(200,await rpc('fm_pipeline_learning_export',{p_after:after,p_limit:100,p_as_of:asOf}));
      }
      if (path === '/snapshot') return reply(200, projectSnapshot(await rpc('fm_v2_snapshot', {}), now()));
      if (path === '/history') {
        const deviceId = url.searchParams.get('device_id'), limitText = url.searchParams.get('limit') ?? '50', limit = Number(limitText);
        if (!id(deviceId) || !/^[1-9][0-9]?$/.test(limitText) || limit > 50) return reject(400, 'invalid_history_query');
        const rows = await rpc('fm_v2_history', {p_device_id: deviceId, p_limit: limit});
        if (!Array.isArray(rows) || rows.length > limit) throw new Error('invalid_history');
        return reply(200, {schema_version: VERSION, device_id: deviceId, observations: rows, server_time: new Date(now()).toISOString()});
      }
      let payload; try {payload = JSON.parse(body);} catch {return reject(400, 'invalid_json');}
      if(action==='lab/control'){
        if(!payload||Object.keys(payload).sort().join(',')!=='action,actor,mask_count,operation_id,scenario'||
          !['start','stop'].includes(payload.action)||!['combined','gps_loss','offline_sos','conflicting','height_calibration','common_height_bias','placement_proximity','device_auth','independent_checks'].includes(payload.scenario)||
          !Number.isInteger(payload.mask_count)||payload.mask_count<20||payload.mask_count>50||!id(payload.actor)||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(payload.operation_id??''))return reject(422,'invalid_lab_control');
        const result=await rpc('fm_pipeline_lab_control',{p_request:payload});
        try{afterControl();}catch{/* durable scheduler retries */}
        return reply(result.status===409?409:200,result);
      }
      if(action==='lab/ack'){
        if(!payload||Object.keys(payload).sort().join(',')!=='actor,case_id,note,operation_id'||!id(payload.actor)||
          !/^\d{1,18}$/.test(payload.case_id??'')||typeof payload.note!=='string'||payload.note.trim().length<8||payload.note.length>500||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(payload.operation_id??''))return reject(422,'invalid_lab_ack');
        const result=await rpc('fm_pipeline_lab_ack',{p_request:payload});return reply(result.status,result);
      }
      if(action==='learning/review'){
        if(!payload||Object.keys(payload).sort().join(',')!=='actor,hardware_revision,input_id,label,note,operation_id,origin,reference,training_approved'||
          !/^\d{1,18}$/.test(payload.input_id??'')||!id(payload.actor)||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(payload.operation_id??'')||
          !['normal','sensor_warmup','sensor_fault','mapping_error','transport_delay','environmental_change','insufficient_evidence'].includes(payload.label)||
          !['site_operator','verification'].includes(payload.origin)||typeof payload.training_approved!=='boolean'||
          typeof payload.note!=='string'||payload.note.trim().length<8||payload.note.length>1000||
          typeof payload.reference!=='string'||payload.reference.length>500||typeof payload.hardware_revision!=='string'||payload.hardware_revision.length>100)return reject(422,'invalid_review');
        const result=await rpc('fm_pipeline_learning_review',{p_request:payload});
        if(![200,404,409,422].includes(result?.status))throw new Error('invalid_review_result');
        return reply(result.status,result);
      }
      if(action==='pipeline/case-action') {
        if(!['resolve','reopen'].includes(payload?.action)||!/^\d{1,18}$/.test(payload?.case_id??'')||!id(payload?.actor)||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(payload?.operation_id??'')||
          typeof payload.note!=='string'||payload.note.trim().length<8||payload.note.length>500||
          (payload.action==='resolve'?!['exit_confirmed','assistance_completed','test_completed'].includes(payload.outcome):payload.outcome!==null)||
          Object.keys(payload).sort().join(',')!=='action,actor,case_id,note,operation_id,outcome')return reject(422,'invalid_case_action');
        const result=await rpc('fm_pipeline_case_action',{p_request:payload});
        if(![200,404,409,422].includes(result?.status))throw new Error('invalid_case_result');
        return reply(result.status,result);
      }
      if(action==='pipeline/control') {
        if(!['start','stop'].includes(payload?.action)||!['clear','dropout','ambiguous','quality'].includes(payload?.scenario)||!id(payload?.actor)||
          Object.keys(payload).sort().join(',')!=='action,actor,scenario') return reject(422,'invalid_pipeline_control');
        const result=await rpc('fm_pipeline_control',{p_action:payload.action,p_scenario:payload.scenario,p_actor:payload.actor});
        try{afterControl();}catch{/* scheduled worker will retry */}
        return reply(200,result);
      }
      if (action === 'evacuation/ack') {
        if (!/^\d{1,18}$/.test(payload?.case_id ?? '') || !id(payload?.actor)) return reject(422, 'invalid_exercise_ack');
        const result = await rpc('fm_v2_exercise_ack', {p_case_id: payload.case_id, p_actor: payload.actor});
        return result ? reply(200, {case: result}) : reject(404, 'exercise_case_not_found');
      }
      if (!validateAdmin(action, payload, now())) return reject(422, 'invalid_admin_payload');
      const result = await rpc('fm_v2_admin', {p_action: action, p_payload: payload});
      if (![200, 201, 404, 409, 422, 429].includes(result?.status) || !result.body || result.body.operation_id !== payload.operation_id) throw new Error('invalid_admin_result');
      return reply(result.status, result.body);
    } catch {
      return reply(503, {status: 'error', reason: 'backend_unavailable_retryable'});
    }
  };
}
