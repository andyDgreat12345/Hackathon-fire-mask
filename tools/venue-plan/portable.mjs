// Create a private, offline copy for the presentation computer.
import {build} from 'esbuild';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
if(!process.argv[2])throw Error('Supply an output HTML filename');
const result=await build({absWorkingDir:root,stdin:{contents:`
import {createElement} from 'react';import {createRoot} from 'react-dom/client';
import {FutianHallMap} from './app/futian-1f/venue-map';
createRoot(document.getElementById('root')).render(createElement(FutianHallMap,{imageUrl:document.getElementById('sheet').textContent}));
`,resolveDir:root},bundle:true,write:false,jsx:'automatic',format:'iife',minify:true,legalComments:'inline',define:{'process.env.NODE_ENV':'"production"'},loader:{'.css':'empty'}});
const css=await readFile(new URL('../../app/futian-1f/venue-map.css',import.meta.url),'utf8');
const webp=await readFile(new URL('../../public/models/szcec-1f/plan.webp',import.meta.url));
const js=result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
await writeFile(process.argv[2],'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Firemask · Futian 1F SOS</title><style>body{margin:0;background:#f1f5f6}'+css+'</style></head><body><main class="venue-page" id="root"></main><script type="text/plain" id="sheet">data:image/webp;base64,'+webp.toString('base64')+'</script><script>'+js+'</script></body></html>');
