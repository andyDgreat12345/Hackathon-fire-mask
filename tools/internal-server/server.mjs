import {createServer} from 'node:http';
import {readFileSync,readdirSync,mkdirSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {Miniflare} from 'miniflare';
import {checkPassword,makeSession,checkSession} from './auth.mjs';
import {readSources} from '../../lib/operations/sources.mjs';
const root=resolve(process.env.FIREMASK_PROJECT_ROOT??'.'),state=resolve(process.env.FIREMASK_STATE??'.firemask-server'),port=Number(process.env.PORT??8788),host=process.env.FIREMASK_BIND??'127.0.0.1';
const config=JSON.parse(readFileSync(process.env.FIREMASK_ADMIN_CONFIG??resolve(state,'admin.json'),'utf8'));
if(!/^[a-zA-Z0-9._-]{3,60}$/.test(config.username)||!/^.{1,254}@.{1,254}$/.test(config.email)||!/^([a-f0-9]{32}):([a-f0-9]{64})$/.test(config.password_hash)||!/^[a-f0-9]{64}$/.test(config.session_secret))throw Error('Invalid server config');
if(!existsSync(resolve(root,'dist/server/index.js')))throw Error('Build the application before starting');mkdirSync(state,{recursive:true,mode:0o700});
const origin=process.env.FIREMASK_ORIGIN??`http://${host}:${port}`;if(new URL(origin).origin!==origin)throw Error('FIREMASK_ORIGIN must be one origin without a path');
const mf=new Miniflare({modulesRoot:resolve(root,'dist/server'),modules:['index.js',...readdirSync(resolve(root,'dist/server'),{recursive:true}).filter(p=>p!=='index.js'&&/\.m?js$/.test(p))].map(path=>({type:'ESModule',path:resolve(root,'dist/server',path)})),compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],host:'127.0.0.1',assets:{directory:resolve(root,'dist/client'),routerConfig:{has_user_worker:true}},d1Databases:{DB:'firemask-internal'},d1Persist:resolve(state,'database'),r2Buckets:['BUCKET'],r2Persist:resolve(state,'documents'),bindings:{FIREMASK_V2_OPERATOR_EMAIL:config.email,...Object.fromEntries(['FIREMASK_V2_READ_SECRET','FIREMASK_V2_ADMIN_SECRET'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))}});
await mf.ready;const db=await mf.getD1Database('DB');await db.prepare('create table if not exists fm_internal_migrations(name text primary key,sha256 text not null)').run();
for(const name of readdirSync(resolve(root,'drizzle')).filter(p=>p.endsWith('.sql')).sort()){
 const sql=readFileSync(resolve(root,'drizzle',name),'utf8'),sha=createHash('sha256').update(sql).digest('hex'),prior=await db.prepare('select sha256 from fm_internal_migrations where name=?').bind(name).first();if(prior){if(prior.sha256!==sha)throw Error('Applied migration changed: '+name);continue;}
 await db.batch([...sql.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)),db.prepare('insert into fm_internal_migrations values(?,?)').bind(name,sha)]);
}
const attempts=new Map(),sessions=new Map();const html=message=>`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Firemask internal sign in</title><style>body{font:16px/1.6 system-ui;background:#eef3f6;color:#173449;display:grid;place-items:center;min-height:95vh}main{background:white;border:1px solid #cbdbe4;border-radius:12px;padding:30px;max-width:390px;margin:16px}input,button{box-sizing:border-box;width:100%;font:inherit;padding:11px;margin:5px 0 15px;border:1px solid #a9c0ce;border-radius:6px}button{background:#205d79;color:white}small{color:#607785}</style><main><h1>Firemask</h1><p>Internal building & incident platform</p>${message?'<p>Sign in failed. Check your credentials and retry.</p>':''}<form method="POST" action="/internal/login"><label>Username<input name="username" autocomplete="username" required></label><label>Password<input type="password" name="password" autocomplete="current-password" required></label><button>Sign in</button></form><small>Private operator access. Public-source data and uploaded evidence remain attributed.</small></main></html>`;
const server=createServer(async(req,res)=>{
 try{
  if(req.headers.host!==new URL(origin).host){res.writeHead(400);return res.end('Unexpected host');}
  const url=new URL(req.url,origin),security={'x-content-type-options':'nosniff','referrer-policy':'same-origin','cache-control':'no-store'};
  if(url.pathname==='/internal/login'){
   if(req.method==='GET'){res.writeHead(200,{'content-type':'text/html;charset=utf-8',...security});return res.end(html(false));}
   if(req.method!=='POST'||req.headers.origin!==origin){res.writeHead(403,security);return res.end('Same-origin login required');}
   const key=req.socket.remoteAddress,at=Date.now(),old=attempts.get(key),limit=old&&old.until>at?old:{count:0,until:at+900000};if(limit.count>=20){res.writeHead(429,security);return res.end('Try again later');}
   const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>4096){res.writeHead(413,security);return res.end('Login body too large');}chunks.push(chunk);}
   const form=new URLSearchParams(Buffer.concat(chunks).toString('utf8'));if(form.get('username')!==config.username||!checkPassword(form.get('password')??'',config.password_hash)){limit.count++;attempts.set(key,limit);res.writeHead(401,{'content-type':'text/html;charset=utf-8',...security});return res.end(html(true));}
   attempts.delete(key);const token=makeSession(config);for(const [t,until] of sessions)if(until<Date.now())sessions.delete(t);sessions.set(token,Date.now()+8*3600000);res.writeHead(303,{...security,location:'/shenzhen','set-cookie':`firemask_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${origin.startsWith('https:')?'; Secure':''}`});return res.end();
  }
  const token=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith('firemask_session='))?.slice(17);
  if(!sessions.has(token)||!checkSession(token??'',config)){res.writeHead(url.pathname.startsWith('/api/')?401:303,{...security,...(!url.pathname.startsWith('/api/')?{location:'/internal/login'}:{'content-type':'application/json'})});return res.end(JSON.stringify({error:'authentication_required'}));}
  if(url.pathname==='/internal/logout'||url.pathname==='/signout-with-chatgpt'){
   if(req.method==='POST'&&req.headers.origin===origin){sessions.delete(token);res.writeHead(303,{...security,location:'/internal/login','set-cookie':'firemask_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});return res.end();}
   res.writeHead(200,{'content-type':'text/html;charset=utf-8',...security});return res.end('<!doctype html><html><title>Sign out</title><form method="POST" action="/internal/logout"><button>Sign out of Firemask</button></form></html>');
  }
  const chunks=[];let size=0;for await(const b of req){size+=b.length;if(size>6*1024*1024){res.writeHead(413,security);return res.end('Request too large');}chunks.push(b);}
  const headers={...req.headers};delete headers.host;for(const key of Object.keys(headers))if(key.toLowerCase().startsWith('oai-'))delete headers[key];
  headers['oai-authenticated-user-id']='internal-owner';headers['oai-authenticated-user-email']=config.email;
  const response=await mf.dispatchFetch(url.href,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
  res.writeHead(response.status,{...Object.fromEntries(response.headers),...security});res.end(Buffer.from(await response.arrayBuffer()));
 }catch(e){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:'internal_server_error'}));console.error('Request failed:',e.message);}
});
await new Promise(r=>server.listen(port,host,r));console.log('Firemask internal platform ready at '+origin+'/shenzhen');console.log('Private SQLite and document data: '+state);let refresh=null;
const collect=()=>{if(!refresh)refresh=readSources(db).catch(e=>console.error('Public-source refresh failed:',e.message)).finally(()=>{refresh=null;});};collect();const timer=setInterval(collect,300000);
async function close(){clearInterval(timer);await new Promise(r=>server.close(r));await refresh;await mf.dispose();process.exit(0);}process.on('SIGTERM',close);process.on('SIGINT',close);
