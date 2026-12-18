import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const context=vm.createContext({});
vm.runInContext(readFileSync(new URL('./proxy.pac',import.meta.url),'utf8'),context);
for(const host of ['chatgpt.com','api.openai.com','claude.ai','firemask-building-pilot.gulumunum.chatgpt.site','chatgpt.site','FIREMASK.gulumunum.CHATGPT.SITE.'])
  assert.equal(context.FindProxyForURL('https://'+host,host),'PROXY 127.0.0.1:58591',host);
for(const host of ['localhost','127.0.0.1','chatgpt.site.example.com','examplechatgpt.site','example.com'])
  assert.equal(context.FindProxyForURL('https://'+host,host),'DIRECT',host);
console.log('PAC routing passed: existing AI domains + Sites only; loopback and unrelated domains direct.');
