import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import {mkdtempSync, writeFileSync, readFileSync, chmodSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {checkedBase, readCredential, requestJson} from '../lib/transport.mjs';

test('endpoint and credential guard: no insecure URL, embedded credential, symlink or public secret file', () => {
  for (const url of ['http://localhost:3000','https://user:pass@localhost','https://localhost/a?key=x','https://localhost/a#x']) assert.throws(() => checkedBase(url));
  assert.equal(checkedBase('https://example.invalid/functions/v1/firemask-v2/'), 'https://example.invalid/functions/v1/firemask-v2');
  const dir = mkdtempSync(join(tmpdir(), 'firemask-kit-credentials-'));
  try {
    const path = join(dir, 'credential'); writeFileSync(path, 'a'.repeat(64), {mode: 0o600});
    assert.equal(readCredential({file: path}), 'a'.repeat(64));
    chmodSync(path, 0o644); assert.throws(() => readCredential({file: path}));
    chmodSync(path, 0o600); symlinkSync(path, join(dir, 'link')); assert.throws(() => readCredential({file: join(dir, 'link')}));
    assert.throws(() => readCredential({file: path, envValue: 'a'.repeat(64)}));
    assert.throws(() => readCredential({envValue: 'short'}));
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('real HTTPS verifies certificates, rejects redirects without following, and bounds a hanging response', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'firemask-kit-tls-'));
  const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem');
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'], {stdio: 'ignore'});
  let receivedSecret = false, targetHits = 0;
  const server = https.createServer({key: readFileSync(key), cert: readFileSync(cert)}, (req, res) => {
    receivedSecret ||= req.headers['x-fixture-secret'] === 'isolated-fixture';
    if (req.url === '/redirect') { res.writeHead(307, {location: '/target'}); res.end(); }
    else if (req.url === '/target') { targetHits++; res.end('{}'); }
    else if (req.url === '/hang') { /* Client timeout must destroy this request. */ }
    else { res.setHeader('content-type','application/json'); res.end(JSON.stringify({status: 'ok'})); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `https://127.0.0.1:${server.address().port}`, ca = readFileSync(cert);
  try {
    await assert.rejects(requestJson(base + '/ok', {headers:{'x-fixture-secret':'isolated-fixture'}, timeoutMs:1000}), /tls_verification_failed/);
    assert.equal(receivedSecret, false);
    const r = await requestJson(base + '/ok', {ca, timeoutMs:1000}); assert.equal(r.status,200); assert.equal(r.body.status,'ok');
    await assert.rejects(requestJson(base + '/redirect', {ca, timeoutMs:1000}), /redirect_rejected/); assert.equal(targetHits, 0);
    await assert.rejects(requestJson(base + '/hang', {ca, timeoutMs:50}), /request_timeout/);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); rmSync(dir, {recursive:true, force:true}); }
});
