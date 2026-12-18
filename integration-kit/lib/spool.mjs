import {mkdirSync, openSync, closeSync, fsyncSync, writeFileSync, renameSync, unlinkSync, readFileSync, readdirSync, lstatSync, fstatSync, constants} from 'node:fs';
import {join} from 'node:path';
import {createHash, randomUUID} from 'node:crypto';

export const digest = body => createHash('sha256').update(body, 'utf8').digest('hex');
function ensurePrivateDirectory(dir) {
  mkdirSync(dir, {recursive: true, mode: 0o700});
  const s = lstatSync(dir);
  if (!s.isDirectory() || s.isSymbolicLink() || (s.mode & 0o077)) throw new Error('spool_requires_private_directory');
}
function syncDirectory(dir) { const fd = openSync(dir, 'r'); try { fsyncSync(fd); } finally { closeSync(fd); } }
function atomicJson(file, value) {
  const dir = join(file, '..'), tmp = `${file}.${randomUUID()}.tmp`;
  let fd;
  try {
    fd = openSync(tmp, 'wx', 0o600); writeFileSync(fd, JSON.stringify(value) + '\n'); fsyncSync(fd); closeSync(fd); fd = undefined;
    renameSync(tmp, file); syncDirectory(dir);
  } finally { if (fd !== undefined) closeSync(fd); try { unlinkSync(tmp); } catch {} }
}
function readPrivateJson(file) {
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try { const s = fstatSync(fd); if (!s.isFile() || s.size > 131072 || (s.mode & 0o077)) throw new Error('invalid_spool_file'); return JSON.parse(readFileSync(fd, 'utf8')); }
  finally { closeSync(fd); }
}
export async function withSpool(dir, callback) {
  ensurePrivateDirectory(dir); const lock = join(dir, '.lock'); let fd;
  try { fd = openSync(lock, 'wx', 0o600); } catch { throw new Error('spool_locked_check_previous_process'); }
  try {
    writeFileSync(fd, JSON.stringify({pid: process.pid, created_at: new Date().toISOString()})); fsyncSync(fd);
    return await callback(new Spool(dir));
  } finally { closeSync(fd); unlinkSync(lock); }
}
export class Spool {
  constructor(dir) { this.dir = dir; ensurePrivateDirectory(join(dir, 'pending')); ensurePrivateDirectory(join(dir, 'receipts')); }
  bind(binding) {
    const file = join(this.dir, 'manifest.json');
    try {
      const current = readPrivateJson(file);
      if (JSON.stringify(current) !== JSON.stringify(binding)) throw new Error('spool_endpoint_or_stream_mismatch');
    } catch (error) { if (error.code === 'ENOENT') atomicJson(file, binding); else throw error; }
  }
  manifest() { return readPrivateJson(join(this.dir, 'manifest.json')); }
  enqueue(report) {
    if (!Number.isSafeInteger(report.seq) || report.seq < 1) throw new Error('invalid_sequence');
    const body = JSON.stringify(report), hash = digest(body), filename = `${String(report.seq).padStart(16, '0')}.json`;
    const pending = join(this.dir, 'pending', filename), receipt = join(this.dir, 'receipts', filename);
    for (const file of [receipt, pending]) {
      try { const current = readPrivateJson(file); if (current.report_sha256 !== hash) throw new Error('sequence_content_conflict'); return {alreadyPresent: true, acknowledged: file === receipt}; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const entries = readdirSync(join(this.dir, 'pending')).filter(name => /^\d{16}\.json$/.test(name));
    const bytes = entries.reduce((sum, name) => sum + lstatSync(join(this.dir, 'pending', name)).size, 0);
    if (entries.length >= 256 || bytes + Buffer.byteLength(body, 'utf8') > 8 * 1024 * 1024) throw new Error('spool_full_no_records_removed');
    atomicJson(pending, {body, report_sha256: hash, queued_at: new Date().toISOString()});
    return {alreadyPresent: false, acknowledged: false};
  }
  pending() { return readdirSync(join(this.dir, 'pending')).filter(name => /^\d{16}\.json$/.test(name)).sort().map(name => {
    const item = readPrivateJson(join(this.dir, 'pending', name));
    if (typeof item.body !== 'string' || digest(item.body) !== item.report_sha256) throw new Error('spool_integrity_failed');
    return {...item, filename: name, report: JSON.parse(item.body)};
  }); }
  acknowledge(item, ack) {
    // Receipt becomes durable before removing the queued copy. On a crash, an
    // exact replay is safe; never remove a record for a mere HTTP 2xx response.
    atomicJson(join(this.dir, 'receipts', item.filename), {report_sha256: item.report_sha256, acknowledgement: ack, acknowledged_at: new Date().toISOString()});
    unlinkSync(join(this.dir, 'pending', item.filename)); syncDirectory(join(this.dir, 'pending'));
  }
}
