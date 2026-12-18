import https from 'node:https';
import {openSync, closeSync, fstatSync, readFileSync, constants} from 'node:fs';

export function checkedBase(value) {
  let url; try { url = new URL(value); } catch { throw new Error('invalid_endpoint'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('endpoint_requires_https_without_credentials_query_or_fragment');
  url.pathname = url.pathname.replace(/\/$/, '');
  return url.href.replace(/\/$/, '');
}

export function readCredential({envValue, file}) {
  if (envValue && file) throw new Error('choose_credential_environment_or_file');
  let value = envValue;
  if (file) {
    let fd;
    try {
      fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const s = fstatSync(fd);
      if (!s.isFile() || (s.mode & 0o077) !== 0 || s.size > 4096) throw new Error('credential_file_requires_private_regular_file');
      value = readFileSync(fd, 'utf8').trim();
    } catch { throw new Error('credential_file_unreadable_or_not_private'); }
    finally { if (fd !== undefined) closeSync(fd); }
  }
  if (typeof value !== 'string' || !/^[\x21-\x7e]{32,512}$/.test(value)) throw new Error('missing_or_invalid_credential');
  return value;
}

// Native HTTPS does not follow redirects. Explicit certificate verification remains on
// even if NODE_TLS_REJECT_UNAUTHORIZED was set elsewhere in the user's environment.
export function requestJson(endpoint, {method = 'GET', headers = {}, body, timeoutMs = 5000, ca} = {}) {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('https_required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw new Error('invalid_timeout');
  const data = body === undefined ? undefined : Buffer.from(body, 'utf8');
  return new Promise((resolve, reject) => {
    let settled = false, timer;
    const finish = (error, result) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(result); };
    const req = https.request(url, {
      method, agent: false, rejectUnauthorized: true, minVersion: 'TLSv1.2',
      ...(ca ? {ca} : {}), headers: {...headers, ...(data ? {'content-length': data.length} : {})},
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400) {
        res.resume(); finish(new Error('redirect_rejected')); req.destroy(); return;
      }
      const chunks = []; let bytes = 0;
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 262144) { finish(new Error('response_too_large')); res.destroy(); req.destroy(); return; }
        chunks.push(chunk);
      });
      res.on('end', () => {
        let json; try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { json = null; }
        finish(null, {status: res.statusCode, body: json});
      });
      res.on('error', () => finish(new Error('response_transport_failed')));
    });
    req.on('error', error => finish(new Error(['CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','DEPTH_ZERO_SELF_SIGNED_CERT','ERR_TLS_CERT_ALTNAME_INVALID'].includes(error.code) ? 'tls_verification_failed' : 'network_request_failed')));
    timer = setTimeout(() => { finish(new Error('request_timeout')); req.destroy(); }, timeoutMs);
    req.end(data);
  });
}
