import {execFileSync} from 'node:child_process';
import {setGlobalProxyFromEnv} from 'node:http';
import {isIP} from 'node:net';

// Respect an explicitly configured environment first; on macOS, otherwise
// reuse its enabled HTTPS proxy. Never change system settings or TLS checks.
export function proxyEnvironment(env,platform,readSystemProxy){
  const result={...env};
  if(platform!=='darwin'||['https_proxy','HTTPS_PROXY','http_proxy','HTTP_PROXY'].some(k=>env[k]))return result;
  let text;try{text=readSystemProxy();}catch{return result;}
  const fields=Object.fromEntries([...text.matchAll(/^\s+(HTTPSProxy|HTTPSPort|HTTPSEnable)\s*:\s*(.*)$/gm)].map(m=>[m[1],m[2].trim()]));
  if(fields.HTTPSEnable!=='1')return result;
  const host=fields.HTTPSProxy,port=Number(fields.HTTPSPort);
  if(!host||!(isIP(host)||/^[A-Za-z0-9.-]{1,253}$/.test(host))||!Number.isInteger(port)||port<1||port>65535)throw new Error('invalid_system_https_proxy');
  result.HTTPS_PROXY=`http://${isIP(host)===6?'['+host+']':host}:${port}`;
  return result;
}
export function configureTransport(){
  const env=proxyEnvironment(process.env,process.platform,()=>execFileSync('/usr/sbin/scutil',['--proxy'],{encoding:'utf8',timeout:2000,maxBuffer:32768}));
  return setGlobalProxyFromEnv(env);
}
