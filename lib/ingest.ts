import { canonicalSigningString, parseWireFrame, validateEnvelope, verifySignature } from './wire';

export const PINNED_DEVICE_ID = 'DEV-3DP-01';
export const HOST_CLOCK_SKEW_MS = 5_000;
export type IngestResponse = { status: number; body: Record<string, unknown> };
export type IngestDeps = { deviceSecret: string };
type StatsRow = { accepted: number; duplicates: number; rejected: number };

export function validateHostClock(text: string, now: number) {
  const ms = Date.parse(text);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(text) || !Number.isFinite(ms) || new Date(ms).toISOString() !== text)
    return { ok: false as const, reason: 'invalid_host_time' };
  if (ms > now + HOST_CLOCK_SKEW_MS) return { ok: false as const, reason: 'host_clock_in_future' };
  // Old queued measurements remain historical; they must never become LIVE.
  return { ok: true as const, hostMs: ms };
}

async function count(db: D1Database, e: {device_id:string;stream_id:string}, column: 'duplicates'|'rejected', reason: string, now: string) {
  await db.prepare(`INSERT INTO ingest_stats (device_id,stream_id,accepted,duplicates,rejected,last_rejected_reason,updated_at)
    VALUES (?,?,0,${column==='duplicates'?1:0},${column==='rejected'?1:0},?,?)
    ON CONFLICT(device_id,stream_id) DO UPDATE SET ${column}=ingest_stats.${column}+1,last_rejected_reason=excluded.last_rejected_reason,updated_at=excluded.updated_at`)
    .bind(e.device_id,e.stream_id,reason,now).run();
}

export async function handleIngest(db: D1Database, signature: string, candidate: unknown, now = Date.now(), deps: IngestDeps = {deviceSecret:''}): Promise<IngestResponse> {
  const answer=(status:number,reason:string):IngestResponse=>({status,body:{status:'rejected',reason}});
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return answer(400,'invalid_json');
  if (JSON.stringify(candidate).length > 4096) return answer(413,'payload_too_large');
  const validated=validateEnvelope(candidate as Record<string,unknown>);
  if (!validated.ok) return answer(400,'invalid_envelope');
  const e=validated.envelope;
  if (e.device_id!==PINNED_DEVICE_ID) return answer(401,'unknown_device');
  if (!deps.deviceSecret) return answer(503,'gateway_credential_not_configured');
  if (!await verifySignature(deps.deviceSecret,canonicalSigningString(e),signature)) return answer(401,'bad_signature');
  const frame=parseWireFrame(e.raw_sample), clock=validateHostClock(e.host_received_at,now), receipt=new Date(now).toISOString();
  const rejection=!frame.ok ? `invalid_frame:${frame.reason}` : e.device_time_text!==null ? 'device_time_text_not_allowed' : e.event_id!==`${e.stream_id}:${e.seq}` ? 'event_id_mismatch' : !clock.ok ? clock.reason : null;
  if (rejection) {
    try { await count(db,e,'rejected',rejection,receipt); } catch { /* Rejection does not depend on telemetry. */ }
    return answer(422,rejection);
  }
  if (!frame.ok) return answer(422,'invalid_frame');
  try {
    // D1 batch is a serial, atomic transaction. The admission predicate is in
    // the INSERT itself, never in an earlier read that could race another POST.
    const result=await db.batch([
      db.prepare(`INSERT INTO devices(device_id,label,building,room) VALUES(?,?,?,?) ON CONFLICT(device_id) DO NOTHING`)
        .bind(e.device_id,'Firemask 3D-printed prototype','Demo Building','Demo Room'),
      db.prepare(`INSERT OR IGNORE INTO events(device_id,stream_id,seq,event_id,source_mode,raw_sample,wire_value,value_unverified,device_time_text,host_received_at,server_received_at,signature_verified)
        SELECT ?,?,?,?,?,?,?,1,NULL,?,?,1
        WHERE ? > COALESCE((SELECT last_seq FROM replay_checkpoints WHERE device_id=? AND stream_id=?),0)
          AND NOT EXISTS(SELECT 1 FROM replay_checkpoints WHERE device_id=? AND stream_id=? AND source_mode<>?)`)
        .bind(e.device_id,e.stream_id,e.seq,e.event_id,e.source_mode,e.raw_sample,frame.value,e.host_received_at,receipt,e.seq,e.device_id,e.stream_id,e.device_id,e.stream_id,e.source_mode),
      db.prepare(`INSERT INTO replay_checkpoints(device_id,stream_id,last_seq,last_event_id,source_mode,updated_at)
        SELECT device_id,stream_id,seq,event_id,source_mode,server_received_at FROM events
        WHERE device_id=? AND stream_id=? AND seq=? AND event_id=?
        ON CONFLICT(device_id,stream_id) DO UPDATE SET last_seq=excluded.last_seq,last_event_id=excluded.last_event_id,updated_at=excluded.updated_at
        WHERE excluded.last_seq > replay_checkpoints.last_seq AND excluded.source_mode=replay_checkpoints.source_mode`)
        .bind(e.device_id,e.stream_id,e.seq,e.event_id),
    ]);
    if (result[1]?.meta?.changes===1 && result[2]?.meta?.changes===1) {
      return {status:202,body:{status:'accepted',event_id:e.event_id,seq:e.seq,raw_sample:e.raw_sample,wire_value:frame.value,value_unverified:true,source_mode:e.source_mode,server_received_at:receipt}};
    }
    const existing=await db.prepare(`SELECT event_id,source_mode,raw_sample,host_received_at,server_received_at FROM events WHERE device_id=? AND stream_id=? AND seq=?`).bind(e.device_id,e.stream_id,e.seq)
      .first<{event_id:string;source_mode:string;raw_sample:string;host_received_at:string;server_received_at:string}>();
    const duplicate=existing && existing.event_id===e.event_id && existing.source_mode===e.source_mode && existing.raw_sample===e.raw_sample && existing.host_received_at===e.host_received_at;
    const reason=duplicate?'already_accepted':'out_of_order_or_stream_conflict';
    await count(db,e,duplicate?'duplicates':'rejected',reason,receipt);
    return duplicate ? {status:409,body:{status:'duplicate',reason,event_id:e.event_id,seq:e.seq,server_received_at:existing.server_received_at}} : answer(422,reason);
  } catch {
    // An uncertain write outcome stays queued. Retrying the same envelope is
    // safe: a committed event is recognized by exact persisted identity above.
    return {status:503,body:{status:'error',reason:'database_error_retryable'}};
  }
}

export async function readStats(db:D1Database):Promise<{totals:StatsRow;perSource:Array<Record<string,unknown>>}> {
  const totals=await db.prepare(`SELECT ((SELECT COUNT(*) FROM events)+(SELECT COUNT(*) FROM device_reports)) AS accepted,COALESCE(SUM(duplicates),0) AS duplicates,COALESCE(SUM(rejected),0) AS rejected FROM ingest_stats`).first<StatsRow>();
  const sources=await db.prepare(`SELECT source_mode,COUNT(*) AS count,SUM(value_unverified) AS unverified FROM (SELECT source_mode,value_unverified FROM events UNION ALL SELECT source_mode,value_unverified FROM device_reports) GROUP BY source_mode ORDER BY source_mode`).all<Record<string,unknown>>();
  return {totals:totals??{accepted:0,duplicates:0,rejected:0},perSource:sources.results??[]};
}
