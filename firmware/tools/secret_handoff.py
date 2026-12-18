"""Temporary loopback page for Andy to copy the device key into Supabase.

Never prints the key, embeds it in HTML, or sends it to a cloud service itself.
"""
import argparse
import http.server
import json
import os
from pathlib import Path
import re
import secrets
import stat
import time

PROJECT = 'rwjegnjgjmbrbczzcirj'
PAGE = '''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Firemask upload secret</title>
<style nonce="NONCE">body{max-width:620px;margin:8vh auto;padding:24px;font:17px system-ui;background:#f3f5f8;color:#172436;line-height:1.6}main{padding:28px;background:white;border-radius:16px}h1{font-size:25px}code{font-size:16px;background:#edf1f5;padding:4px}button,a{font:inherit}button{padding:12px 18px;border:0;border-radius:8px;background:#154cb8;color:white;cursor:pointer}#status{min-height:2em}</style>
<main><h1>Activate Firemask uploads in Supabase</h1><p>Destination: <b>SafeSix / Firemask Building Pilot</b></p>
<ol><li>Open <a href="https://supabase.com/dashboard/project/PROJECT/functions/secrets" target="_blank" rel="noopener noreferrer">this project's function secrets</a>.</li><li>Add a secret named <code>FIREMASK_DEVICE_SECRET</code>.</li><li>Use the button below, paste into the secret's Value field, and save in Supabase.</li></ol>
<button id="copy">Copy device upload secret</button><p id="status" role="status"></p>
<p>The key is copied locally without appearing in this page or chat. You decide when to paste and save it in Supabase. Do not paste it into chat.</p></main>
<script nonce="NONCE">document.getElementById('copy').onclick=async()=>{let s=document.getElementById('status');try{let r=await fetch('/copy',{method:'POST',headers:{'x-setup-token':'TOKEN'}});if(!r.ok)throw Error();let d=await r.json();await navigator.clipboard.writeText(d.key);d.key='';s.textContent='Copied. Paste into Supabase’s Value field, then Save.';}catch(e){s.textContent='Could not copy. Keep this page open and ask for help; do not share the key in chat.';}};</script></html>'''


def read_key():
    path = Path.home() / 'Library/Application Support/AgentDeck/Cloud/Firemask/device.key'
    fd = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0))
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_size > 256:
            raise ValueError('Private key file permissions are invalid.')
        key = os.read(fd, 257).decode().strip()
        if not re.fullmatch(r'[0-9a-fA-F]{64}', key):
            raise ValueError('Device key is invalid.')
        return key
    finally:
        os.close(fd)


def main():
    parser = argparse.ArgumentParser(); parser.add_argument('--port', type=int, default=0); args = parser.parse_args()
    read_key()  # Validate without exposing it before serving the page.
    token, nonce = secrets.token_urlsafe(32), secrets.token_urlsafe(18)
    expires = time.monotonic() + 1200
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args): pass
        def valid_host(self): return self.headers.get('Host') == f'127.0.0.1:{self.server.server_port}'
        def send(self, status, body, kind='application/json'):
            self.send_response(status); self.send_header('Content-Type', kind); self.send_header('Cache-Control', 'no-store')
            self.send_header('Referrer-Policy', 'no-referrer'); self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Content-Security-Policy', f"default-src 'none';script-src 'nonce-{nonce}';style-src 'nonce-{nonce}';connect-src 'self';frame-ancestors 'none';base-uri 'none';form-action 'none'")
            self.end_headers(); self.wfile.write(body.encode())
        def do_GET(self):
            if not self.valid_host() or time.monotonic() >= expires: return self.send(403, '{}')
            if self.path != '/': return self.send(404, '{}')
            self.send(200, PAGE.replace('NONCE', nonce).replace('TOKEN', token).replace('PROJECT', PROJECT), 'text/html; charset=utf-8')
        def do_POST(self):
            if self.path != '/copy': return self.send(404, '{}')
            if not self.valid_host() or time.monotonic() >= expires or self.headers.get('Origin') != f'http://127.0.0.1:{self.server.server_port}' or not secrets.compare_digest(self.headers.get('x-setup-token', ''), token): return self.send(403, '{}')
            try: self.send(200, json.dumps({'key': read_key()}))
            except (OSError, ValueError): self.send(503, '{}')
    server = http.server.ThreadingHTTPServer(('127.0.0.1', args.port), Handler); server.timeout = 1
    print(f'Firemask secret handoff: http://127.0.0.1:{server.server_port}/', flush=True)
    while time.monotonic() < expires: server.handle_request()
    server.server_close()


if __name__ == '__main__': main()
