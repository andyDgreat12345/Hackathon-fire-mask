import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,chmodSync} from 'node:fs';
import path from 'node:path';
export const COUNTER_KEYS=['framesRead','sampled','skippedByCadence','rejectedFrames','rawDropped','rawBytes','spooled','sent','duplicatesAcked','permanentRejects','retries','spoolOverflow'];
export function createStateStore(dir,streamId,limits,source) {
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(streamId)) throw new Error('invalid_stream_id');
  if(!['live_usb','recorded_capture','synthetic_fixture'].includes(source)) throw new Error('invalid_source');
  mkdirSync(dir,{recursive:true,mode:0o700});
  const file=path.join(dir,`spool-${streamId}.sqlite`),db=new DatabaseSync(file);
  chmodSync(file,0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS counters(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS raw_chunks(id INTEGER PRIMARY KEY,received_at TEXT NOT NULL,bytes_hex TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS spool(seq INTEGER PRIMARY KEY,event_id TEXT NOT NULL,payload TEXT NOT NULL);`);
  const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}};
  try {tx(()=>{
    for(const [key,value] of [['stream_id',streamId],['source_mode',source],['next_seq','1']])db.prepare('INSERT OR IGNORE INTO meta VALUES(?,?)').run(key,value);
    if(db.prepare("SELECT value FROM meta WHERE key='source_mode'").get().value!==source)throw new Error('stream_source_cannot_change');
    for(const key of COUNTER_KEYS)db.prepare('INSERT OR IGNORE INTO counters VALUES(?,0)').run(key);
  });}catch(e){db.close();throw e;}
  const bump=(key,n=1)=>{if(!COUNTER_KEYS.includes(key))throw new Error('invalid_counter');db.prepare('UPDATE counters SET value=value+? WHERE key=?').run(n,key);};
  const counters=()=>Object.fromEntries(db.prepare('SELECT key,value FROM counters').all().map(r=>[r.key,Number(r.value)]));
  const nextSeq=()=>Number(db.prepare("SELECT value FROM meta WHERE key='next_seq'").get().value);
  const bytes=()=>Number(db.prepare('SELECT COALESCE(SUM(length(CAST(payload AS BLOB))),0) AS n FROM spool').get().n);
  return {
    state:{streamId,get nextSeq(){return nextSeq();},get counters(){return counters();}},
    bump:(key,n=1)=>tx(()=>bump(key,n)),
    appendChunk(chunk,at){return tx(()=>{
      const used=Number(db.prepare("SELECT value FROM counters WHERE key='rawBytes'").get().value);
      if(used+chunk.length>limits.maxRawBytes){bump('rawDropped');return false;}
      db.prepare('INSERT INTO raw_chunks(received_at,bytes_hex) VALUES(?,?)').run(at,Buffer.from(chunk).toString('hex'));
      bump('rawBytes',chunk.length);return true;
    });},
    enqueueWithSeq(build){return tx(()=>{
      const seq=nextSeq();if(!Number.isSafeInteger(seq)||seq>=Number.MAX_SAFE_INTEGER)throw new Error('sequence_exhausted');
      const event=build(seq);
      if(event.stream_id!==streamId||event.source_mode!==source||event.seq!==seq||event.event_id!==`${streamId}:${seq}`)throw new Error('stream_identity_mismatch');
      const payload=JSON.stringify(event);
      if(bytes()+Buffer.byteLength(payload)>limits.maxSpoolBytes){bump('spoolOverflow');return {ok:false,seq:null};}
      db.prepare('INSERT INTO spool VALUES(?,?,?)').run(seq,event.event_id,payload);
      db.prepare("UPDATE meta SET value=? WHERE key='next_seq'").run(String(seq+1));bump('spooled');
      return {ok:true,seq,event};
    });},
    pending:()=>db.prepare('SELECT payload FROM spool ORDER BY seq').all().map(r=>JSON.parse(r.payload)),
    pendingCount:()=>Number(db.prepare('SELECT COUNT(*) AS n FROM spool').get().n),
    pendingBytes:bytes,
    acknowledge:(seq,key)=>tx(()=>{const r=db.prepare('DELETE FROM spool WHERE seq=?').run(seq);if(r.changes)bump(key);return Number(r.changes);}),
    recordRetry:()=>tx(()=>bump('retries')),
    close:()=>db.close(),
  };
}
