"""Loopback-only Wi-Fi provisioning form. Never prints credentials."""
import argparse, http.server, json, os, secrets, socket, tempfile
from pathlib import Path

FORM = '''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Firemask Wi-Fi setup</title>
<style nonce="NONCE">body{font:17px system-ui;background:#f3f5f8;color:#172436;max-width:560px;margin:7vh auto;padding:24px}form{background:white;border-radius:16px;padding:28px}h1{font-size:26px}label{display:block;margin:18px 0}input{display:block;box-sizing:border-box;width:100%;font:inherit;padding:12px;margin-top:8px;border:1px solid #9baabd;border-radius:8px}button{font:inherit;background:#154cb8;color:white;border:0;border-radius:8px;padding:13px 20px}p{line-height:1.5}.muted{color:#526375;font-size:14px}#status{white-space:pre-wrap}</style>
<h1>Connect Firemask to Wi-Fi</h1><p>This saves the network for programming into the ESP32. Keep the mask plugged into USB during setup.</p>
<form id="form"><label>2.4 GHz Wi-Fi network name<input id="ssid" required maxlength="32" autocomplete="off"></label><label>Wi-Fi password<input id="password" type="password" required minlength="8" maxlength="63" autocomplete="new-password"></label><button>Save securely on this Mac</button><p id="status" role="status"></p></form>
<p class="muted">Use a home/office WPA2 network without a browser login page. Credentials stay in a private local file and are sent to your ESP32 over USB. They are not sent to the cloud dashboard or this chat. This page does not enable a Mac data relay.</p>
<script nonce="NONCE">document.getElementById('form').onsubmit=async e=>{e.preventDefault();let s=document.getElementById('status');s.textContent='Saving…';try{let r=await fetch('/save',{method:'POST',headers:{'content-type':'application/json','x-setup-token':'TOKEN'},body:JSON.stringify({ssid:document.getElementById('ssid').value,password:document.getElementById('password').value})});let d=await r.json();if(!r.ok)throw Error(d.error);document.getElementById('password').value='';s.textContent='Saved. You can return to the chat; programming will continue.';}catch(x){s.textContent=x.message||'Could not save. Try again.';}};</script></html>'''

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--port',type=int,default=0);args=parser.parse_args()
    directory=Path.home()/'Library/Application Support/AgentDeck/Cloud/Firemask'
    directory.mkdir(parents=True,exist_ok=True,mode=0o700)
    token=secrets.token_urlsafe(32);nonce=secrets.token_urlsafe(18)
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self,*a): pass
        def send(self,status,body,content_type='application/json'):
            self.send_response(status);self.send_header('Content-Type',content_type);self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff');self.send_header('Content-Security-Policy',f"default-src 'none';style-src 'nonce-{nonce}';script-src 'nonce-{nonce}';connect-src 'self';form-action 'self';frame-ancestors 'none';base-uri 'none'");self.end_headers();self.wfile.write(body.encode())
        def safe_host(self): return self.headers.get('Host')==f'127.0.0.1:{self.server.server_port}'
        def do_GET(self):
            if not self.safe_host():return self.send(403,'{}')
            if self.path=='/':return self.send(200,FORM.replace('NONCE',nonce).replace('TOKEN',token),'text/html; charset=utf-8')
            if self.path=='/status':return self.send(200,json.dumps({'saved':(directory/'device-wifi.json').is_file()}))
            self.send(404,'{}')
        def do_POST(self):
            if not self.safe_host() or self.headers.get('Origin')!=f'http://127.0.0.1:{self.server.server_port}' or not secrets.compare_digest(self.headers.get('x-setup-token',''),token):return self.send(403,'{}')
            if self.path!='/save':return self.send(404,'{}')
            try:
                length=int(self.headers.get('Content-Length','0'))
                if length<1 or length>4096:raise ValueError('Request is too large.')
                data=json.loads(self.rfile.read(length));ssid=data.get('ssid');password=data.get('password')
                if not isinstance(ssid,str) or '\0' in ssid or not 1<=len(ssid.encode())<=32:raise ValueError('Enter a Wi-Fi name of 1–32 bytes.')
                if not isinstance(password,str) or '\0' in password or not 8<=len(password.encode())<=63:raise ValueError('Enter an 8–63 byte WPA2 password.')
                fd,name=tempfile.mkstemp(prefix='.wifi-',dir=directory)
                with os.fdopen(fd,'w') as f:json.dump({'ssid':ssid,'password':password},f);f.flush();os.fsync(f.fileno())
                os.replace(name,directory/'device-wifi.json')
                self.send(200,'{"saved":true}');print('Wi-Fi configuration saved privately; values redacted.',flush=True)
            except (ValueError,TypeError,json.JSONDecodeError):self.send(400,'{"error":"Check the network name and password lengths."}')
            except OSError:self.send(500,'{"error":"Could not save the local configuration."}')
    server=http.server.ThreadingHTTPServer(('127.0.0.1',args.port),Handler)
    print(f'Wi-Fi setup: http://127.0.0.1:{server.server_port}/',flush=True)
    server.serve_forever()
if __name__=='__main__': main()
