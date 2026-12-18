// Standalone presentation uses only the same public fixtures and browser component as /rooms.
import {build} from 'esbuild';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url)),output=process.argv[2];
if(!output)throw Error('Supply the destination HTML path');
const meshes={};
for(const id of ['kit-office','kit-house'])meshes[id]=(await readFile(new URL('../../public/models/'+id+'/office.glb',import.meta.url))).toString('base64');
const result=await build({absWorkingDir:root,stdin:{contents:`
import {createRoot} from 'react-dom/client';
import {createElement} from 'react';
import {OfficeExample} from './app/shenzhen/office-example';
const embedded=JSON.parse(document.getElementById('meshes').textContent);
createRoot(document.getElementById('root')).render(createElement(OfficeExample,{embedded}));
`,resolveDir:root},bundle:true,write:false,jsx:'automatic',format:'iife',minify:true,legalComments:'inline',define:{'process.env.NODE_ENV':'"production"'},loader:{'.css':'empty'}});
const css=await readFile(new URL('../../app/shenzhen/room-simulation.css',import.meta.url),'utf8');
const script=result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
await writeFile(output,'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Firemask room simulator</title><style>body{margin:0}'+css+'</style></head><body><main class="room-page"><div id="root" class="fm-portable"></div></main><script type="application/json" id="meshes">'+JSON.stringify(meshes)+'</script><script>'+script+'</script></body></html>');
